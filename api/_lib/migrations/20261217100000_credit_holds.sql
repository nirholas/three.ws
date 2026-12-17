-- Credits set aside while a paid model call runs (api/_lib/ai-billing.js), so one
-- small balance cannot start many expensive calls at once. A row lives for the
-- length of one call; one that is never released stops counting at expires_at.

create table if not exists credit_holds (
	id          uuid primary key,
	user_id     uuid not null references users(id) on delete cascade,
	amount_usd  numeric(20, 6) not null check (amount_usd > 0),
	expires_at  timestamptz not null,
	created_at  timestamptz not null default now()
);

create index if not exists credit_holds_user_idx on credit_holds (user_id, expires_at);
