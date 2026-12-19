-- Forge workflows saved to an account (/forge/workflows, docs/forge-workflows.md).
-- The graph is the same JSON the page exports (kind "three.ws/forge-workflow",
-- version 1), validated by parseWorkflow (src/forge-workflows/graph.js) before
-- it is stored, so a saved workflow always loads on the page and runs on the
-- server (api/_lib/workflow-runner/). Gallery fields (published, preview, forks,
-- ratings) belong to their own later migration.

create table if not exists forge_workflows (
	id          uuid primary key default gen_random_uuid(),
	owner_id    uuid not null references users(id) on delete cascade,
	name        text not null,
	graph       jsonb not null,
	visibility  text not null default 'private' check (visibility in ('private', 'unlisted', 'public')),
	created_at  timestamptz not null default now(),
	updated_at  timestamptz not null default now()
);

create index if not exists forge_workflows_owner_idx on forge_workflows (owner_id, updated_at desc);
