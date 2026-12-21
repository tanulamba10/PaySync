<div align="center">

# 💸 PaySync

### Detect. Reconcile. Recover.

**A payment recovery and reconciliation engine, built on a double-entry ledger.**

![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Currency](https://img.shields.io/badge/Currency-INR%20(paise)-orange)

</div>

---

## 🧩 The problem

A business that takes online payments keeps **three records of the same money**:

| # | Record | Example |
|---|---|---|
| 1 | **Its own database** | "Order #101 paid ₹500" |
| 2 | **The payment service provider (PSP)** | "Payment ₹500, fee ₹10, GST on fee ₹1.80" |
| 3 | **Its bank (settlement)** | "+₹488.20 received" |

These should agree. They often don't, because of timeouts, unsafe retries, duplicate or late webhooks, fees and missing settlements. Teams usually find out late, by hand, in spreadsheets.

## ✨ What PaySync does

```mermaid
flowchart LR
    A[Payment request] --> B[Idempotency check]
    B --> C[State machine]
    C --> D[(Double-entry ledger)]
    E[PSP webhooks] --> F[Verify signature, store raw, dedupe]
    F --> C
    G[Recovery job] -->|asks the PSP about stuck payments| C
    D --> H[Reconciliation engine]
    I[PSP data and settlement file] --> H
    H -->|explained, e.g. fee and GST| J[Auto-resolved]
    H -->|unexplained| K[Exception queue with evidence]
```

- **Records every payment** in an append-only, balanced ledger.
- **Fails safely:** idempotency keys, webhook deduplication, status checks before any retry.
- **Reconciles** internal records against PSP and settlement data.
- **Auto-resolves** mismatches that are fully explained (for example, fee + GST).
- **Sends the rest to an exception queue** with a reason code and evidence.
- **Gates money movement:** refunds, retries and write-offs need human approval.

## 🛡️ Design principles

| Principle | How it shows up |
|---|---|
| 💰 **Money is an integer** | Stored as `BIGINT` paise. No floats anywhere. |
| 📒 **Append-only ledger** | Mistakes are fixed with reversal entries. Rows are never edited or deleted. |
| ⚖️ **Always balanced** | Every journal entry has debits = credits. |
| 🧮 **Balances are derived** | Computed from entries, never stored as an editable number. |
| 🔒 **One transaction** | A state change and its ledger entry commit together, or not at all. |
| 🚦 **Strict state machine** | Invalid transitions are rejected and logged. |
| 🔁 **Idempotent by default** | Every create-payment request needs an `Idempotency-Key`. |
| ✍️ **Trust nothing unsigned** | Webhook signatures are verified; raw events are stored first and deduplicated. |
| 🙋 **Humans approve money moves** | Automate reading and deciding. Gate refunds, retries and write-offs. |

## 🗂️ Ledger model

One **journal entry** says *why* (one event). Its **ledger entries** say *which accounts and how much*.

```mermaid
erDiagram
    accounts ||--o{ ledger_entries : "is posted to"
    journal_entries ||--|{ ledger_entries : "has 2 or more"
    accounts {
        uuid id PK
        varchar name
        varchar type "asset, liability, revenue, expense"
        timestamptz created_at
    }
    journal_entries {
        uuid id PK
        uuid event_id UK "rejects duplicate events"
        varchar type
        timestamptz created_at
    }
    ledger_entries {
        uuid id PK
        uuid journal_entry_id FK
        uuid account_id FK
        varchar side "debit or credit"
        bigint amount "paise, must be > 0"
        timestamptz created_at
    }
```

**Example: a ₹500 wallet top-up**

| Journal entry | Account | Side | Amount (paise) |
|---|---|---|---|
| `top-up` | Bank (asset) | Debit | 50000 |
| `top-up` | Wallet (liability) | Credit | 50000 |

## 🔄 Payment state machine

```mermaid
stateDiagram-v2
    [*] --> created
    created --> processing: authorized
    created --> unknown: create-order timed out
    unknown --> created: PSP confirms the order exists
    unknown --> failed: PSP confirms it does not exist
    processing --> succeeded: captured
    processing --> failed: expired, confirmed by PSP
    succeeded --> [*]
    failed --> [*]
```

`succeeded` and `failed` are terminal. State never moves backwards: a late or out-of-order event is stored but not applied.

## 🧪 Failure scenarios (each one gets an automated test)

| # | Scenario | Expected behaviour |
|---|---|---|
| S1 | Same create-payment request twice | Second call returns the first result. One charge. |
| S2 | Same key, different body | Rejected. Nothing charged. |
| S3 | PSP call times out | Payment goes to `unknown`, not `failed`. No blind retry. |
| S4 | Payment stuck in `unknown` / `processing` | Recovery job asks the PSP and resolves it. |
| S5 | Same webhook delivered twice | Processed once. Duplicate recorded and ignored. |
| S6 | Webhooks out of order | State never moves backwards. |
| S7 | Webhook never arrives | Recovery or reconciliation catches it. |
| S8 | Settlement is lower by fee + GST | Auto-resolved as `FEE_DEDUCTED`. |
| S9 | Difference the fee does not explain | Exception `AMOUNT_MISMATCH` with evidence. |
| S10 | Payment missing on one side | Exception `MISSING_AT_PROVIDER` / `MISSING_INTERNAL`. |
| S11 | Duplicate line in settlement file | Exception `DUPLICATE_SETTLEMENT`. |
| S12 | Currency mismatch | Exception `CURRENCY_MISMATCH`. |
| S13 | Approving your own refund | Rejected (maker is not checker). |
| S14 | Invalid webhook signature | Rejected. Nothing stored as trusted. |

## 🏗️ Architecture

A **modular monolith**: one codebase, three processes, one PostgreSQL database.

| Process | Role |
|---|---|
| `api` | Express server: payment API, webhook receiver |
| `worker` | Recovery job and reconciliation runs |
| `simulator` | A fake PSP over real HTTP that sends signed webhooks and injects failures |

Modules: `payments`, `ledger`, `idempotency`, `webhooks`, `providers` (adapter), `recovery`, `reconciliation`, `audit`.

Why not microservices? A state change and its ledger entry must share **one** DB transaction. Separate databases would turn that into a distributed-transaction problem. Details in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

<div align="center">

Built to learn how money moves, and how to keep it correct.

</div>
