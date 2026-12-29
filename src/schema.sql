CREATE TABLE IF NOT EXISTS accounts(
id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid() ,
name  VARCHAR(30) NOT NULL,
type  varchar(30) CHECK (type IN ('asset', 'revenue', 'liability', 'expense')) NOT NULL,
created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_entries(
    id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
    event_id UUID UNIQUE NOT NULL,
    type VARCHAR(30) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entries(
    id UUID PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
    journal_entry_id UUID NOT NULL REFERENCES journal_entries(id),
    side varchar(30) CHECK (side IN('debit', 'credit')) NOT NULL,
    account_id UUID NOT NULL REFERENCES accounts(id),
    amount BIGINT CHECK (amount > 0) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);