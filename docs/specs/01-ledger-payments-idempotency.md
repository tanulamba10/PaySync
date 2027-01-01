# Spec 1: Ledger, state machine, create payment

**Status:** Approved 2026-12-31 · **Covers:** S1, S2, S15, FR-1, 2, 3, 5, 7, 8, 9

## 1. Request flow

```
POST /payments  (Idempotency-Key, { order_id, amount, currency })
  1. validate with zod            amount = whole paise > 0, currency = INR, else 400
  2. claim the key                seen before? see section 4
  3. TX: insert payment `created` + audit row
     order already has a live or succeeded payment -> 409, PSP not called
  4. call PSP create order        outside any DB transaction
  5. TX: save provider order id, save the response under the key
  -> 201
```

The payment row is written **before** calling the PSP, so a crash never loses the attempt.
No ledger entry here: no money has moved.

`GET /payments/:id` returns the payment and its state history.

The PSP is behind an adapter interface. This spec uses a small fake. The HTTP simulator comes in spec 2.

## 2. Tables

| Table | Key columns | Rule |
|---|---|---|
| `accounts` | name (unique), type | Seeded once |
| `journal_entries` | event_id **text**, unique | Same event can't post twice |
| `ledger_entries` | journal_entry_id, account_id, side, amount | No update or delete (DB trigger) |
| `payments` | order_id, amount, currency, state, provider_order_id | State limited by CHECK. One non-`failed` payment per `order_id` (partial unique index, S15) |
| `idempotency_keys` | key, request_hash, response | Key is the primary key |
| `audit_log` | who, what, when, before, after | Same TX as the change |

`event_id` changes from UUID to text, because PSP event ids are strings.

## 3. Ledger

Accounts: `bank`, `psp_receivable`, `gst_input_credit` (assets), `sales_revenue` (revenue), `psp_fee_expense` (expense).

| When | Debit | Credit |
|---|---|---|
| Payment `succeeded` (₹500) | psp_receivable 50000 | sales_revenue 50000 |
| Settlement (spec 3) | bank 48820, psp_fee_expense 1000, gst_input_credit 180 | psp_receivable 50000 |

`postJournalEntry(client, entry)` takes the caller's transaction, rejects unbalanced entries, and is the only writer of ledger tables. Balances are computed with `SUM`.

## 4. Idempotency

| Same key, and... | Result |
|---|---|
| same body, finished | Stored response is replayed (S1) |
| different body | 422 (S2) |
| first request still running | 409 |

Known limit: if the process dies mid-request, that key stays at 409. Acceptable for v1.

## 5. State machine

```
created -> processing -> succeeded
created -> unknown -> created | failed
processing -> failed
```

One function changes state. It locks the row (`SELECT ... FOR UPDATE`), rejects and logs any other move, writes the audit row, and posts the ledger entry on `succeeded`, all in one transaction.

## 6. Build blocks

| Block | Done when |
|---|---|
| A. Schema, applied at app start | Tables exist locally and on the hosted database |
| B. Ledger | Unbalanced and duplicate entries are rejected, in tests |
| C. State machine | Every allowed and blocked move is tested |
| D. Create + get payment, idempotency | S1, S2 and S15 pass, live link accepts a payment |

Tests use the local Docker Postgres. The local database is reset once, because `event_id` changes type.
