-- Migration: remember how the last remote-control move went on /walk.
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261219120000_walk_control_nav_state.sql
-- Idempotent. Additive: one nullable column.
--
-- When the walk environment has a baked navmesh, a `move` command plans a path
-- around obstacles and walks it (src/walk-navmesh.js). The walk page reports
-- the outcome in its poll and api/walk/control/[action].js stores it here, so
-- GET /api/walk/control/state and the MCP tool walk_state can answer
-- { status: walking | arrived | unreachable | cancelled | stuck | idle, seq,
-- place, reason, target, at }. NULL until the page reports a move.

alter table walk_control_sessions
	add column if not exists nav_state jsonb;
