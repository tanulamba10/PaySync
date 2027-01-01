import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applySchema } from './db';
import { createTestDb } from './testDb';

let db: Pool;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});
afterAll(async () => {
  await drop();
});

const addPayment = (orderId: string, state = 'created') =>
  db.query('INSERT INTO payments (order_id, amount, currency, state) VALUES ($1, $2, $3, $4)', [
    orderId,
    50000n,
    'INR',
    state,
  ]);

describe('schema', () => {
  it('can be applied twice and seeds the 5 accounts once', async () => {
    await applySchema(db);
    const res = await db.query('SELECT name FROM accounts');
    expect(res.rows).toHaveLength(5);
  });

  it('rejects an unknown payment state', async () => {
    await expect(addPayment('order-state', 'paid')).rejects.toThrow(/check constraint/);
  });

  it('S15: rejects a second live payment for the same order', async () => {
    await addPayment('order-live');
    await expect(addPayment('order-live')).rejects.toThrow(/one_open_payment_per_order/);
  });

  it('S15: rejects a new payment for an order that already succeeded', async () => {
    await addPayment('order-paid', 'succeeded');
    await expect(addPayment('order-paid')).rejects.toThrow(/one_open_payment_per_order/);
  });

  it('S15: allows a retry after a failed payment', async () => {
    await addPayment('order-retry', 'failed');
    await expect(addPayment('order-retry')).resolves.toBeDefined();
  });

  it('does not allow the ledger to be edited or wiped', async () => {
    await expect(db.query('UPDATE ledger_entries SET amount = 1')).rejects.toThrow(/append-only/);
    await expect(db.query('DELETE FROM journal_entries')).rejects.toThrow(/append-only/);
    await expect(db.query('TRUNCATE ledger_entries')).rejects.toThrow(/append-only/);
  });
});
