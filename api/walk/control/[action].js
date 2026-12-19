// Walk programmatic-control API - drive a *running* /walk page from outside.
//
// An external system (another agent, a CI bot, a webhook) creates a control
// session bound to an avatar it owns, then pushes commands - move the avatar to
// a world position, trigger a gesture, make it speak, swap the environment. The
// open walk page (src/walk.js at /temporary, entered with ?control=<sessionId>&ck=<token>)
// short-polls this endpoint, drains the queued commands, applies them to the
// real scene, and reports its live position back so the controller's /state read
// reflects the actual avatar.
//
// Routed via Vercel's [action] file param - one bundle, native bracket routing,
// no rewrite config:
//
//   POST /api/walk/control/session   create a session (avatar OWNER auth via
//                                     cookie/bearer) → { sessionId, controlToken,
//                                     controlUrl, expiresAt }
//   POST /api/walk/control/move      { sessionId, x, z, speed?, key? }   enqueue
//                                     or { sessionId, place, ... }: a named
//                                     landmark the walk page resolves
//   POST /api/walk/control/gesture   { sessionId, gesture, key? }        enqueue
//   POST /api/walk/control/say       { sessionId, text, voice?, key? }   enqueue
//   POST /api/walk/control/env       { sessionId, env, key? }            enqueue
//   GET  /api/walk/control/session?sessionId=…   walk client drains the queue
//   GET  /api/walk/control/poll?sessionId=…      alias of the GET above
//   GET  /api/walk/control/state?sessionId=…     live position/animation/env
//                                                 and `navigation`: the last
//                                                 move's walking | arrived |
//                                                 unreachable | cancelled | stuck
//
// When the walk environment has a baked navmesh (src/walk-navmesh.js), a move
// plans a path around obstacles and walks it; the page reports how it went in
// its next poll (?nav=&navSeq=&navPlace=&navReason=), stored as nav_state.
// The queue, sessions and state live in api/_lib/walk-control.js, shared
// with the MCP tools walk_session_open / walk_to / walk_state.
//
// Two credentials. The CREATE call is authorized as the avatar owner (a signed-in
// session cookie or a Bearer access token / API key) - only the owner of an
// avatar may open a remote-control channel to it. Every other call carries the
// opaque `controlToken` (stored only as a SHA-256 hash) as `Authorization:
// Bearer <controlToken>` OR `?ck=<controlToken>` so the walk page - which loads
// it from the URL - can poll without a header.
//
// Delivery is exactly-once: a poll claims the session's undelivered commands in
// fifo order and stamps delivered_at in the same statement, so no command is ever
// replayed across polls. Idempotency: a controller may pass `key` per (session,
// kind) so a retried push collapses onto the same row instead of duplicating.
//
// Rate limits: a coarse per-IP flood guard (60/min) plus a precise per-session
// ceiling of 60 commands/min enforced against the command table itself.

import { z } from 'zod';
import { cors, method, readJson, error, json, wrap, rateLimited } from '../../_lib/http.js';
import { parse } from '../../_lib/validate.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { sql } from '../../_lib/db.js';
import {
	getSessionUser,
	extractBearer,
	authenticateBearer,
} from '../../_lib/auth.js';
import {
	GESTURE_ORDER,
	SESSION_TTL_SEC,
	SESSION_COMMANDS_PER_MIN,
	WORLD_RADIUS,
	NAV_STATUSES,
	WalkControlError,
	clampToWorld,
	createControlSession,
	sessionForToken,
	enqueueCommand,
	sessionState,
} from '../../_lib/walk-control.js';

export const maxDuration = 10;

const GESTURES = new Set(GESTURE_ORDER);

// ── validation schemas ───────────────────────────────────────────────────────
const createSchema = z
	.object({
		avatarId: z.string().uuid().optional().nullable(),
		env: z.string().trim().min(1).max(64).optional().nullable(),
		label: z.string().trim().min(1).max(120).optional().nullable(),
	})
	.strict();

const sessionIdSchema = z.string().uuid();

