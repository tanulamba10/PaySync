# PaySync — Architecture

| | |
|---|---|
| **Status** | Draft, built section by section |
| **Owner** | Tanu Lamba |
| **Last updated** | 2026-12-29 |

The [PRD](PRD.md) says **what** PaySync does. This document says **how**.

---

## 1. Components

PaySync is a **modular monolith**: one codebase, run locally as **3 processes** (1 process on the hosted demo), sharing **one PostgreSQL database**.

| Process | What it does | Why it's separate |
|---|---|---|
| `api` | Express HTTP server: payment API, webhook receiver, checkout page | Must answer fast; nobody can wait on batch work |
| `worker` | Background jobs: recovery job, reconciliation runs | Long-running work would block Node's single event loop and delay API requests and webhooks |
| `simulator` | A fake PSP over real HTTP: creates orders, returns payment status, **sends signed webhooks**, generates the settlement CSV, injects failures (timeout, duplicate, out-of-order, missing webhook) | Failure scenarios (S3, S5, S14) go through the same HTTP + signature path as Razorpay, so the tests are honest |

**Modules** (folders inside the shared codebase):

| Module | Responsibility | Rule |
|---|---|---|
| `payments` | Payment records + state machine | The **only** place that changes payment state |
| `ledger` | Journal entries, balances | The **only** writer of ledger tables. Append-only. |
| `idempotency` | Idempotency-Key storage + replay | Used by the API layer for every create request |
| `webhooks` | Verify signature → store raw → dedupe → apply | Never trusts an event before verification |
| `providers` | Adapter interface + `razorpay` and `simulator` adapters | The **only** code that talks to a PSP |
| `recovery` | Finds stuck payments and asks the provider | Reads and decides; never moves money |
| `reconciliation` | Imports provider + settlement data, matches, classifies, creates exceptions | Re-running the same scope is safe |
| `audit` | Who / what / when / before / after | Written in the **same DB transaction** as the change it records |

**Key rule:** a payment state change and its ledger entry are written in **one DB transaction**. This is the main reason PaySync is not split into microservices: separate databases would turn this into a distributed-transaction problem (needing sagas or an outbox).

**Local setup:** Postgres runs in Docker (OrbStack on macOS). The whole system starts with `docker compose up`.

**Hosted demo:** the app runs on Render (free) with Postgres on Neon (free). `api`, `worker` and `simulator` run in **one process** there, and the simulator is still called over HTTP, so the signature path stays the same. The free instance sleeps after 15 idle minutes, and timers stop while it sleeps.

**Why not a serverless host (e.g. Vercel):** the recovery job and delayed webhooks need a long-running process.

---

## 2. Payment state machine

One PaySync **payment** = one provider **order**. One order can have **several payment attempts** (for example, a card fails, then UPI succeeds).

### Transitions

| From | To | Triggered by | Meaning |
|---|---|---|---|
| — | `created` | API `POST /payments` | Merchant asks for ₹500; PaySync creates the provider order |
| `created` | `unknown` | API (our create-order call timed out) | We asked the provider and got no answer |
| `unknown` | `created` | Recovery job | Checked: the order exists, so carry on |
| `unknown` | `failed` | Recovery job | Checked: the order does not exist, so nothing was charged |
| `created` | `processing` | Webhook `payment.authorized` **or** recovery job | Bank approved; money is held, not yet ours |
| `processing` | `succeeded` | Webhook `payment.captured` **or** recovery job | Money is taken and is ours |
| `processing` | `failed` | Recovery job only | No captured attempt after the expiry window (30 min), confirmed with the provider |

### Rules

- `succeeded` and `failed` are **terminal**. Nothing leaves them.
- **Forward-only:** any other move is rejected and logged.
- A **failed attempt** (`payment.failed` webhook) is stored as an event. The state does **not** change, because the customer may retry.
- A **late or backward webhook** (e.g. `authorized` after `captured`) is stored but **not applied** (S6).
- **Webhooks are for speed; the recovery job is for correctness.** Every webhook-driven move can also be made by the recovery job, because webhooks can go missing (S7).
- Money captured on a `failed` payment becomes an **exception** (refund it later).

### Why `unknown` resolves to `created` / `failed` (not `succeeded`)

General rule: **`unknown` = "we don't know if our last write call to the provider happened."** Resolving it means asking the provider. The answer is either "it happened" or "it didn't".

The possible outcomes depend on **which call timed out**:

| Integration | Server's write call | Does that call move money? | `unknown` resolves to |
|---|---|---|---|
| Razorpay Standard Checkout (PaySync v1) | Create order | No. The customer pays later in the popup, using the `order_id` | `created` or `failed` |
| Stripe, server-side confirm (`confirm: true` with a saved card) | Create + confirm PaymentIntent | **Yes** | `succeeded` or `failed` (or `processing`) |
| Stripe, client-side confirm (Payment Element) | Create PaymentIntent | No | Same as Razorpay |

> PRD note: FR-3 says `unknown → succeeded / failed`. That is the general case. For PaySync v1 (Razorpay order creation) it is `unknown → created / failed`. Recorded in the PRD changelog (v1.2).

### Provider mapping (Razorpay)

| Razorpay | PaySync |
|---|---|
| Order `created` | `created` |
| Payment `authorized` | `processing` |
| Payment `captured` | `succeeded` |
| Payment `failed` | Event only (state stays `processing`) |

Auto-capture is turned on, so `authorized` → `captured` happens without a separate capture call from PaySync.
