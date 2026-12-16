-- Credit top-ups paid through a Coinbase Business checkout
-- (api/_lib/credit-coinbase.js). One row per checkout we create; the money
-- itself is booked in credit_ledger, keyed on checkout_id, so this table only
-- tracks which checkout belongs to whom and whether it still needs settling.
--
-- id doubles as the idempotency key and reference sent to Coinbase.

create table if not exists coinbase_topups (
	id               uuid primary key default gen_random_uuid(),
	user_id          uuid not null references users(id) on delete cascade,
	amount_usd       numeric(12, 2) not null check (amount_usd > 0),
	sandbox          boolean not null default false,
	status           text not null default 'pending'
		check (status in ('pending', 'credited', 'expired', 'failed', 'refunded')),
	checkout_id      text unique,
	checkout_url     text,
	transaction_hash text,
	expires_at       timestamptz not null,
	created_at       timestamptz not null default now(),
	updated_at       timestamptz not null default now()
);

create index if not exists coinbase_topups_user_created_idx on coinbase_topups (user_id, created_at desc);