const moveSchema = z
	.object({
		sessionId: sessionIdSchema,
		x: z.number().finite().optional().nullable(),
		z: z.number().finite().optional().nullable(),
		place: z.string().trim().min(1).max(80).optional().nullable(),
		speed: z.number().finite().min(0.1).max(1).optional().nullable(),
		key: z.string().trim().min(1).max(80).optional().nullable(),
	})
	.strict()
	.refine((b) => (Number.isFinite(b.x) && Number.isFinite(b.z)) || !!b.place, {
		message: 'give x and z, or a place name',
	});

const gestureSchema = z
	.object({
		sessionId: sessionIdSchema,
		gesture: z.string().trim().min(1).max(40),
		key: z.string().trim().min(1).max(80).optional().nullable(),
	})
	.strict();

const saySchema = z
	.object({
		sessionId: sessionIdSchema,
		text: z.string().trim().min(1).max(280),
		voice: z.boolean().optional().default(false),
		key: z.string().trim().min(1).max(80).optional().nullable(),
	})
	.strict();

const envSchema = z
	.object({
		sessionId: sessionIdSchema,
		env: z.string().trim().min(1).max(64),
		key: z.string().trim().min(1).max(80).optional().nullable(),
	})
	.strict();

// Live state reported by the walk client when it polls. Every field is validated
// on its own and a field that fails is simply dropped: an all-or-nothing parse
// meant one unexpected value (a motion name a newer client reports, a NaN from a
// half-initialised frame) silently discarded the position in the same poll, and
// /state then served a stale avatar with no error anywhere to explain it.
const pollFieldSchemas = {
	x: z.number().finite(),
	z: z.number().finite(),
	facing: z.number().finite(),
	motion: z.enum(['idle', 'walk', 'run']),
	env: z.string().trim().min(1).max(64),
	nav: z.enum(NAV_STATUSES),
	navSeq: z.number().int().nonnegative(),
	navPlace: z.string().trim().min(1).max(80),
	navReason: z.string().trim().min(1).max(40),
	navX: z.number().finite(),
	navZ: z.number().finite(),
};

function parsePollState(raw) {
	const state = {};
	for (const [key, schema] of Object.entries(pollFieldSchemas)) {
		if (raw[key] === undefined) continue;
		const parsed = schema.safeParse(raw[key]);
		if (parsed.success) state[key] = parsed.data;
	}
	return state;
}

// The page's report on the last move, as stored in nav_state (or null when
// this poll carried none).
function navStateFrom(state) {
	if (!state.nav) return null;
	return {
		status: state.nav,
		seq: state.navSeq ?? null,
		place: state.navPlace ?? null,
		reason: state.navReason ?? null,
		target: Number.isFinite(state.navX) && Number.isFinite(state.navZ) ? { x: state.navX, z: state.navZ } : null,
		at: new Date().toISOString(),
	};
}

// ── auth helpers ─────────────────────────────────────────────────────────────

// Resolve the signed-in / bearer user for the privileged CREATE call.
async function resolveOwner(req) {
	const bearer = extractBearer(req);
	if (bearer) {
		const user = await authenticateBearer(bearer);
		if (user?.userId) return user.userId;
	}
	const sessionUser = await getSessionUser(req);
	return sessionUser?.id || null;
}

// Pull the controlToken from `Authorization: Bearer …` (controllers) or the
// `?ck=` query param (the walk page, which only has the URL). Returns null if
// neither carries one.
function extractControlToken(req, url) {
	const bearer = extractBearer(req);
	if (bearer) return bearer;
	const ck = url.searchParams.get('ck');
	return ck ? ck.trim() : null;
}

// Enqueue through the shared queue and answer the REST caller.
async function enqueue(res, sessionId, kind, payload, dedupKey) {
	const out = await enqueueCommand(sessionId, kind, payload, dedupKey);
	if (!out.ok) {
		return rateLimited(
			res,
			{ limit: SESSION_COMMANDS_PER_MIN, remaining: 0, reset: Date.now() + 60_000 },
			`session command rate limit (${SESSION_COMMANDS_PER_MIN}/min) exceeded`,
		);
	}
	return json(res, 202, { ok: true, command: out.command });
}

