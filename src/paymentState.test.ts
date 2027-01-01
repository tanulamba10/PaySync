import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTransaction } from './db';
import { getBalance } from './ledger';
import { transitionPayment, transitions, type PaymentState } from './paymentState';
import { createTestDb } from './testDb';

let db: Pool;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});
afterAll(async () => {
  await drop();
});

async function paymentIn(state: PaymentState): Promise<string> {
  const res = await db.query<{ id: string }>(
    `INSERT INTO payments (order_id, amount, currency, state) VALUES ($1, 50000, 'INR', $2) RETURNING id`,
    [randomUUID(), state],
  );
  return res.rows[0]!.id;
}

const move = (id: string, to: PaymentState) =>
  withTransaction(db, (client) => transitionPayment(client, id, to, 'test'));

const stateOf = async (id: string) =>
  (await db.query('SELECT state FROM payments WHERE id = $1', [id])).rows[0].state;

const states = Object.keys(transitions) as PaymentState[];
const pairs = states.flatMap((from) => states.map((to) => ({ from, to })));

describe('state machine', () => {
  it.each(pairs)('$from -> $to', async ({ from, to }) => {
    const id = await paymentIn(from);
    const allowed = transitions[from].includes(to);

    expect(await move(id, to)).toEqual({ ok: allowed, from });
    expect(await stateOf(id)).toBe(allowed ? to : from);

    const audit = await db.query('SELECT action FROM audit_log WHERE entity_id = $1', [id]);
    expect(audit.rows).toEqual([{ action: allowed ? 'state_changed' : 'state_rejected' }]);
  });

  it('posts to the ledger once when two callers succeed the same payment at once', async () => {
    const before = await getBalance(db, 'psp_receivable');
    const id = await paymentIn('processing');

    const results = await Promise.all([move(id, 'succeeded'), move(id, 'succeeded')]);

    expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
    expect((await getBalance(db, 'psp_receivable')) - before).toBe(50000n);
  });
});
