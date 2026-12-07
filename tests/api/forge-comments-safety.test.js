// Model comments (/api/forge-comments) at the handler, on a real in-process
// Postgres: length limits, the per-account rate limit, the platform content
// check, the report path and author-only deletion.
//
// Sessions, CSRF, the limiter and the text classifier are stubbed at their
// boundaries; every query is the handler's real SQL.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({
	db: null,
	limiterCalls: [],
	commentLimitOk: true,
	screen: { checked: true, flagged: false, categories: [] },
	screened: [],
}));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
// The signed-in user is whoever the x-test-user header names.
vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async (req) => (req.headers['x-test-user'] ? { id: req.headers['x-test-user'] } : null)),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
}));
vi.mock('../../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));
vi.mock('../../api/_lib/feed.js', () => ({ publishUserEvent: vi.fn() }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		publicIp: vi.fn(async () => ({ success: true })),
		authIp: vi.fn(async () => ({ success: true })),
		forgeComment: vi.fn(async (key) => {
			holder.limiterCalls.push(key);
			return holder.commentLimitOk ? { success: true } : { success: false, limit: 10, remaining: 0, reset: Date.now() + 60_000 };
		}),
	},
	clientIp: vi.fn(() => '203.0.113.7'),
}));
vi.mock('../../api/_lib/content-safety.js', () => ({
	screenText: vi.fn(async (text) => {
		holder.screened.push(text);
		return holder.screen;
	}),
}));

const { default: handler } = await import('../../api/forge-comments.js');

const MAKER = randomUUID();
const ALICE = randomUUID();
const users = [MAKER, ALICE, randomUUID(), randomUUID(), randomUUID()];
let creationId;

function mkReq({ method = 'GET', url = '/api/forge-comments', user = null, body = null } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) };
	return stream;
}
function mkRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
		getHeader(k) { return this.headers[String(k).toLowerCase()]; },
		end(chunk) { if (chunk !== undefined) this.body += String(chunk); this.writableEnded = true; },
	};
}
async function call(opts) {
	const res = mkRes();
	await handler(mkReq(opts), res);
	let json = null;
	try { json = JSON.parse(res.body); } catch { /* non-JSON body */ }
	return { status: res.statusCode, json };
}
const post = (user, body) => call({ method: 'POST', user, body: { creation_id: creationId, body } });
const list = (user = null) => call({ url: `/api/forge-comments?creation_id=${creationId}`, user });
const report = (user, commentId, reason) => call({ method: 'POST', user, body: { action: 'report', comment_id: commentId, ...(reason ? { reason } : {}) } });

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	for (const [i, id] of users.entries()) {
		await holder.db.sql`insert into users (id, email, display_name) values (${id}, ${`u${i}-${id}@example.test`}, ${`User ${i}`})`;
	}
}, 120_000);

beforeEach(async () => {
	holder.limiterCalls = [];
	holder.commentLimitOk = true;
	holder.screen = { checked: true, flagged: false, categories: [] };
	holder.screened = [];
	creationId = randomUUID();
	await holder.db.sql`
		insert into forge_creations (id, client_key, user_id, prompt, status, glb_url, visibility)
		values (${creationId}, 'maker', ${MAKER}, 'a brass lantern', 'done', 'https://three.ws/cdn/forge/x.glb', 'public')
	`;
});