// Resolve the controlToken-authorized session for a write/read, or write a 401.
// Returns the session row, or null (response already sent).
async function requireSession(req, res, url) {
	const token = extractControlToken(req, url);
	const session = await sessionForToken(token);
	if (!session) {
		error(res, 401, 'invalid_control_token', 'missing, invalid, or expired control token');
		return null;
	}
	return session;
}

// ── handlers ─────────────────────────────────────────────────────────────────

async function handleCreate(req, res) {
	const ownerId = await resolveOwner(req);
	if (!ownerId) {
		return error(res, 401, 'unauthorized', 'sign in or present a bearer token to open a control session');
	}

	const raw = await readJson(req).catch(() => ({}));
	const body = parse(createSchema, raw || {});
	let created;
	try {
		created = await createControlSession({ ownerId, avatarId: body.avatarId || null, env: body.env || null, label: body.label || null });
	} catch (e) {
		if (e instanceof WalkControlError) return error(res, e.status, e.code, e.message);
		throw e;
	}
	return json(res, 201, {
		ok: true,
		sessionId: created.sessionId,
		controlToken: created.controlToken,
		controlUrl: created.controlUrl,
		expiresAt: created.expiresAt,
		gestures: [...GESTURE_ORDER],
	});
}

async function handleMove(req, res, url) {
	const session = await requireSession(req, res, url);
	if (!session) return;
	const body = parse(moveSchema, await readJson(req));
	if (body.sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}
	// Clamp the target to the playable disc so a command can't push the avatar
	// off the ground (the client re-clamps too, but reject obviously-bad input).
	// A place name is resolved by the walk page against the landmarks and named
	// objects of whatever environment it has loaded.
	const payload = { speed: body.speed ?? null };
	if (Number.isFinite(body.x) && Number.isFinite(body.z)) Object.assign(payload, clampToWorld(body.x, body.z));
	if (body.place) payload.place = body.place;
	return enqueue(res, session.id, 'move', payload, body.key || null);
}

async function handleGesture(req, res, url) {
	const session = await requireSession(req, res, url);
	if (!session) return;
	const body = parse(gestureSchema, await readJson(req));
	if (body.sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}
	const gesture = body.gesture.toLowerCase();
	if (!GESTURES.has(gesture)) {
		return error(res, 400, 'unknown_gesture', `gesture must be one of: ${[...GESTURE_ORDER].join(', ')}`, {
			gestures: [...GESTURE_ORDER],
		});
	}
	return enqueue(res, session.id, 'gesture', { gesture }, body.key || null);
}

async function handleSay(req, res, url) {
	const session = await requireSession(req, res, url);
	if (!session) return;
	const body = parse(saySchema, await readJson(req));
	if (body.sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}
	return enqueue(res, session.id, 'say', { text: body.text, voice: !!body.voice }, body.key || null);
}

async function handleEnv(req, res, url) {
	const session = await requireSession(req, res, url);
	if (!session) return;
	const body = parse(envSchema, await readJson(req));
	if (body.sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}
	return enqueue(res, session.id, 'env', { env: body.env }, body.key || null);
}

