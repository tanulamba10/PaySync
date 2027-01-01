# PaySync

Payment recovery and reconciliation engine. See docs/PRD.md for scope and docs/ARCHITECTURE.md for design.

## Stack
Node.js with TypeScript (strict), Express, PostgreSQL. Provider access only through an adapter (simulator first, Razorpay test mode second). INR only.

## Engineering rules
- Money is an integer in paise (`BIGINT`). Never use floats for money. In TypeScript use a `Paise` branded `bigint` type. Note: `pg` returns BIGINT as a string, so convert at the DB boundary.
- No `any`. Validate all request input with zod.
- The ledger is append-only and double-entry: every journal entry balances (debits = credits). Fix mistakes with reversal entries. Balances are derived, never stored as editable numbers.
- A state change and its ledger entry happen in the same DB transaction.
- Payment state transitions go through the state machine. Invalid transitions are rejected and logged.
- Every create-payment request requires an `Idempotency-Key`.
- Verify webhook signatures before trusting an event. Store raw events first, deduplicated by provider event ID.
- Automate reading and deciding; gate moving money (refunds, retries and write-offs need approval).
- Every failure scenario in the PRD (S1-S15) needs a test.
- Docs use provider-neutral wording (PSP, settlement).

## How features are built
- Bigger features start with a one-page spec in `docs/specs/`. Build only after it is approved. Small changes need no spec.