describe('posting a comment', () => {
	it('stores the text verbatim (escaping is the renderer\'s job) and lists it', async () => {
		const hostile = '<img src=x onerror=alert(1)> see javascript:alert(2)';
		const r = await post(ALICE, hostile);
		expect(r.status).toBe(200);
		expect(r.json.comment.body).toBe(hostile);
		const l = await list();
		expect(l.json.comments.map((c) => c.body)).toEqual([hostile]);
	});

	it('refuses an empty comment and one over 2000 characters', async () => {
		expect((await post(ALICE, '   ')).status).toBe(400);
		const long = await post(ALICE, 'a'.repeat(2001));
		expect(long.status).toBe(400);
		expect(long.json.error_description).toMatch(/2000/);
		expect((await post(ALICE, 'a'.repeat(2000))).status).toBe(200);
	});

	it('strips invisible direction overrides and control characters before storing', async () => {
		const r = await post(ALICE, 'nice‮model\u0007 ⁦ok⁩');
		expect(r.status).toBe(200);
		expect(r.json.comment.body).toBe('nicemodel ok');
		// Nothing but invisible characters is an empty comment.
		expect((await post(ALICE, '‮​⁦')).status).toBe(400);
	});

	it('refuses link spam: more than three links in one comment', async () => {
		const r = await post(ALICE, 'a https://a.example b https://b.example c www.c.example d http://d.example');
		expect(r.status).toBe(422);
		expect(r.json.error).toBe('too_many_links');
		expect((await post(ALICE, 'ref https://a.example and https://b.example')).status).toBe(200);
	});

	it('rate limits per account, not just per network', async () => {
		holder.commentLimitOk = false;
		const r = await post(ALICE, 'hello');
		expect(r.status).toBe(429);
		expect(holder.limiterCalls).toEqual([ALICE]);
		expect((await list()).json.comments).toEqual([]);
	});

	it('refuses a comment the platform content check flags, and stores nothing', async () => {
		holder.screen = { checked: true, flagged: true, categories: ['harassment'] };
		const r = await post(ALICE, 'some abusive text');
		expect(r.status).toBe(422);
		expect(r.json.error).toBe('rejected');
		expect(holder.screened).toEqual(['some abusive text']);
		expect((await list()).json.comments).toEqual([]);
	});

	it('still posts when the classifier is unavailable (the slur filter stays in front)', async () => {
		holder.screen = { checked: false, flagged: false, categories: [], error: 'text_classifier_unconfigured' };
		expect((await post(ALICE, 'lovely lantern')).status).toBe(200);
	});

	it('requires a signed-in account', async () => {
		expect((await post(null, 'hi')).status).toBe(401);
	});
});

describe('reporting a comment', () => {
	it('hides a comment from everyone else once three different accounts report it', async () => {
		const { json } = await post(ALICE, 'spammy text');
		const id = json.comment.id;
		const [r1, r2, r3] = users.slice(2);
		expect((await report(r1, id, 'spam')).json).toMatchObject({ ok: true, reported: true });
		// The same account reporting again counts once.
		expect((await report(r1, id)).status).toBe(200);
		await report(r2, id);
		expect((await list()).json.comments).toHaveLength(1);
		await report(r3, id);
		const pub = await list();
		expect(pub.json.comments).toEqual([]);
		expect(pub.json.total).toBe(0);
		// The author still sees it, marked, so a hidden comment is never a mystery.
		const mine = await list(ALICE);
		expect(mine.json.comments).toHaveLength(1);
		expect(mine.json.comments[0]).toMatchObject({ is_mine: true, hidden: true });
	});

	it('does not let an author report their own comment, or anyone report a missing one', async () => {
		const { json } = await post(ALICE, 'mine');
		expect((await report(ALICE, json.comment.id)).status).toBe(400);
		expect((await report(users[2], randomUUID())).status).toBe(404);
	});

	it('needs a signed-in account and caps the reason length', async () => {
		const { json } = await post(ALICE, 'x');
		expect((await report(null, json.comment.id)).status).toBe(401);
		expect((await report(users[2], json.comment.id, 'r'.repeat(501))).status).toBe(400);
	});
});

describe('deleting a comment', () => {
	it('lets only the author delete it', async () => {
		const { json } = await post(ALICE, 'delete me');
		const id = json.comment.id;
		const stranger = await call({ method: 'DELETE', user: users[2], body: { comment_id: id } });
		expect(stranger.status).toBe(404);
		expect((await list()).json.comments).toHaveLength(1);
		const own = await call({ method: 'DELETE', user: ALICE, body: { comment_id: id } });
		expect(own.json).toEqual({ ok: true, deleted: true });
		expect((await list()).json.comments).toEqual([]);
	});

	it('takes its reports with it', async () => {
		const { json } = await post(ALICE, 'reported then deleted');
		await report(users[2], json.comment.id);
		await call({ method: 'DELETE', user: ALICE, body: { comment_id: json.comment.id } });
		const left = await holder.db.sql`select count(*)::int as n from forge_comment_reports where comment_id = ${json.comment.id}`;
		expect(left[0].n).toBe(0);
	});
});
