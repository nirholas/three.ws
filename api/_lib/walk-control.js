// The /walk remote-control channel's data layer, shared by the REST surface
// (api/walk/control/[action].js) and the MCP tools (api/_mcp/tools/walk.js),
// so both drive one queue: walk_control_sessions + walk_control_commands
// (migrations 20260621160000_walk_control.sql and
// 20261219120000_walk_control_nav_state.sql).

import { sql } from './db.js';
import { sha256, randomToken } from './crypto.js';

// The avatar's gesture vocabulary, kept in lockstep with GESTURE_ORDER in
// src/walk-gestures.js (the client-side source of truth). Inlined here so
// serverless functions never pull the Three.js-backed gesture modules.
export const GESTURE_ORDER = Object.freeze(['wave', 'dance', 'sit', 'point', 'cheer', 'agree', 'disagree', 'talking']);

// How long a freshly-created control session stays drivable. Re-extended on
// each successful command push and on each walk-client poll.
export const SESSION_TTL_SEC = 60 * 60;

// Per-session command ceiling: 60 commands a minute, counted against the
// command table so it holds across server instances.
export const SESSION_COMMANDS_PER_MIN = 60;

// The world is a disc of radius 12 m (GROUND_RADIUS in src/walk.js); move
// targets are clamped just inside it.
export const WORLD_RADIUS = 11.5;

// What the walk page reports about the last move it was given.
export const NAV_STATUSES = Object.freeze(['walking', 'arrived', 'unreachable', 'cancelled', 'stuck', 'idle']);

