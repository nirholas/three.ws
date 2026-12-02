begin;

-- x402 prepaid balances are closed to new money (api/_lib/closed-products.js,
-- product x402_prepaid). This table is the way out: one row per withdrawal of a
-- buyer's unspent balance.
--
--   destination is pinned equal to payer by a CHECK, so no code path can ever
--   write a row that pays an address other than the wallet that funded the
--   balance.
--   nonce is unique: a signed withdrawal request can be claimed exactly once.
--   status: pending (balance claimed, payout in flight), sent (payout confirmed),
--   failed (payout definitively did not land, balance restored), unconfirmed
--   (payout may have landed, parked for an operator, never retried blindly).

create table if not exists x402_prepaid_withdrawals (
	id            uuid        primary key,
	payer         text        not null,
	network       text        not null,
	asset         text        not null,
	amount_atomic bigint      not null check (amount_atomic > 0),
	destination   text        not null,
	nonce         text        not null unique,
	status        text        not null default 'pending'
		check (status in ('pending', 'sent', 'failed', 'unconfirmed')),
	tx_signature  text,
	error         text,
	created_at    timestamptz not null default now(),
	settled_at    timestamptz,
	check (destination = payer)
);

create index if not exists x402_prepaid_withdrawals_payer_idx
	on x402_prepaid_withdrawals (payer, network, asset, created_at desc);

create index if not exists x402_prepaid_withdrawals_open_idx
	on x402_prepaid_withdrawals (status, created_at) where status in ('pending', 'unconfirmed');

commit;