// GET /session (and its /poll alias): the walk client drains the queue. The same
// request may carry the client's live state in the query string (?x=&z=&…) so a
// single round-trip both reports position and pulls commands.
async function handlePoll(req, res, url) {
	const sessionId = url.searchParams.get('sessionId');
	if (!sessionId || !sessionIdSchema.safeParse(sessionId).success) {
		return error(res, 400, 'bad_request', 'sessionId query param (uuid) is required');
	}
	const session = await requireSession(req, res, url);
	if (!session) return;
	if (sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}

	// Optional live-state report folded into the poll.
	const stateRaw = {
		x: url.searchParams.has('x') ? Number(url.searchParams.get('x')) : undefined,
		z: url.searchParams.has('z') ? Number(url.searchParams.get('z')) : undefined,
		facing: url.searchParams.has('facing') ? Number(url.searchParams.get('facing')) : undefined,
		motion: url.searchParams.get('motion') || undefined,
		env: url.searchParams.get('cenv') || undefined,
		nav: url.searchParams.get('nav') || undefined,
		navSeq: url.searchParams.has('navSeq') ? Number(url.searchParams.get('navSeq')) : undefined,
		navPlace: url.searchParams.get('navPlace') || undefined,
		navReason: url.searchParams.get('navReason') || undefined,
		navX: url.searchParams.has('navX') ? Number(url.searchParams.get('navX')) : undefined,
		navZ: url.searchParams.has('navZ') ? Number(url.searchParams.get('navZ')) : undefined,
	};
	const state = parsePollState(stateRaw);
	const nav = navStateFrom(state);

	// Claim every undelivered command for this session in fifo order, stamping
	// delivered_at in the same statement so they are never handed out twice.
	const commands = await sql`
		update walk_control_commands
		set delivered_at = now()
		where id in (
			select id from walk_control_commands
			where session_id = ${session.id} and delivered_at is null
			order by seq asc
			limit 50
		)
		returning id, seq, kind, payload
	`;

	// Record the client's check-in + any reported state, and extend the TTL.
	await sql`
		update walk_control_sessions
		set client_seen_at = now(),
		    expires_at = now() + ${`${SESSION_TTL_SEC} seconds`}::interval,
		    pos_x = coalesce(${state.x ?? null}, pos_x),
		    pos_z = coalesce(${state.z ?? null}, pos_z),
		    facing = coalesce(${state.facing ?? null}, facing),
		    motion = coalesce(${state.motion ?? null}, motion),
		    current_env = coalesce(${state.env ?? null}, current_env)
		where id = ${session.id}
	`;
	if (nav) await recordNavState(session.id, nav);

	return json(
		res,
		200,
		{
			ok: true,
			sessionId: session.id,
			commands: commands
				.sort((a, b) => Number(a.seq) - Number(b.seq))
				.map((c) => ({ id: String(c.id), seq: Number(c.seq), kind: c.kind, ...c.payload })),
		},
		{ 'cache-control': 'no-store' },
	);
}

// GET /state: the controller reads the avatar's live position/animation/env, as
// last reported by the walk client.
async function handleState(req, res, url) {
	const sessionId = url.searchParams.get('sessionId');
	if (!sessionId || !sessionIdSchema.safeParse(sessionId).success) {
		return error(res, 400, 'bad_request', 'sessionId query param (uuid) is required');
	}
	const session = await requireSession(req, res, url);
	if (!session) return;
	if (sessionId !== session.id) {
		return error(res, 403, 'session_mismatch', 'control token does not authorize this session');
	}

	return json(res, 200, { ok: true, ...(await sessionState(session)) }, { 'cache-control': 'no-store' });
}

// nav_state arrives with migration 20261219120000_walk_control_nav_state.sql.
// A server that runs before it is applied keeps every poll working and only
// skips the navigation report (Postgres 42703: undefined column).
async function recordNavState(sessionId, nav) {
	try {
		await sql`
			update walk_control_sessions
			set nav_state = ${JSON.stringify(nav)}::jsonb
			where id = ${sessionId} and nav_state is distinct from ${JSON.stringify(nav)}::jsonb
		`;
	} catch (e) {
		if (e?.code !== '42703') throw e;
	}
}

// ── dispatch ─────────────────────────────────────────────────────────────────
const WRITE_ACTIONS = new Set(['move', 'gesture', 'say', 'env']);
const POLL_ACTIONS = new Set(['session', 'poll']);