export class WalkControlError extends Error {
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

export function clampToWorld(x, z) {
	const r = Math.hypot(x, z);
	if (r <= WORLD_RADIUS) return { x, z };
	const k = WORLD_RADIUS / r;
	return { x: x * k, z: z * k };
}

/**
 * Open a control session for `ownerId`. When `avatarId` is given it must be
 * an avatar the owner has. Returns { sessionId, controlToken, controlUrl,
 * expiresAt }; the token is returned once and stored only as a hash.
 */
export async function createControlSession({ ownerId, avatarId = null, env = null, label = null }) {
	let ownedAvatar = null;
	if (avatarId) {
		const rows = await sql`
			select id from avatars
			where id = ${avatarId} and owner_id = ${ownerId} and deleted_at is null
			limit 1
		`;
		if (!rows[0]) throw new WalkControlError(403, 'forbidden', 'avatar not found or not owned by you');
		ownedAvatar = rows[0].id;
	}
	const controlToken = randomToken(32);
	const tokenHash = await sha256(controlToken);
	const rows = await sql`
		insert into walk_control_sessions (owner_id, avatar_id, token_hash, label, env_id, expires_at)
		values (
			${ownerId}, ${ownedAvatar}, ${tokenHash}, ${label || null}, ${env || null},
			now() + ${`${SESSION_TTL_SEC} seconds`}::interval
		)
		returning id, expires_at
	`;
	const session = rows[0];
	// The deep link the walk page opens to enter control mode. Relative so it
	// resolves against whatever host serves the API. The walk runtime
	// (src/walk.js, pages/temporary.html) is served at /temporary; /walk is
	// the landing page and never reads ?control=.
	const qs = new URLSearchParams({ control: session.id, ck: controlToken });
	if (ownedAvatar) qs.set('avatar', ownedAvatar);
	if (env) qs.set('env', env);
	return {
		sessionId: session.id,
		controlToken,
		controlUrl: `/temporary?${qs.toString()}`,
		expiresAt: session.expires_at,
		avatarId: ownedAvatar,
	};
}

// Sessions are read with `select *` so a server that runs before the
// nav_state migration still reads every other column (nav_state is then
// simply absent and navigationOf() answers null).

/** The live session a control token authorizes, or null. Expired ones are reaped. */
export async function sessionForToken(token) {
	if (!token) return null;
	const hash = await sha256(token);
	const rows = await sql`
		select *
		from walk_control_sessions
		where token_hash = ${hash}
		limit 1
	`;
	return liveOrReap(rows[0]);
}

/**
 * The live session `sessionId` if `ownerId` owns it, else null. A pure read
 * (the MCP walk_state tool is read-only): an expired row is simply not
 * returned, and the token path above reaps it on its next use.
 */
export async function sessionForOwner(sessionId, ownerId) {
	if (!sessionId || !ownerId) return null;
	const rows = await sql`
		select *
		from walk_control_sessions
		where id = ${sessionId} and owner_id = ${ownerId} and expires_at > now()
		limit 1
	`;
	return rows[0] || null;
}

async function liveOrReap(s) {
	if (!s) return null;
	if (new Date(s.expires_at) <= new Date()) {
		// Lazy reclaim of an expired channel; its commands cascade-delete.
		await sql`delete from walk_control_sessions where id = ${s.id}`;
		return null;
	}
	return s;
}

export async function touchSession(sessionId) {
	await sql`
		update walk_control_sessions
		set expires_at = now() + ${`${SESSION_TTL_SEC} seconds`}::interval
		where id = ${sessionId}
	`;
}

/**
 * Enqueue one command, enforcing the per-session ceiling and the optional
 * (session, kind, key) idempotency collapse. Returns { ok: true, command } or
 * { ok: false, rateLimited: true, limit }.
 */
export async function enqueueCommand(sessionId, kind, payload, dedupKey = null) {
	const [{ n }] = await sql`
		select count(*)::int as n
		from walk_control_commands
		where session_id = ${sessionId} and created_at > now() - interval '1 minute'
	`;
	if (n >= SESSION_COMMANDS_PER_MIN) return { ok: false, rateLimited: true, limit: SESSION_COMMANDS_PER_MIN };
	const rows = dedupKey
		? await sql`
			insert into walk_control_commands (session_id, seq, kind, payload, dedup_key)
			values (
				${sessionId},
				coalesce((select max(seq) from walk_control_commands where session_id = ${sessionId}), 0) + 1,
				${kind},
				${JSON.stringify(payload)}::jsonb,
				${dedupKey}
			)
			on conflict (session_id, kind, dedup_key) where dedup_key is not null
			do update set payload = excluded.payload
			returning id, seq, kind, created_at
		`
		: await sql`
			insert into walk_control_commands (session_id, seq, kind, payload)
			values (
				${sessionId},
				coalesce((select max(seq) from walk_control_commands where session_id = ${sessionId}), 0) + 1,
				${kind},
				${JSON.stringify(payload)}::jsonb
			)
			returning id, seq, kind, created_at
		`;
	await touchSession(sessionId);
	const cmd = rows[0];
	return { ok: true, command: { id: String(cmd.id), seq: Number(cmd.seq), kind: cmd.kind } };
}

/** The navigation report stored by the walk page's last poll, or null. */
export function navigationOf(session) {
	const nav = session?.nav_state;
	if (!nav || typeof nav !== 'object') return null;
	return {
		status: NAV_STATUSES.includes(nav.status) ? nav.status : null,
		seq: Number.isFinite(nav.seq) ? nav.seq : null,
		place: typeof nav.place === 'string' ? nav.place : null,
		reason: typeof nav.reason === 'string' ? nav.reason : null,
		target: nav.target && Number.isFinite(nav.target.x) && Number.isFinite(nav.target.z) ? { x: nav.target.x, z: nav.target.z } : null,
	};
}

/** The controller-facing view of a session (GET /state, MCP walk_state). */
export async function sessionState(session) {
	const [{ pending }] = await sql`
		select count(*)::int as pending
		from walk_control_commands
		where session_id = ${session.id} and delivered_at is null
	`;
	const connected = !!session.client_seen_at && Date.now() - new Date(session.client_seen_at).getTime() < 10_000;
	return {
		sessionId: session.id,
		avatarId: session.avatar_id || null,
		connected,
		clientSeenAt: session.client_seen_at || null,
		expiresAt: session.expires_at,
		pendingCommands: pending,
		position: session.pos_x != null && session.pos_z != null ? { x: session.pos_x, z: session.pos_z } : null,
		facing: session.facing,
		motion: session.motion || null,
		env: session.current_env || session.env_id || null,
		navigation: navigationOf(session),
	};
}
