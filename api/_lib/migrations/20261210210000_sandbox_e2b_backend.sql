-- Let a sandbox run, and an account's default, use the `e2b` backend: an E2B
-- Firecracker microVM per execution (api/_lib/sandbox/backends.js), funded by
-- the E2B for Startups grant (docs/ops/e2b-credits.md).
--
-- Both checks were written inline in 20260922220000_agent_sandbox.sql, so they
-- carry Postgres's default names. Widening a check never invalidates a row.
-- sandbox_executions.backend has no check and needs nothing.

begin;

alter table sandbox_runs drop constraint if exists sandbox_runs_backend_check;
alter table sandbox_runs
	add constraint sandbox_runs_backend_check
	check (backend in ('local', 'cloudrun', 'e2b', 'docker', 'ssh'));

alter table sandbox_settings drop constraint if exists sandbox_settings_default_backend_check;
alter table sandbox_settings
	add constraint sandbox_settings_default_backend_check
	check (default_backend in ('local', 'cloudrun', 'e2b', 'docker', 'ssh'));

commit;
