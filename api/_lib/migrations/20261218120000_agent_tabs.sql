-- Agent Tab (docs/agent-tab.md, api/_lib/agent-tab/service.js): a visitor signs
-- one gasless USDC authorization for a ceiling, three.ws moves it into Base's
-- AuthCaptureEscrow, charges each use against it, captures what was used and
-- voids the rest back to the visitor.
--
-- agent_tabs: one row per tab. payment_info holds the exact PaymentInfo terms
-- the visitor signed (serializePaymentInfo, bigints as decimal strings) and
-- payment_hash is the escrow's own getHash of them, so the row and the chain
-- always name the same payment. held_units is what escrow holds for us after
-- authorize; captured_units is what has been paid out. Amounts are USDC base
-- units (6 decimals). The tab token is shown to the visitor once and only its
-- sha256 is kept. expires_at is the terms' authorizationExpiry: after it the
-- operator can no longer capture, and the visitor can reclaim from escrow alone.
--
-- agent_tab_charges: one row per billable use. A row with capture_tx null is
-- pending; settlement groups pending rows by creator into one capture each and
-- stamps that capture's tx hash on them. While a capture is in flight its rows
-- carry captured_at with capture_tx still null (a short claim, so two settlers
-- never capture the same use). call_id makes a retried charge a no-op.

create table if not exists agent_tabs (
	id              uuid primary key default gen_random_uuid(),
	agent_id        uuid not null,
	visitor_user_id uuid null,
	chain_id        integer not null,
	payer           text not null,
	operator        text not null,
	receiver        text not null,
	payment_info    jsonb not null,
	payment_hash    text not null unique,
	token_hash      text not null,
	status          text not null default 'opened'
		check (status in ('opened', 'active', 'closing', 'closed', 'expired', 'failed')),
	held_units      numeric(40, 0) not null default 0,
	captured_units  numeric(40, 0) not null default 0,
	markup_bps      integer not null default 0 check (markup_bps between 0 and 10000),
	owner_payout    text null,
	authorize_tx    text,
	void_tx         text,
	expires_at      timestamptz not null,
	created_at      timestamptz not null default now(),
	updated_at      timestamptz not null default now(),
	closed_at       timestamptz
);

create index if not exists agent_tabs_agent_payer_status_idx on agent_tabs (agent_id, payer, status);
create index if not exists agent_tabs_status_expires_idx on agent_tabs (status, expires_at);

create table if not exists agent_tab_charges (
	id                bigserial primary key,
	tab_id            uuid not null references agent_tabs(id) on delete cascade,
	amount_units      numeric(40, 0) not null check (amount_units > 0),
	creator           text null,
	creator_share_bps integer not null default 0,
	memo              text not null default '',
	call_id           text unique,
	capture_tx        text null,
	captured_at       timestamptz null,
	created_at        timestamptz not null default now()
);

create index if not exists agent_tab_charges_pending_idx on agent_tab_charges (tab_id) where capture_tx is null;