export default wrap(async (req, res) => {
	// Controllers and the embedded walk page may call cross-origin, so open CORS.
	if (cors(req, res, { origins: '*', methods: 'GET,POST,OPTIONS' })) return;

	const url = new URL(req.url, 'http://x');
	const action = (req.query?.action || url.pathname.split('/').pop() || '').toLowerCase();

	// Coarse per-IP flood guard across every action (60/min).
	const ip = clientIp(req);
	const rl = await limits.irlInteractIp(ip);
	if (!rl.success) return rateLimited(res, rl, 'too many control requests from this IP');

	// CONTRACT - public, machine-readable description of the control surface so a
	// caller can discover routes, payload shapes, the gesture vocabulary, and the
	// auth model without out-of-band docs. GET only.
	if (action === 'contract') {
		if (!method(req, res, ['GET'])) return;
		return json(
			res,
			200,
			{
				name: 'walk-control',
				description:
					'Programmatically drive a running /walk avatar: create a session, push move/gesture/say/env commands, and read live state.',
				base: '/api/walk/control',
				auth: {
					create: 'avatar owner - session cookie OR Authorization: Bearer <accessToken|apiKey>',
					commands: 'control token - Authorization: Bearer <controlToken> OR ?ck=<controlToken>',
				},
				rateLimits: {
					perIp: '60 requests / minute',
					perSession: `${SESSION_COMMANDS_PER_MIN} commands / minute`,
				},
				sessionTtlSec: SESSION_TTL_SEC,
				gestures: [...GESTURE_ORDER],
				worldRadius: WORLD_RADIUS,
				endpoints: [
					{
						method: 'POST',
						path: '/session',
						auth: 'owner',
						body: { avatarId: 'uuid?', env: 'string?', label: 'string?' },
						returns: { sessionId: 'uuid', controlToken: 'string', controlUrl: 'string', expiresAt: 'iso8601' },
					},
					{
						method: 'POST',
						path: '/move',
						auth: 'control',
						body: { sessionId: 'uuid', x: 'number?', z: 'number?', place: 'string? (a landmark or named object; x+z or place is required)', speed: 'number(0.1-1)?', key: 'string?' },
						description: 'With a baked navmesh the avatar plans a path around obstacles; /state reports navigation.status.',
					},
					{
						method: 'POST',
						path: '/gesture',
						auth: 'control',
						body: { sessionId: 'uuid', gesture: 'enum(gestures)', key: 'string?' },
					},
					{
						method: 'POST',
						path: '/say',
						auth: 'control',
						body: { sessionId: 'uuid', text: 'string(1-280)', voice: 'boolean?', key: 'string?' },
					},
					{
						method: 'POST',
						path: '/env',
						auth: 'control',
						body: { sessionId: 'uuid', env: 'string', key: 'string?' },
					},
					{
						method: 'GET',
						path: '/session?sessionId=…  (alias: /poll)',
						auth: 'control',
						description: 'Walk client drains queued commands; may fold live state via ?x=&z=&facing=&motion=&cenv= and the last move\'s outcome via ?nav=&navSeq=&navPlace=&navReason=&navX=&navZ=.',
						returns: { commands: '[{ id, seq, kind, ...payload }]' },
					},
					{
						method: 'GET',
						path: '/state?sessionId=…',
						auth: 'control',
						returns: { connected: 'boolean', position: '{x,z}|null', facing: 'number|null', motion: 'string|null', env: 'string|null', pendingCommands: 'int', navigation: `{ status: ${NAV_STATUSES.join('|')}, seq, place, reason, target }|null` },
					},
				],
				clientOptIn: '/temporary?control=<sessionId>&ck=<controlToken>',
			},
			{ 'cache-control': 'public, max-age=300' },
		);
	}

	// CREATE - privileged owner auth, POST only.
	if (action === 'session' && req.method === 'POST') {
		return handleCreate(req, res);
	}

	// WRITE commands - POST only, controlToken auth.
	if (WRITE_ACTIONS.has(action)) {
		if (!method(req, res, ['POST'])) return;
		if (action === 'move') return handleMove(req, res, url);
		if (action === 'gesture') return handleGesture(req, res, url);
		if (action === 'say') return handleSay(req, res, url);
		if (action === 'env') return handleEnv(req, res, url);
	}

	// POLL / drain - GET only, controlToken auth.
	if (POLL_ACTIONS.has(action)) {
		if (!method(req, res, ['GET'])) return;
		return handlePoll(req, res, url);
	}

	// STATE - GET only, controlToken auth.
	if (action === 'state') {
		if (!method(req, res, ['GET'])) return;
		return handleState(req, res, url);
	}

	return error(res, 404, 'not_found', `unknown control action "${action}"`);
});
