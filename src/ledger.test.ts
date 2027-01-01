import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTransaction } from './db';
import { getBalance, postJournalEntry, type JournalEntry } from './ledger';
import { paise } from './money';
import { createTestDb } from './testDb';

let db: Pool;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});
afterAll(async () => {
  await drop();
});

const sale = (eventId: string, debit = 50000, credit = 50000): JournalEntry => ({
  eventId,
  type: 'payment_succeeded',
  lines: [
    { account: 'psp_receivable', side: 'debit', amount: paise(debit) },
    { account: 'sales_revenue', side: 'credit', amount: paise(credit) },
  ],
});

const post = (entry: JournalEntry) => withTransaction(db, (client) => postJournalEntry(client, entry));

const journalCount = async () => (await db.query('SELECT 1 FROM journal_entries')).rowCount;

describe('ledger', () => {
  it('posts a balanced entry and derives the balances', async () => {
    await post(sale('evt-1'));
    expect(await getBalance(db, 'psp_receivable')).toBe(50000n);
    expect(await getBalance(db, 'sales_revenue')).toBe(-50000n);
  });

  it('rejects an unbalanced entry', async () => {
    await expect(post(sale('evt-bad', 50000, 40000))).rejects.toThrow(/Unbalanced/);
    await expect(post({ eventId: 'evt-empty', type: 'x', lines: [] })).rejects.toThrow(/Unbalanced/);
  });

  it('rejects the same event posted twice', async () => {
    await expect(post(sale('evt-1'))).rejects.toThrow(/duplicate key/);
    expect(await getBalance(db, 'psp_receivable')).toBe(50000n);
  });

  it('saves nothing if something fails after posting, in the same transaction', async () => {
    const before = await journalCount();
    await expect(
      withTransaction(db, async (client) => {
        await postJournalEntry(client, sale('evt-crash'));
        throw new Error('crash');
      }),
    ).rejects.toThrow('crash');
    expect(await journalCount()).toBe(before);
  });
});
