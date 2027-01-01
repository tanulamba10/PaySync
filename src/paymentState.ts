import type { PoolClient } from 'pg';
import { postJournalEntry } from './ledger';
import { paise } from './money';

export type PaymentState = 'created' | 'processing' | 'unknown' | 'succeeded' | 'failed';

// Every allowed move. Anything not listed is rejected.
export const transitions: Record<PaymentState, readonly PaymentState[]> = {
  created: ['processing', 'unknown'],
  processing: ['succeeded', 'failed'],
  unknown: ['created', 'failed'],
  succeeded: [],
  failed: [],
};

export type TransitionResult =
  | { ok: true; from: PaymentState }
  | { ok: false; from: PaymentState };

// The only code that changes payment state. Call it inside a transaction.
// A rejected move is returned, not thrown, so its audit row gets committed.
export async function transitionPayment(
  client: PoolClient,
  paymentId: string,
  to: PaymentState,
  actor: string,
): Promise<TransitionResult> {
  // FOR UPDATE: a second caller waits here until the first one commits.
  const res = await client.query<{ state: PaymentState; amount: bigint }>(
    'SELECT state, amount FROM payments WHERE id = $1 FOR UPDATE',
    [paymentId],
  );
  const payment = res.rows[0];
  if (!payment) throw new Error(`Payment not found: ${paymentId}`);

  const from = payment.state;
  const ok = transitions[from].includes(to);

  if (ok) {
    await client.query('UPDATE payments SET state = $1, updated_at = now() WHERE id = $2', [to, paymentId]);
    if (to === 'succeeded') {
      const amount = paise(payment.amount);
      await postJournalEntry(client, {
        eventId: `payment_succeeded:${paymentId}`,
        type: 'payment_succeeded',
        lines: [
          { account: 'psp_receivable', side: 'debit', amount },
          { account: 'sales_revenue', side: 'credit', amount },
        ],
      });
    }
  } else {
    console.warn(`rejected transition ${from} -> ${to} for payment ${paymentId}`);
  }

  await client.query(
    `INSERT INTO audit_log (actor, action, entity_type, entity_id, before, after)
     VALUES ($1, $2, 'payment', $3, $4, $5)`,
    [actor, ok ? 'state_changed' : 'state_rejected', paymentId, { state: from }, { state: to }],
  );

  return { ok, from };
}
