# PaySync — Product Requirements Document (PRD)

> **Detect. Reconcile. Recover.**

| | |
|---|---|
| **Status** | **v1.3 — Locked** (2026-12-31). Scope changes need a new version + changelog entry. |
| **Owner** | Tanu Lamba |
| **Last updated** | 2026-12-31 |
| **Build window** | Dec 29, 2026 – Jan 4, 2027 |

This document says **what** PaySync does and **why**. The architecture/design doc (next step) will say **how**.

---

## 1. Problem

A business that accepts online payments has **three records of the same money**:

1. **Its own database:** "Order #101 paid ₹500"
2. **The payment provider (e.g. Razorpay):** "Payment ₹500, fee ₹10, GST on fee ₹1.80"
3. **Its bank account (settlement):** "+₹488.20 received from Razorpay"

These should agree, but often don't, because of:

- **Timeouts.** The business doesn't know whether a charge happened.
- **Unsafe retries.** The customer gets charged twice.
- **Duplicate, late, out-of-order or missing webhooks.** Orders end up in the wrong state.
- **Fees and missing settlements.** Amounts don't match, and nobody knows whether money is lost.

Today, teams often find these problems late, by hand, in spreadsheets.

## 2. Solution in one paragraph

PaySync is a backend service that **records every payment in a double-entry ledger**, **handles payment failures safely** (idempotency, webhook deduplication, status checks before retrying) and **reconciles** the internal records against provider and settlement data. It **automatically resolves** mismatches that are fully explained. It **sends unexplained ones to an exception queue** with evidence and a reason code. **Any action that moves money needs human approval.**

## 3. Goals and non-goals

### Goals
- **G1.** Never lose track of a payment: every payment ends in a known final state or an open exception.
- **G2.** Never double-charge, even with retries, timeouts and duplicate webhooks.
- **G3.** Every money movement is in a balanced, append-only ledger with an audit trail.
- **G4.** Auto-resolve explainable mismatches. Send everything else to humans with evidence.

### Non-goals (out of scope for v1)
- Real money, live mode, or production use
- Multiple providers in production (the adapter allows it, but only Razorpay test mode and a simulator are built)
- Currencies other than INR, and foreign-exchange conversion (a currency mismatch becomes an exception, not a conversion)
- Disputes/chargebacks, partial captures, subscriptions
- User accounts, login, role management (actors are identified by a simple header)
- Handling card data. Payments are made in Razorpay's hosted checkout, so card details never reach PaySync and PCI scope is avoided.
- Server-to-server (S2S) payment creation (needs Razorpay approval + PCI-DSS)
- Production-grade hosting (v1 runs on free tiers, as a demo only)
- AI/LLM features inside the product. (AI is used only in the *development workflow*: Claude Code, review commands, CI.)

## 4. Users

| User | What they need |
|---|---|
| **Merchant backend (integrator)** | Create payments safely via API, send provider events, query results |
| **Ops / finance analyst** | See mismatches, understand why, resolve exceptions |
| **Approver (checker)** | Approve or reject money-moving actions proposed by someone else |
| **Reviewer** | Run demo scenarios and see what PaySync did and why |

## 5. Key failure scenarios (the core of this product)

Each scenario needs: an **automated test**, a **simulator trigger**, and a **row in the README failure-modes table**.

| # | Scenario | Expected PaySync behaviour |
|---|---|---|
| S1 | Client sends the same create-payment request twice | Second request returns the first result. Only one charge. |
| S2 | Same idempotency key, **different** body | Rejected with an error. Nothing charged. |
| S3 | Provider call times out | Payment goes to `unknown`, **not** `failed`. No automatic retry. |
| S4 | Payment stuck in `unknown` / `processing` | Recovery job checks status with the provider and resolves the payment. |
| S5 | Same webhook delivered twice | Processed once. Duplicate recorded and ignored. |
| S6 | Webhooks arrive out of order (e.g. `succeeded` before `processing`) | State never moves backwards. Late event recorded, not applied. |
| S7 | Webhook never arrives | Recovery job (S4) or reconciliation catches it. |
| S8 | Settlement amount < payment amount, difference = provider fee + GST on fee (e.g. ₹500 → ₹488.20) | Auto-resolved as `FEE_DEDUCTED`, logged. |
| S9 | Settlement amount differs and the fee does **not** explain it | Exception `AMOUNT_MISMATCH` with evidence. |
| S10 | Payment in PaySync but not at the provider (or the reverse) | Exception `MISSING_AT_PROVIDER` / `MISSING_INTERNAL`. |
| S11 | Same transaction appears twice in a settlement file | Exception `DUPLICATE_SETTLEMENT`. |
| S12 | Currency is not INR, or differs between records | Exception `CURRENCY_MISMATCH`. |
| S13 | Someone tries to approve their own refund/retry | Rejected (maker ≠ checker). |
| S14 | Invalid webhook signature | Rejected with 4xx. Nothing stored as trusted. |
| S15 | A second payment is created for the same order with a **different** idempotency key (two tabs or devices) | Rejected while a payment for that order is live or succeeded. Provider not called. Allowed again after `failed`. |

