-- Headless runs of saved Forge workflows (POST /api/workflows/<id>/run, the
-- run_workflow MCP tool). The graph is snapshotted when the run starts, so
-- editing the workflow mid-run changes nothing. `state` holds every finished
-- step's outputs keyed by its step signature, plus the job id of a step still
-- running, so a crash or a restart resumes where the run stopped and a cached
-- step is never run twice (api/_lib/workflow-runner/advance.js). A run advances
-- only while someone polls it; lease_until and lease_token let exactly one
-- advance work on a run at a time.

create table if not exists forge_workflow_runs (
	id              uuid primary key default gen_random_uuid(),
	workflow_id     uuid references forge_workflows(id) on delete set null,
	owner_id        uuid not null references users(id) on delete cascade,
	graph_snapshot  jsonb not null,
	inputs          jsonb not null default '{}'::jsonb,
	state           jsonb not null default '{}'::jsonb,
	status          text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
	lease_until     timestamptz,
	lease_token     text,
	created_at      timestamptz not null default now(),
	updated_at      timestamptz not null default now(),
	finished_at     timestamptz
);

create index if not exists forge_workflow_runs_owner_idx on forge_workflow_runs (owner_id, created_at desc);
create index if not exists forge_workflow_runs_workflow_idx on forge_workflow_runs (workflow_id, created_at desc);
