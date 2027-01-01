import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { withTransaction } from './db';
import { paise } from './money';
import { transitionPayment, type PaymentState } from './paymentState';
import type { PaymentProvider } from './provider';

const createBody = z.strictObject({
  order_id: z.string().min(1).max(100),
  amount: z.int().positive(), // whole paise; 500.5 is rejected
  currency: z.literal('INR'),
});
type CreateBody = z.infer<typeof createBody>;

const idempotencyKey = z.string().min(1).max(200);

interface PaymentRow {
  id: string;
  order_id: string;
  amount: bigint;
  currency: string;
  state: PaymentState;
  provider_order_id: string | null;
}

interface Reply {
  status: number;
  body: unknown;
}

const toJson = (p: PaymentRow) => ({
  id: p.id,
  order_id: p.order_id,
  amount: Number(p.amount), // safe: validated as a safe integer on the way in
  currency: p.currency,
  state: p.state,
  provider_order_id: p.provider_order_id,
});

const columns = 'id, order_id, amount, currency, state, provider_order_id';

const isDuplicateOrder = (err: unknown): boolean =>
  err instanceof Error && 'constraint' in err && err.constraint === 'one_open_payment_per_order';

function audit(client: PoolClient, action: string, paymentId: string, after: object) {
  return client.query(
    `INSERT INTO audit_log (actor, action, entity_type, entity_id, after)
     VALUES ('api', $1, 'payment', $2, $3)`,
    [action, paymentId, after],
  );
}

async function createPayment(
  db: Pool,
  provider: PaymentProvider,
  key: string,
  body: CreateBody,
): Promise<Reply> {
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');

  // Claim the key. Only one request can insert it.
  const claim = await db.query(
    'INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
    [key, hash],
  );
  if (claim.rowCount === 0) return replay(db, key, hash);

  const releaseKey = () => db.query('DELETE FROM idempotency_keys WHERE key = $1', [key]);

  // Save the payment BEFORE calling the PSP, so a crash never loses the attempt.
  let payment: PaymentRow;
  try {
    payment = await withTransaction(db, async (client) => {
      const res = await client.query<PaymentRow>(
        `INSERT INTO payments (order_id, amount, currency) VALUES ($1, $2, $3) RETURNING ${columns}`,
        [body.order_id, body.amount, body.currency],
      );
      const row = res.rows[0]!;
      await audit(client, 'payment_created', row.id, { state: row.state });
      return row;
    });
  } catch (err) {
    await releaseKey(); // nothing was created, so the key may be used again
    if (isDuplicateOrder(err)) {
      return { status: 409, body: { error: 'this order already has a live or successful payment' } };
    }
    throw err;
  }

  // PSP call: outside any transaction, so no row stays locked while we wait.
  let providerOrderId: string | null = null;
  try {
    const order = await provider.createOrder({ paymentId: payment.id, amount: paise(payment.amount) });
    providerOrderId = order.providerOrderId;
  } catch (err) {
    // No clear answer: the order may exist. Never mark it failed here.
    console.error(`create order failed for payment ${payment.id}:`, err);
  }

  return withTransaction(db, async (client) => {
    if (providerOrderId) {
      await client.query('UPDATE payments SET provider_order_id = $1, updated_at = now() WHERE id = $2', [
        providerOrderId,
        payment.id,
      ]);
      await audit(client, 'provider_order_saved', payment.id, { provider_order_id: providerOrderId });
    } else {
      await transitionPayment(client, payment.id, 'unknown', 'api');
    }

    const res = await client.query<PaymentRow>(`SELECT ${columns} FROM payments WHERE id = $1`, [payment.id]);
    const reply: Reply = { status: providerOrderId ? 201 : 202, body: toJson(res.rows[0]!) };
    await client.query('UPDATE idempotency_keys SET response_status = $1, response_body = $2 WHERE key = $3', [
      reply.status,
      JSON.stringify(reply.body),
      key,
    ]);
    return reply;
  });
}

async function replay(db: Pool, key: string, hash: string): Promise<Reply> {
  const res = await db.query<{ request_hash: string; response_status: number | null; response_body: unknown }>(
    'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE key = $1',
    [key],
  );
  const saved = res.rows[0];
  if (saved && saved.request_hash !== hash) {
    return { status: 422, body: { error: 'Idempotency-Key was already used with a different body' } };
  }
  if (!saved || saved.response_status === null) {
    return { status: 409, body: { error: 'the first request with this key is still running' } };
  }
  return { status: saved.response_status, body: saved.response_body };
}

export function paymentsRouter(db: Pool, provider: PaymentProvider): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const key = idempotencyKey.safeParse(req.get('Idempotency-Key'));
    if (!key.success) {
      res.status(400).json({ error: 'Idempotency-Key header is required' });
      return;
    }
    const body = createBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'invalid body', details: z.flattenError(body.error) });
      return;
    }
    const reply = await createPayment(db, provider, key.data, body.data);
    res.status(reply.status).json(reply.body);
  });

  router.get('/:id', async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    const found = id.success
      ? await db.query<PaymentRow>(`SELECT ${columns} FROM payments WHERE id = $1`, [id.data])
      : undefined;
    const payment = found?.rows[0];
    if (!payment) {
      res.status(404).json({ error: 'payment not found' });
      return;
    }
    const history = await db.query(
      `SELECT actor, action, before, after, created_at AS at
       FROM audit_log WHERE entity_type = 'payment' AND entity_id = $1 ORDER BY id`,
      [payment.id],
    );
    res.json({ ...toJson(payment), history: history.rows });
  });

  return router;
}