## 6. Functional requirements

Priority: **P0** = must have (v1 is not done without it) · **P1** = should have, built only after all P0 items work (v1.1).

**P1 build order** (most valuable first): FR-25 + FR-6 (maker-checker + refund) → FR-15 (gated retry) → FR-13 (async webhooks) → FR-22 daily schedule → FR-27 (dashboard).

IDs are never renumbered. Removed requirements are listed in Section 12.

### 6.1 Payments
| ID | Requirement | Priority |
|---|---|---|
| FR-1 | `POST /payments` creates a payment (backed by a provider order). The amount is an integer in minor units (paise), with a currency code and the merchant's order ID. An order has at most one payment that is not `failed` (S15). Requires an `Idempotency-Key` header. | P0 |
| FR-2 | Repeating a request with the same key and same body returns the stored original response. Same key with a different body is rejected. (S1, S2) | P0 |
| FR-3 | Payments follow a strict state machine: `created → processing → succeeded / failed`, with `created → unknown` when the create call times out and `unknown → created / failed` once checked. Invalid transitions are rejected and logged. (Exact states are mapped to Razorpay's `authorized` / `captured` in the architecture doc.) | P0 |
| FR-4 | PaySync talks to providers only through an **adapter**: the simulator first, Razorpay test mode as an optional second. A timeout produces `unknown`. (S3) | P0 |
| FR-5 | `GET /payments/:id` returns the payment with its full event and state history. | P0 |
| FR-6 | Refund of a succeeded payment (full refund only) | P1 |
| FR-29 | A minimal **checkout page** that opens Razorpay's hosted test checkout for a PaySync payment, so real test payments (success or failure) can be made by hand. | Optional |

### 6.2 Ledger
| ID | Requirement | Priority |
|---|---|---|
| FR-7 | Every money event posts a **balanced journal entry** (debits = credits) in the **same DB transaction** as the state change. | P0 |
| FR-8 | Ledger entries are **append-only**. Corrections are made by reversal entries. | P0 |
| FR-9 | Account balances are derived from entries, never stored as an editable number. | P0 |

### 6.3 Webhooks
| ID | Requirement | Priority |
|---|---|---|
| FR-10 | Verify the provider's signature before trusting an event. (S14) | P0 |
| FR-11 | Store every raw event first, deduplicated by the provider's event ID. (S5) | P0 |
| FR-12 | Apply an event only if it moves the payment forward in the state machine. Otherwise record it as stale. (S6) | P0 |
| FR-13 | Acknowledge quickly, then process asynchronously (background worker). | P1 |

### 6.4 Recovery
| ID | Requirement | Priority |
|---|---|---|
| FR-14 | A scheduled job finds payments stuck in `processing` / `unknown` longer than N minutes, asks the provider for their status and resolves them. (S4, S7) | P0 |
| FR-15 | A retry is allowed only if the provider has **confirmed** failure and the error code is marked retryable. It reuses the idempotency key and **requires approval**. | P1 |

### 6.5 Reconciliation
| ID | Requirement | Priority |
|---|---|---|
| FR-16 | Import provider transactions (from the Razorpay recon API if test-mode data is usable, otherwise from the simulator) and a **settlement file (CSV) generated by the simulator**. | P0 |
| FR-17 | Match records by provider reference. | P0 |
| FR-19 | Classify every record with a reason code: `MATCHED`, `FEE_DEDUCTED`, `AMOUNT_MISMATCH`, `MISSING_INTERNAL`, `MISSING_AT_PROVIDER`, `DUPLICATE_SETTLEMENT`, `CURRENCY_MISMATCH`. (S8–S12) | P0 |
| FR-20 | Differences explained by fee + GST on the fee, within a **configurable tolerance**, are auto-resolved and audited. | P0 |
| FR-21 | A reconciliation **run** is recorded with its scope and summary counts. Re-running the same scope is idempotent (it does not create duplicate exceptions). | P0 |
| FR-22 | `POST /reconciliation-runs` to trigger a run, and a daily scheduled run | P0 trigger / P1 schedule |

### 6.6 Exceptions and controls
| ID | Requirement | Priority |
|---|---|---|
| FR-23 | Unresolved mismatches create an **exception** with a reason code, evidence (both records) and status `open → investigating → resolved`. | P0 |
| FR-24 | **Audit log** for every state change, auto-resolution, exception update and approval: who, what, when, before/after. | P0 |
| FR-25 | **Maker-checker:** money-moving actions (refund, retry, write-off) are *requested* by one actor and *approved* by a different one. (S13) | P1 |

### 6.7 Simulator and dashboard
| ID | Requirement | Priority |
|---|---|---|
| FR-26 | Simulator can trigger each scenario S1–S12 on demand. | P0 |
| FR-27 | Dashboard: payments list + detail timeline, exception queue, reconciliation run summary, scenario buttons | P1 |
| FR-30 | A simple public **demo page**: one button per failure scenario, showing the payment timeline, ledger entries and exceptions, plus a reset button. Simulator only, no real keys. | P0 |

## 7. Non-functional requirements

| Area | Requirement |
|---|---|
| **Correctness** | Correctness beats speed. Every multi-step write runs in a single DB transaction. |
| **Money** | Integers in minor units (`BIGINT`, paise). No floats anywhere in money code. Every amount has a currency. |
| **Idempotency** | API requests, webhook processing, recovery jobs and reconciliation runs are all safe to run twice. |
| **Auditability** | Nothing money-related is ever updated in place without an audit record. Ledger and raw events are never deleted. |
| **Security** | Webhook signatures verified. Secrets only in env vars. Card data never reaches PaySync. |
| **Testing** | Every scenario in Section 5 has an automated test (run against the simulator). Ledger balance invariant checked in tests. |
| **Runability** | The whole system (API + Postgres) starts with one command (`docker compose up`). A live demo also runs on free hosting. |
| **Observability** | Structured logs with a request/correlation ID that links API call → provider call → webhook → ledger. |
| **Docs** | README with a failure-modes table, setup steps and a demo guide. ADRs for key decisions. Written in provider-neutral terms (PSP, settlement), with Razorpay as one adapter. Includes a short "Mapping to Stripe" section (e.g. order → PaymentIntent, captured → succeeded) and why Razorpay was chosen (Stripe is invite-only in India). |

## 8. Success criteria (definition of done for v1)

**v1 = all P0 requirements, by Jan 4, 2027.** P1 items are v1.1, built afterwards in the ranked order.

1. All P0 requirements are implemented and the tests for S1–S12, S14 and S15 pass. (S13 comes with FR-25 in v1.1.)
2. A reviewer can open a public link and run the failure scenarios in under 5 minutes. The same system starts locally with one command.
3. Ledger invariant holds: the sum of all entries is 0 after every test.
4. README + failure-modes table + at least 3 ADRs are written.

## 9. Milestones (high level, detailed plan comes later)

**Build order rule:** build the simulator adapter first, then Razorpay. M2 must never depend on the real provider working.

| Day | Contents |
|---|---|
| Dec 29 | Project setup, hosting accounts, empty app live |
| Dec 31 | Ledger, state machine, create payment, idempotency |
| Jan 1 | Simulator, adapter, webhooks, audit log |
| Jan 2 | Recovery job, settlement import, matching |
| Jan 3 | Fee/GST, exceptions, remaining scenario tests. Decide on Razorpay |
| Jan 4 | Demo page finished, `docker compose up`, CI, README, final check |
| **v1.1** | P1 items in ranked order |

## 10. Risks

| Risk | Mitigation |
|---|---|
| Scope is too big for the build window | v1 = P0 only. Razorpay is optional. Page styling and extra ADRs give way first. |
| Free hosting sleeps when idle (slow first load) | Say so next to the live link. |
| Razorpay doesn't allow server-only payment creation without S2S approval | Real test payments go through the hosted checkout page (FR-29). All automated tests use the simulator. |
| Razorpay test mode doesn't return realistic settlement/recon data | The simulator generates the settlement CSV (FR-16). |
| A day is missed | Each day is planned on that day. Core work goes first. |

## 11. Open questions (resolve during architecture)

1. Can Razorpay **test mode** give us usable payment/recon data for reconciliation, or does the simulator provide all of it? (The settlement CSV comes from the simulator either way.)
2. How do PaySync's states map to Razorpay's (`created`, `authorized`, `captured`, `failed`, `refunded`)?
3. **Async processing:** a simple DB-backed job table, or a queue library?
4. Default **tolerance**, fee/GST rules and **stuck-payment threshold (N minutes)** values
5. Chart of accounts for the ledger (which accounts exist)
6. How to receive Razorpay webhooks locally (e.g. a tunnel like ngrok)

## 12. Future ideas (removed from v1 scope)

| ID | Idea | Why removed |
|---|---|---|
| FR-18 | Fallback matching by amount + currency + time window | Matching by provider reference covers all v1 scenarios |
| FR-28 | LLM-drafted explanation of an exception (explain-only) | Low value. Time goes to the core. |

## 13. Changelog

| Version | Date | Change |
|---|---|---|
| v1.3 | 2026-12-31 | One live or succeeded payment per order: FR-1 takes an order ID, new scenario S15. v1 ships Jan 4 (one missed day moved the plan). |
| v1.2 | 2026-12-29 | v1 ships Jan 3, 2027. Live demo on free hosting and a demo page (FR-30) added to scope. Razorpay (FR-29) is now optional. FR-3 corrected to match the architecture (`unknown → created / failed`). Day-wise plan replaces milestones M1–M4. |
| v1.1 | 2026-11-11 | Schedule reset after the Nov 11 deadline passed. v1 ships Dec 23 (was Nov 11). Milestones M1–M4 re-dated. Razorpay reduced to an optional small slice. P1/v1.1 moves to after Dec 23. Scope of P0 unchanged. |
| v1.0 | 2026-10-12 | Locked. Provider = Razorpay test mode + simulator (INR only). v1 = P0, P1 → v1.1. P2 removed. Local one-command run instead of hosting. |
