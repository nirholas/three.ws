-- The model library (/models): people list a 3D model as free, for sale, or to
-- look at only. The original file sits in the private bucket under original_key
-- and is handed out by api/model-listings.js; visitors are shown preview_key, a
-- rougher copy. Prices and purchases reuse asset_prices / asset_purchases with
-- item_type 'model'.

create table if not exists model_listings (
	id              uuid primary key default gen_random_uuid(),
	owner_id        uuid not null references users(id) on delete cascade,
	title           text not null check (length(title) between 1 and 100),
	description     text not null default '' check (length(description) <= 2000),
	category        text not null,
	access          text not null check (access in ('free', 'paid', 'view_only')),
	license         text not null check (license in ('cc0', 'cc-by', 'personal')),
	-- draft: no file yet. processing: being checked. held: waiting for a safety
	-- answer. blocked: refused. removed: taken down by its owner, kept only so
	-- people who bought it can still download it.
	status          text not null default 'draft'
	                check (status in ('draft', 'processing', 'live', 'held', 'blocked', 'removed')),
	status_note     text,
	upload_key      text,
	original_key    text,
	original_bytes  bigint,
	original_sha256 text,
	preview_key     text,
	thumb_key       text,
	faces           int,
	preview_faces   int,
	size_mm         jsonb,
	print_score     int,
	safety          jsonb,
	like_count      int not null default 0,
	download_count  int not null default 0,
	published_at    timestamptz,
	created_at      timestamptz not null default now(),
	updated_at      timestamptz not null default now(),
	check (status <> 'live' or (original_key is not null and preview_key is not null and thumb_key is not null))
);

create index if not exists model_listings_new_idx on model_listings (published_at desc) where status = 'live';
create index if not exists model_listings_category_idx on model_listings (category) where status = 'live';
create index if not exists model_listings_owner_idx on model_listings (owner_id, created_at desc);

create table if not exists model_listing_likes (
	listing_id  uuid not null references model_listings(id) on delete cascade,
	user_id     uuid not null references users(id) on delete cascade,
	created_at  timestamptz not null default now(),
	primary key (listing_id, user_id)
);

create index if not exists model_listing_likes_user_idx on model_listing_likes (user_id);

alter table asset_prices drop constraint if exists asset_prices_item_type_check;
alter table asset_prices add constraint asset_prices_item_type_check
	check (item_type in ('avatar', 'agent', 'plugin', 'model'));

alter table asset_purchases drop constraint if exists asset_purchases_item_type_check;
alter table asset_purchases add constraint asset_purchases_item_type_check
	check (item_type in ('avatar', 'agent', 'plugin', 'model'));

alter table platform_fee_events drop constraint if exists platform_fee_events_source_check;
alter table platform_fee_events add constraint platform_fee_events_source_check
	check (source in (
		'pump_trade', 'pump_launch', 'agent_trade', 'skill_purchase',
		'skill_bundle', 'subscription', 'x402_skill_split', 'model_purchase'
	));
