// The /walk remote-control channel with navmesh navigation
// (api/walk/control/[action].js over api/_lib/walk-control.js) and the MCP
// tools that drive the same queue (api/_mcp/tools/walk.js).
//
// Pinned here:
//   1. the control link opens the walk runtime. It pointed at /walk, which
//      became the marketing landing page (walk-landing.html), so an opened
//      link never polled and no command was ever applied; the runtime
//      (src/walk.js) is served at /temporary.
//   2. move accepts a place name instead of x/z and refuses a move with
//      neither.
//   3. the page's report on the last move (?nav=&navSeq=&...) is stored as
//      nav_state and /state answers it as `navigation`; a database without
//      the nav_state column (migration not applied yet) keeps polls working.
//   4. walk_session_open / walk_to / walk_state enqueue into the same table,
//      only for the session's owner.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const sqlCalls = [];
const sqlHandlers = { fn: null };
function sqlMock(strings, ...values) {
	const text = Array.isArray(strings) ? strings.join('?') : String(strings);
	sqlCalls.push({ text, values });
	try {
		return Promise.resolve(sqlHandlers.fn ? sqlHandlers.fn(text, values) || [] : []);
	} catch (e) {
		return Promise.reject(e);
	}
}
vi.mock('../api/_lib/db.js', () => ({
	sql: (...a) => sqlMock(...a),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
	isStoragePressured: () => false,
}));

const getSessionUserMock = vi.fn(async () => null);
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: (...a) => getSessionUserMock(...a),
	authenticateBearer: async () => null,
	extractBearer: (req) => {
		const h = req.headers?.authorization || '';
		return h.startsWith('Bearer ') ? h.slice(7) : null;
	},
	hasScope: () => true,
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { irlInteractIp: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 60_000 }) },
	clientIp: () => '203.0.113.7',
}));
vi.mock('../api/_lib/env.js', () => ({ env: { APP_ORIGIN: 'https://three.ws' } }));
vi.mock('../api/_lib/sentry.js', () => ({ captureException: vi.fn() }));
vi.mock('../api/_lib/alerts.js', () => ({ sendOpsAlert: vi.fn() }));
vi.mock('../api/_lib/zauth.js', () => ({ instrument: () => false, drain: vi.fn() }));

const { default: controlHandler } = await import('../api/walk/control/[action].js');
const { toolDefs } = await import('../api/_mcp/tools/walk.js');
const tool = (name) => toolDefs.find((t) => t.name === name);

const SESSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function makeReqRes(method, url, { body, headers, query } = {}) {
	const req = {
		method,
		url,
		headers: { host: 'three.ws', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
		query: query || {},
	};
	if (body !== undefined) req.body = body;
	const res = {
		statusCode: 0,
		body: null,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		removeHeader(k) { delete this.headers[k.toLowerCase()]; },
		writeHead(code, h) { this.statusCode = code; if (h) Object.assign(this.headers, h); return this; },
		end(b) { this.body = b ?? null; },
		get headersSent() { return this.body !== null; },
		get writableEnded() { return this.body !== null; },
	};
	return { req, res };
}
const parsed = (res) => JSON.parse(res.body);

function sessionRow(extra = {}) {
	return {
		id: SESSION_ID,
		owner_id: USER_ID,
		avatar_id: null,
		env_id: 'park',
		pos_x: 1.5,
		pos_z: -2,
		facing: 0.4,
		motion: 'walk',
		current_env: 'park',
		client_seen_at: new Date().toISOString(),
		created_at: new Date().toISOString(),
		expires_at: new Date(Date.now() + 3_600_000).toISOString(),
		...extra,
	};
}

// Answers the queries a live session produces; `row` is what a session lookup returns.
function stub({ row = sessionRow(), onUpdate = null } = {}) {
	sqlHandlers.fn = (text, values) => {
		if (/insert into walk_control_sessions/.test(text)) return [{ id: SESSION_ID, expires_at: row.expires_at }];
		if (/from walk_control_sessions/.test(text)) {
			// sessionForOwner filters on owner_id: answer only for the owner.
			if (/owner_id = \?/.test(text) && values[1] !== row.owner_id) return [];
			return [row];
		}
		if (/select count\(\*\)::int as n/.test(text)) return [{ n: 0 }];
		if (/select count\(\*\)::int as pending/.test(text)) return [{ pending: 1 }];
		if (/insert into walk_control_commands/.test(text)) return [{ id: 77, seq: 3, kind: values[1] ?? 'move', created_at: new Date().toISOString() }];
		if (/update walk_control_sessions/.test(text)) return onUpdate ? onUpdate(text, values) : [];
		return [];
	};
}

const insertedPayload = () => {
	const call = sqlCalls.find((c) => /insert into walk_control_commands/.test(c.text));
	return call ? JSON.parse(call.values.find((v) => typeof v === 'string' && v.startsWith('{'))) : null;
};

beforeEach(() => {
	sqlCalls.length = 0;
	sqlHandlers.fn = null;
	getSessionUserMock.mockReset().mockResolvedValue(null);
});

describe('POST /api/walk/control/session', () => {
	it('hands back a control link that opens the walk runtime, not the landing page', async () => {
		getSessionUserMock.mockResolvedValue({ id: USER_ID });
		stub();
		const { req, res } = makeReqRes('POST', '/api/walk/control/session', { query: { action: 'session' }, body: { env: 'park' } });
		await controlHandler(req, res);
		expect(res.statusCode).toBe(201);
		const url = new URL(parsed(res).controlUrl, 'https://three.ws');
		expect(url.pathname).toBe('/temporary');
		expect(url.searchParams.get('control')).toBe(SESSION_ID);
		expect(url.searchParams.get('ck')).toBe(parsed(res).controlToken);
		expect(url.searchParams.get('env')).toBe('park');
	});
});

describe('POST /api/walk/control/move', () => {
	const move = (body) =>
		makeReqRes('POST', '/api/walk/control/move', { query: { action: 'move' }, headers: { authorization: 'Bearer tok' }, body: { sessionId: SESSION_ID, ...body } });

	it('queues a move to a named place without coordinates', async () => {
		stub();
		const { req, res } = move({ place: 'the old shade tree' });
		await controlHandler(req, res);
		expect(res.statusCode).toBe(202);
		expect(insertedPayload()).toEqual({ speed: null, place: 'the old shade tree' });
	});

	it('clamps coordinates into the world and refuses a move with no target', async () => {
		stub();
		let { req, res } = move({ x: 30, z: 0 });
		await controlHandler(req, res);
		expect(res.statusCode).toBe(202);
		expect(insertedPayload()).toEqual({ speed: null, x: 11.5, z: 0 });

		sqlCalls.length = 0;
		({ req, res } = move({}));
		await controlHandler(req, res);
		expect(res.statusCode).toBe(400);
		expect(sqlCalls.some((c) => /insert into walk_control_commands/.test(c.text))).toBe(false);
	});
});

describe('navigation report', () => {
	it('stores the page report as nav_state and serves it from /state', async () => {
		const updates = [];
		stub({ onUpdate: (text, values) => (updates.push({ text, values }), []) });
		const q = `sessionId=${SESSION_ID}&ck=tok&x=1&z=2&nav=arrived&navSeq=4&navPlace=the%20old%20shade%20tree&navX=-4.15&navZ=4.167`;
		const { req, res } = makeReqRes('GET', `/api/walk/control/poll?${q}`, { query: { action: 'poll' } });
		await controlHandler(req, res);
		expect(res.statusCode).toBe(200);
		const navUpdate = updates.find((u) => /nav_state/.test(u.text));
		const stored = JSON.parse(navUpdate.values[0]);
		expect(stored).toMatchObject({ status: 'arrived', seq: 4, place: 'the old shade tree', target: { x: -4.15, z: 4.167 } });

		stub({ row: sessionRow({ nav_state: stored }) });
		const r2 = makeReqRes('GET', `/api/walk/control/state?sessionId=${SESSION_ID}&ck=tok`, { query: { action: 'state' } });
		await controlHandler(r2.req, r2.res);
		expect(parsed(r2.res).navigation).toEqual({ status: 'arrived', seq: 4, place: 'the old shade tree', reason: null, target: { x: -4.15, z: 4.167 } });
	});

	it('ignores an unknown status and keeps polling when the column is missing', async () => {
		stub({
			onUpdate: (text) => {
				if (/nav_state/.test(text)) throw Object.assign(new Error('column "nav_state" does not exist'), { code: '42703' });
				return [];
			},
		});
		let { req, res } = makeReqRes('GET', `/api/walk/control/poll?sessionId=${SESSION_ID}&ck=tok&nav=walking&navSeq=1`, { query: { action: 'poll' } });
		await controlHandler(req, res);
		expect(res.statusCode).toBe(200);

		sqlCalls.length = 0;
		({ req, res } = makeReqRes('GET', `/api/walk/control/poll?sessionId=${SESSION_ID}&ck=tok&nav=teleported`, { query: { action: 'poll' } }));
		await controlHandler(req, res);
		expect(res.statusCode).toBe(200);
		expect(sqlCalls.some((c) => /nav_state/.test(c.text))).toBe(false);
	});
});

describe('MCP walk tools', () => {
	const auth = { userId: USER_ID, scope: 'avatars:read avatars:write' };

	it('declares annotations and scopes for every tool', () => {
		expect(toolDefs.map((t) => t.name)).toEqual(['walk_session_open', 'walk_to', 'walk_state']);
		for (const t of toolDefs) {
			expect(Object.keys(t.annotations).sort()).toEqual(['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint']);
			expect(t.annotations.destructiveHint).toBe(false);
			expect(t.scope).toMatch(/^avatars:(read|write)$/);
		}
		expect(tool('walk_state').annotations.readOnlyHint).toBe(true);
	});

	it('walk_session_open returns an absolute link to the walk runtime', async () => {
		stub();
		const out = await tool('walk_session_open').handler({ env: 'beach' }, auth);
		expect(out.structuredContent.session_id).toBe(SESSION_ID);
		const url = new URL(out.structuredContent.control_url);
		expect(url.origin).toBe('https://three.ws');
		expect(url.pathname).toBe('/temporary');
		expect(url.searchParams.get('env')).toBe('beach');
	});

	it('walk_to queues a move on the owner session through the shared queue', async () => {
		stub();
		const out = await tool('walk_to').handler({ session_id: SESSION_ID, place: 'the far benches' }, auth);
		expect(out.structuredContent).toMatchObject({ queued: true, target: { place: 'the far benches' }, page_connected: true });
		expect(insertedPayload()).toEqual({ speed: null, place: 'the far benches' });

		sqlCalls.length = 0;
		const xz = await tool('walk_to').handler({ session_id: SESSION_ID, x: 3, z: -4, speed: 0.5 }, auth);
		expect(xz.structuredContent.target).toEqual({ x: 3, z: -4 });
		expect(insertedPayload()).toEqual({ speed: 0.5, x: 3, z: -4 });
	});

	it('walk_to refuses a session the caller does not own and a move with no target', async () => {
		stub();
		await expect(tool('walk_to').handler({ session_id: SESSION_ID, x: 1, z: 1 }, { userId: OTHER_ID })).rejects.toThrow(/belongs to you/);
		await expect(tool('walk_to').handler({ session_id: SESSION_ID }, auth)).rejects.toThrow(/place name/);
		expect(sqlCalls.some((c) => /insert into walk_control_commands/.test(c.text))).toBe(false);
	});

	it('walk_state reports position and the last walk', async () => {
		stub({ row: sessionRow({ nav_state: { status: 'unreachable', place: 'the north lawn', reason: 'blocked', seq: 2 } }) });
		const out = await tool('walk_state').handler({ session_id: SESSION_ID }, auth);
		expect(out.structuredContent.position).toEqual({ x: 1.5, z: -2 });
		expect(out.structuredContent.navigation.status).toBe('unreachable');
		expect(out.content[0].text).toMatch(/Could not walk to the north lawn/);
	});
});
