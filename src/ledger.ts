import type { Pool, PoolClient } from 'pg';
import type { Paise } from './money';

export type AccountName =
  | 'bank'
  | 'psp_receivable'
  | 'gst_input_credit'
  | 'sales_revenue'
  | 'psp_fee_expense';

export interface Line {
  account: AccountName;
  side: 'debit' | 'credit';
  amount: Paise;
}

export interface JournalEntry {
  eventId: string; // the same event can never be posted twice
  type: string;
  lines: Line[];
}

// The only code that writes the ledger. Takes a client, not the pool,
// so the entry commits together with the caller's state change.
export async function postJournalEntry(client: PoolClient, entry: JournalEntry): Promise<void> {
  let debits = 0n;
  let credits = 0n;
  for (const line of entry.lines) {
    if (line.side === 'debit') debits += line.amount;
    else credits += line.amount;
  }
  if (debits === 0n || debits !== credits) {
    throw new Error(`Unbalanced entry ${entry.eventId}: debits ${debits}, credits ${credits}`);
  }

  const journal = await client.query<{ id: string }>(
    'INSERT INTO journal_entries (event_id, type) VALUES ($1, $2) RETURNING id',
    [entry.eventId, entry.type],
  );
  const journalId = journal.rows[0]?.id;

  for (const line of entry.lines) {
    const res = await client.query(
      `INSERT INTO ledger_entries (journal_entry_id, account_id, side, amount)
       SELECT $1, id, $2, $3 FROM accounts WHERE name = $4`,
      [journalId, line.side, line.amount, line.account],
    );
    if (res.rowCount !== 1) throw new Error(`Unknown account: ${line.account}`);
  }
}

// Derived, never stored. Positive = more debits than credits.
export async function getBalance(db: Pool, account: AccountName): Promise<bigint> {
  const res = await db.query<{ balance: bigint }>(
    `SELECT COALESCE(SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0)::bigint AS balance
     FROM ledger_entries l JOIN accounts a ON a.id = l.account_id
     WHERE a.name = $1`,
    [account],
  );
  return res.rows[0]?.balance ?? 0n;
}
