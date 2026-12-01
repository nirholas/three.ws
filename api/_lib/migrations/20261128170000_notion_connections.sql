-- Migration: Notion workspaces connected to a three.ws account.
-- Apply: npm run db:migrate
-- Idempotent.
--
-- One row per Notion authorization (bot_id) made through the three.ws public
-- Notion connection. Every finished Forge model on the connecting account is
-- written into a "three.ws models" database in that workspace as a row with
-- the prompt, preview, GLB, viewer link, tier, category and date
-- (api/_lib/notion.js, swept by api/cron/notion-sync.js).
--
-- The access and refresh tokens are sealed with the secret box
-- (api/_lib/secret-box.js). A connection Notion rejects (the workspace removed
-- the connection) or that its owner disconnects keeps its row with revoked_at
-- set and the tokens erased, so its sync history survives and a reconnect
-- stores fresh tokens.
--
-- Private models stay out of Notion unless the owner turns on include_private,
-- because a Notion database is usually shared with a team.
--
-- `sync_from` bounds the backfill: a new connection brings over the account's
-- most recent models, never its whole history. notion_synced_creations is the
-- ledger of which creation became which Notion page, so a sweep is idempotent
-- and a creation that finishes late is still picked up.

begin;

create table if not exists notion_connections (
    bot_id              text        primary key,
    user_id             uuid        not null references users(id) on delete cascade,
    workspace_id        text        not null,
    workspace_name      text,
    workspace_icon      text,
    access_token        text        not null,
    refresh_token       text,
    duplicated_template_id text,
    parent_page_id      text,
    database_id         text,
    data_source_id      text,
    database_url        text,
    status              text        not null default 'needs_page',
    last_error          text,
    sync_from           timestamptz,
    include_private     boolean     not null default false,
    synced_count        integer     not null default 0,
    last_synced_at      timestamptz,
    next_attempt_at     timestamptz,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    revoked_at          timestamptz,
    constraint notion_connections_status_check check (status in ('needs_page', 'ready', 'revoked'))
);

create index if not exists notion_connections_user on notion_connections (user_id, created_at desc);
create index if not exists notion_connections_due on notion_connections (next_attempt_at nulls first) where revoked_at is null;

create table if not exists notion_synced_creations (
    bot_id       text        not null references notion_connections(bot_id) on delete cascade,
    creation_id  uuid        not null,
    page_id      text        not null,
    page_url     text,
    synced_at    timestamptz not null default now(),
    primary key (bot_id, creation_id)
);

commit;
