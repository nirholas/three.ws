// Unit tests for the merge/render logic of GET /api/users/me/feed (the
// personal, auth-required feed added by the user-value campaign, work order 02;
// retired, see git history), plus a guard that the retired platform-wide
// scope=all no longer serves anyone's activity,
// across every event kind the endpoint emits: avatar, agent, coin, model,
// world, restyle, follow (see tests/api/users-follow.test.js for the
// follow-graph-specific contract this file deliberately leaves alone).
//
// Mocks: sql (every per-kind query). All offline, no DATABASE_URL or Redis needed.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const authState = { session: null };
vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => authState.session),
}));

// api/_lib/db.js's real `sql` composes nested `sql\`\`` fragments (used here for
// conditional `${before ? sql\`and x < ${before}\` : sql\`\`}` WHERE clauses)
// into the parent query rather than executing them standalone. This mock must
// do the same: a fragment is a building block, not a query, and must NOT
// consume a slot off sqlQueue. Two shapes exist in the handler: the empty
// fragment (`sql\`\``) and the cursor fragment (`sql\`and x.created_at < ${before}\``),
// so both are recognised; anything else is a real query.
const sqlQueue = [];
function isFragment(strings, values) {
	if (!Array.isArray(strings)) return false;
	if (strings.length === 1 && strings[0] === '' && values.length === 0) return true;
	return /^\s*and\s/i.test(strings[0] || '');
}
vi.mock('../../api/_lib/db.js', () => ({
	sql: Object.assign(
		vi.fn((strings, ...values) => {
			if (isFragment(strings, values)) return { __fragment: true };
			// A queued function is called at query time: the only way to stage a
			// rejection (a missing table) without leaving a rejected promise
			// sitting unhandled in the queue.
			return (async () => {
				const next = sqlQueue.length ? sqlQueue.shift() : [];
				return typeof next === 'function' ? next() : next;
			})();
		}),
		{ transaction: vi.fn(async (fns) => { for (const f of fns) await f; }) },
	),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

const rlState = { success: true };
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { authedReadIp: vi.fn(async () => rlState) },
	clientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('../../api/_lib/r2.js', () => ({
	publicUrl: (k) => (k ? `https://r2.example/${k}` : null),
	thumbnailUrl: (k) => (k ? `https://r2.example/thumb/${k}` : null),
}));

const { default: meFeedHandler } = await import('../../api/users/me/feed.js');

function makeReq(query = {}) {
	return { method: 'GET', query, headers: {}, url: `/api/users/me/feed?${new URLSearchParams(query)}` };
}
function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(body) { this._body = body; },
	};
}
async function call(query) {
	const req = makeReq(query);
	const res = makeRes();
	await meFeedHandler(req, res);
	let body = null;
	try { body = JSON.parse(res._body); } catch {}
	return { res, body };
}

beforeEach(() => {
	sqlQueue.length = 0;
	authState.session = null;
	rlState.success = true;
});

const VIEWER = { id: '00000000-0000-0000-0000-000000000001', username: 'viewer' };

// There is no platform-wide feed. `?scope=all` used to serve every account's
// recent creations, Material Studio prompts and follows to anyone, signed in or
// not. It must now behave exactly like the personal feed: 401 without a
// session, and only follow-graph-constrained queries with one.
describe('GET /api/users/me/feed?scope=all (no platform-wide feed)', () => {
	it('rejects an anonymous caller with 401 before any query runs', async () => {
		sqlQueue.push([{ sentinel: true }]);
		const { res, body } = await call({ scope: 'all' });
		expect(res.statusCode).toBe(401);
		expect(body.error).toBe('unauthorized');
		expect(sqlQueue.length).toBe(1);
	});

	it('serves a signed-in caller only activity from accounts they follow', async () => {
		authState.session = VIEWER;
		const { sql } = await import('../../api/_lib/db.js');
		sql.mockClear();
		sqlQueue.push([{ following_count: 2 }]);
		for (let i = 0; i < 7; i++) sqlQueue.push([]);

		const { res, body } = await call({ scope: 'all' });
		expect(res.statusCode).toBe(200);
		expect(body.scope).toBe('following');
		expect(res.getHeader('cache-control')).toBe('private, no-store');

		// Every real query (fragments excluded) is scoped to the viewer's id.
		const queries = sql.mock.calls.filter(([strings, ...values]) => !isFragment(strings, values));
		expect(queries.length).toBe(8);
		for (const [, ...values] of queries) {
			expect(values).toContain(VIEWER.id);
		}
	});
});

// scope=following runs its own follow-joined query per kind (the stores are
// bypassed entirely, since every source has to be constrained by the follow edge),
// so kind coverage is asserted against the raw rows. Queue
// order matches the handler: following_count, then avatars, agents, coins,
// models, worlds, restyles, follows.
describe('GET /api/users/me/feed?scope=following', () => {
	function queueFollowingScope({ avatars = [], agents = [], coins = [], models = [], worlds = [], restyles = [], follows = [], followingCount = 3 } = {}) {
		sqlQueue.push([{ following_count: followingCount }]);
		sqlQueue.push(avatars);
		sqlQueue.push(agents);
		sqlQueue.push(coins);
		sqlQueue.push(models);
		sqlQueue.push(worlds);
		sqlQueue.push(restyles);
		sqlQueue.push(follows);
	}

	it('rejects a malformed cursor with a 400 on the personal feed too', async () => {
		authState.session = VIEWER;
		// A sentinel row proves the guard fired ahead of the following_count
		// query rather than after it: nothing may be consumed off the queue.
		sqlQueue.push([{ following_count: 3 }]);
		const { res, body } = await call({ scope: 'following', before: 'not-a-date' });
		expect(res.statusCode).toBe(400);
		expect(body.error).toBe('validation_error');
		expect(sqlQueue.length).toBe(1);
	});

	it('emits model, world and restyle events from the people the viewer follows', async () => {
		authState.session = VIEWER;
		queueFollowingScope({
			models: [
				{ id: 'm1', prompt: 'a brass lamp', glb_url: 'https://cdn/m1.glb', preview_image_url: 'https://cdn/m1.png', model_category: 'item', parent_creation_id: null, created_at: '2026-07-12T12:00:00Z', username: 'alice', display_name: 'Alice', avatar_url: null },
			],
			worlds: [
				{ id: 'w1', title: 'Neon alley', mood: 'night', created_at: '2026-07-12T11:00:00Z', objects: [{ glbUrl: 'https://cdn/w1.glb' }], username: 'bob', display_name: 'Bob', avatar_url: null },
			],
			restyles: [
				{ id: 'r1', action: 'restyle', label: null, instruction: 'weathered bronze', preset: null, result_url: 'https://cdn/r1.glb', created_at: '2026-07-12T10:00:00Z', username: 'carol', display_name: 'Carol', avatar_url: 'avatars/carol.png' },
				{ id: 'r2', action: 'variants', label: null, instruction: null, preset: 'pastel', result_url: 'https://cdn/r2.glb', created_at: '2026-07-12T09:00:00Z', username: 'carol', display_name: 'Carol', avatar_url: null },
			],
		});

		const { res, body } = await call({ scope: 'following', limit: '10' });
		expect(res.statusCode).toBe(200);
		expect(body.scope).toBe('following');
		expect(body.following_count).toBe(3);
		expect(body.items.map((it) => it.kind)).toEqual(['model', 'world', 'restyle', 'restyle']);

		const [, , restyle, variant] = body.items;
		expect(restyle.id).toBe('r1');
		expect(restyle.title).toBe('weathered bronze');
		expect(restyle.subtitle).toBe('AI restyle');
		expect(restyle.isVariant).toBe(false);
		expect(restyle.href).toBe(`https://three.ws/viewer?src=${encodeURIComponent('https://cdn/r1.glb')}`);
		// A relative avatar key is resolved through the R2 public URL helper.
		expect(restyle.actor.avatar_url).toBe('https://r2.example/avatars/carol.png');

		// preset stands in for the title when there is no free-text instruction.
		expect(variant.title).toBe('pastel');
		expect(variant.subtitle).toBe('colorway variant');
		expect(variant.isVariant).toBe(true);

		// Private feed: never cached at the edge.
		expect(res.getHeader('cache-control')).toBe('private, no-store');
	});

	it('pages with the before cursor and reports the next one from the oldest item', async () => {
		authState.session = VIEWER;
		queueFollowingScope({
			models: [
				{ id: 'm2', prompt: 'older model', glb_url: 'https://cdn/m2.glb', preview_image_url: null, model_category: 'other', parent_creation_id: 'm1', created_at: '2026-07-11T12:00:00Z', username: 'alice', display_name: 'Alice', avatar_url: null },
			],
			restyles: [
				{ id: 'r3', action: 'restyle', label: null, instruction: 'chrome', preset: null, result_url: 'https://cdn/r3.glb', created_at: '2026-07-11T11:00:00Z', username: 'carol', display_name: 'Carol', avatar_url: null },
			],
		});

		const { body } = await call({ scope: 'following', limit: '2', before: '2026-07-12T00:00:00Z' });
		expect(body.items.map((it) => it.id)).toEqual(['m2', 'r3']);
		expect(body.items[0].isRemix).toBe(true);
		expect(body.next).toBe('2026-07-11T11:00:00Z');
	});

	it('degrades to the other kinds when the material_restyles table is missing', async () => {
		authState.session = VIEWER;
		// The restyle query is fail-soft: simulate the pre-migration deployment by
		// letting it reject, and assert the rest of the feed still renders.
		sqlQueue.push([{ following_count: 1 }]);
		sqlQueue.push([]); // avatars
		sqlQueue.push([]); // agents
		sqlQueue.push([]); // coins
		sqlQueue.push([
			{ id: 'm3', prompt: 'still here', glb_url: 'https://cdn/m3.glb', preview_image_url: null, model_category: 'other', parent_creation_id: null, created_at: '2026-07-12T12:00:00Z', username: 'alice', display_name: 'Alice', avatar_url: null },
		]);
		sqlQueue.push([]); // worlds
		sqlQueue.push(() => Promise.reject(new Error('relation "material_restyles" does not exist')));
		sqlQueue.push([]); // follows

		const { res, body } = await call({ scope: 'following' });
		expect(res.statusCode).toBe(200);
		expect(body.items.map((it) => it.kind)).toEqual(['model']);
	});
});
