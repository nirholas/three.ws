-- Migration: Google Cloud Marketplace SaaS product (accounts, entitlements, Pub/Sub events, metered usage).
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261210190000_google_cloud_marketplace.sql
-- Idempotent.
--
-- A buyer who purchases the three.ws SaaS product on Google Cloud Marketplace is
-- sent to /api/google-cloud-marketplace/signup with a Google-signed JWT, lands on
-- /google-cloud/activate, and links the Google procurement account to a signed-in
-- three.ws account. Google then drives entitlements (plan, plan change,
-- cancellation, deletion) through Pub/Sub; api/_lib/google-cloud-marketplace.js
-- re-reads each entitlement from the Partner Procurement API and users.plan is
-- recomputed from every entitlement the user holds, so a Google Cloud
-- subscription grants exactly the plan an on-chain payment would.
--
--   google_cloud_accounts       one row per Google procurement account, linked to the
--                               three.ws user who completed sign-up.
--   google_cloud_entitlements   Google's copy of each entitlement (the Procurement API is
--                               the source of truth; refreshed on every event).
--   google_cloud_events         one row per Pub/Sub eventId, so a redelivered event is
--                               applied once and a failed one is retried.
--   google_cloud_usage_events   one row per entitlement, dimension and hour reported to
--                               Service Control (optional usage-based pricing).

begin;

create table if not exists google_cloud_accounts (
	id                     text primary key,
	user_id                uuid references users(id) on delete set null,
	google_user_identity   text,
	signup_roles           text[] not null default '{}',
	signup_orders          text[] not null default '{}',
	signup_at              timestamptz,
	linked_at              timestamptz,
	approved_at            timestamptz,
	deleted_at             timestamptz,
	created_at             timestamptz not null default now(),
	updated_at             timestamptz not null default now()
);

create index if not exists google_cloud_accounts_user_idx
	on google_cloud_accounts (user_id) where user_id is not null;

create table if not exists google_cloud_entitlements (
	id                     text primary key,
	account_id             text not null references google_cloud_accounts(id) on delete cascade,
	plan_id                text,
	new_pending_plan       text,
	state                  text not null,
	product                text,
	usage_reporting_id     text,
	order_id               text,
	cancellation_reason    text,
	subscription_end_time  timestamptz,
	offer_end_time         timestamptz,
	activated_at           timestamptz,
	metered_through        timestamptz,
	raw                    jsonb not null default '{}'::jsonb,
	created_at             timestamptz not null default now(),
	updated_at             timestamptz not null default now()
);

create index if not exists google_cloud_entitlements_account_idx
	on google_cloud_entitlements (account_id);
create index if not exists google_cloud_entitlements_metering_idx
	on google_cloud_entitlements (metered_through) where usage_reporting_id is not null;

create table if not exists google_cloud_events (
	event_id         text primary key,
	event_type       text not null,
	entitlement_id   text,
	account_id       text,
	outcome          text not null default 'received'
		check (outcome in ('received', 'applied', 'ignored', 'failed')),
	error            text,
	raw              jsonb not null default '{}'::jsonb,
	received_at      timestamptz not null default now(),
	processed_at     timestamptz
);

create index if not exists google_cloud_events_entitlement_idx
	on google_cloud_events (entitlement_id, received_at desc) where entitlement_id is not null;

create table if not exists google_cloud_usage_events (
	id                    uuid primary key default gen_random_uuid(),
	entitlement_id        text not null references google_cloud_entitlements(id) on delete cascade,
	dimension             text not null,
	effective_start_time  timestamptz not null,
	quantity              numeric(18,6) not null check (quantity > 0),
	status                text not null default 'pending'
		check (status in ('pending', 'accepted', 'rejected', 'expired')),
	operation_id          text not null,
	message               text,
	attempts              integer not null default 0,
	created_at            timestamptz not null default now(),
	updated_at            timestamptz not null default now(),
	unique (entitlement_id, dimension, effective_start_time)
);

create index if not exists google_cloud_usage_events_pending_idx
	on google_cloud_usage_events (created_at) where status = 'pending';

commit;
