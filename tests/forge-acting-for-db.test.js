/**
 * Acting for X users on the real schema: the real handlers and the real
 * forge-store SQL run against PGlite carrying every production migration
 * (20261218120000_forge_creations_acting_for.sql included). Replaced boundaries
 * only: object storage (an in-memory bucket), the credential lookup (a test
 * header names a cookie session, `Bearer test-key:<user id>` an API key), the
 * CDN purge and the IndexNow queue. CSRF is the real token table.
 *
 *   1. A creation made under the header records its subject, stays owned by
 *      the service account and is born unlisted; nothing else ever gets one.
 *   2. GET /api/forge/acting-for lists only the caller's own rows for that
 *      exact subject, and only an allowlisted service bearer may call it.
 *   3. DELETE /api/forge-creation under the header removes a row only when
 *      both the owner and the subject match; every other row answers exactly
 *      like an id that does not exist.
 *   4. POST /api/forge/claim-x moves only the rows of the X id the signed-in
 *      account proved through X OAuth, whatever the request says, at most
 *      once, never a human's rows, and refuses an account with no X link.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

Object.assign(process.env, {
	DATABASE_URL: process.env.DATABASE_URL || 'postgres://pglite.test/db',
	S3_ENDPOINT: 'https://s3.example.com',
	S3_BUCKET: 'test-bucket',
	S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
	S3_ACCESS_KEY_ID: 'test-key',
	S3_SECRET_ACCESS_KEY: 'test-secret',
	JWT_SECRET: 'test-jwt-secret-for-acting-for-db-0123456789',
	APP_ORIGIN: 'https://three.ws',
});

const holder = vi.hoisted(() => ({ db: null, bucket: new Map() }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args), databaseConfigured: () => true };
});

vi.mock('../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		objectStorageConfigured: () => true,
		putObject: async ({ key }) => {
			holder.bucket.set(key, 1);
		},
		deleteObject: async (key) => {
			holder.bucket.delete(key);
		},
		listObjectsPage: async ({ prefix }) => ({
			objects: [...holder.bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: 1 })),
			nextToken: null,
		}),
	};
});

// x-test-user names a signed-in browser; `Bearer test-key:<id>` an API key.
vi.mock('../api/_lib/auth.js', async (importActual) => {
	const actual = await importActual();
	const session = async (req) => {
		const id = req.headers['x-test-user'];
		return id ? { id } : null;
	};
	const request = async (req) => {
		const s = await session(req);
		if (s) return s;
		const m = /^Bearer test-key:(.+)$/.exec(req.headers.authorization || '');
		return m ? { id: m[1], source: 'bearer', scope: '' } : null;
	};
	return { ...actual, getSessionUser: session, getRequestUser: request };
});

vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = async () => ({ success: true });
	return { ...actual, limits: { ...actual.limits, mcp3dStatus: ok, authIp: ok } };
});

vi.mock('../api/_lib/cdn-invalidate.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, invalidateCdnPaths: async () => ({ status: 'ok', failed: [] }) };
});

vi.mock('../api/_lib/indexnow-queue.js', () => ({ announceIndexNow: vi.fn() }));

let store;
let issueCsrf;
let listHandler;
let claimHandler;
let creationHandler;

const U = {};

async function makeUser(email) {
	const [u] = await holder.db.sql`insert into users (email, display_name) values (${email}, ${email.split('@')[0]}) returning id`;
	return u.id;
}

// A finished model with a stored mesh, owned by `owner`, made for `subject`.
async function makeModel({ owner, subject = null, prompt = 'a model', createdAt = new Date() }) {
	const id = randomUUID();
	const ck = store.hashClient(`client-${owner}`);
	const glb = `forge/${ck.slice(0, 12)}/${id}.glb`;
	await holder.db.sql`
		insert into forge_creations (id, client_key, user_id, prompt, status, visibility, glb_key, glb_url,
			preview_image_url, backend, tier, outcome, acting_for, created_at)
		values (${id}, ${ck}, ${owner}, ${prompt}, 'done', 'unlisted', ${glb}, ${`https://three.ws/cdn/${glb}`},
			${`https://three.ws/cdn/${glb}.png`}, 'trellis', 'standard', 'generated', ${subject}, ${createdAt.toISOString()})
	`;
	holder.bucket.set(glb, 1);
	return { id, glb };
}

async function rowOf(id) {
	const [r] = await holder.db.sql`select id, user_id, acting_for from forge_creations where id = ${id}`;
	return r || null;
}

function call(handler, { method = 'GET', url, headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const sent = {};
		const listeners = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) {
				sent[k.toLowerCase()] = v;
			},
			getHeader(k) {
				return sent[k.toLowerCase()];
			},
			removeHeader(k) {
				delete sent[k.toLowerCase()];
			},
			once(ev, fn) {
				listeners[ev] = fn;
			},
			end(out) {
				this.headersSent = true;
				const text = out ? String(out) : '';
				let json = null;
				try {
					json = text ? JSON.parse(text) : null;
				} catch {
					json = null;
				}
				listeners.finish?.();
				resolve({ status: this.statusCode, json, headers: sent });
			},
		};
		Promise.resolve(
			handler(
				{
					method,
					url,
					headers: { host: 'three.ws', 'content-type': 'application/json', ...(headers['x-test-user'] ? { cookie: '__Host-sid=test' } : {}), ...headers },
					rawBody: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
					body,
					socket: { remoteAddress: '127.0.0.1' },
				},
				res,
			),
		).catch(reject);
	});
}

const key = (id) => ({ authorization: `Bearer test-key:${id}` });
const list = (id, query, extra = {}) => call(listHandler, { url: `/api/forge/acting-for?${query}`, headers: { ...key(id), ...extra } });
const del = (id, creationId, subject) =>
	call(creationHandler, {
		method: 'DELETE',
		url: `/api/forge-creation?id=${creationId}`,
		headers: { ...key(id), ...(subject === undefined ? {} : { 'x-three-acting-for': subject }) },
	});
async function claim(userId, { url = '/api/forge/claim-x', body = {}, csrf = true } = {}) {
	const headers = { 'x-test-user': userId };
	if (csrf) headers['x-csrf-token'] = (await issueCsrf(userId)).token;
	return call(claimHandler, { method: 'POST', url, headers, body });
}
const pending = (userId) => call(claimHandler, { url: '/api/forge/claim-x', headers: { 'x-test-user': userId } });

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	store = await import('../api/_lib/forge-store.js');
	({ issueCsrf } = await import('../api/_lib/csrf.js'));
	listHandler = (await import('../api/forge/acting-for.js')).default;
	claimHandler = (await import('../api/forge/claim-x.js')).default;
	creationHandler = (await import('../api/forge-creation.js')).default;
	U.s1 = await makeUser('xchat-service-1@example.test');
	U.s2 = await makeUser('xchat-service-2@example.test');
	U.human = await makeUser('a-person-with-an-api-key@example.test');
	U.a = await makeUser('x-user-a@example.test');
	U.b = await makeUser('x-user-b@example.test');
	U.c = await makeUser('no-x-link@example.test');
	U.d = await makeUser('x-posting-link-only@example.test');
	// A and B signed in with X (user_identities); D only connected X for posting.
	await holder.db.sql`insert into user_identities (user_id, provider, subject) values (${U.a}, 'x', '1001'), (${U.b}, 'x', '2002')`;
	await holder.db.sql`
		insert into social_connections (user_id, provider, provider_uid, username, access_token, scopes)
		values (${U.d}, 'x', '4004', 'dee', 'enc', 'tweet.read users.read')
	`;
}, 240_000);

beforeEach(() => {
	process.env.FORGE_SERVICE_ACCOUNT_IDS = `${U.s1},${U.s2}`;
});

describe('a creation made for an X user records the subject', () => {
	it('writes acting_for from the request context, owned by the service account and unlisted', async () => {
		const id = await store.runWithCreationContext({ actingFor: 'x:1001' }, () =>
			store.createCreation({ clientKey: store.hashClient('bot'), userId: U.s1, prompt: 'a red fox', replicateJobId: 'job-af-1' }),
		);
		const [row] = await holder.db.sql`select user_id, acting_for, visibility from forge_creations where id = ${id}`;
		expect(row).toMatchObject({ user_id: U.s1, acting_for: 'x:1001', visibility: 'unlisted' });
		const meta = await store.findByJob({ replicateJobId: 'job-af-1', clientKey: store.hashClient('bot') });
		expect(meta.acting_for).toBe('x:1001');
	});

	it('passes the subject to a failover successor explicitly', async () => {
		const id = await store.createCreation({ clientKey: store.hashClient('bot'), userId: U.s1, prompt: 'a fox again', actingFor: 'x:1001' });
		expect((await rowOf(id)).acting_for).toBe('x:1001');
	});

	it('writes nothing for an ordinary request or an invalid subject', async () => {
		const plain = await store.createCreation({ clientKey: store.hashClient('p'), userId: U.human, prompt: 'plain' });
		const bad = await store.runWithCreationContext({ actingFor: 'x:not-a-number' }, () =>
			store.createCreation({ clientKey: store.hashClient('p'), userId: U.human, prompt: 'bad' }),
		);
		expect((await rowOf(plain)).acting_for).toBeNull();
		expect((await rowOf(bad)).acting_for).toBeNull();
	});
});

describe('GET /api/forge/acting-for', () => {
	let older;
	let newer;
	beforeAll(async () => {
		older = await makeModel({ owner: U.s1, subject: 'x:7001', prompt: 'older', createdAt: new Date(Date.now() - 60_000) });
		newer = await makeModel({ owner: U.s1, subject: 'x:7001', prompt: 'newer' });
		await makeModel({ owner: U.s1, subject: 'x:7002', prompt: 'someone else' });
		await makeModel({ owner: U.s2, subject: 'x:7001', prompt: 'other service' });
		await makeModel({ owner: U.human, subject: 'x:7001', prompt: 'a human row that claims a subject' });
	});

	it("lists the caller's rows for that subject only, newest first, with share links", async () => {
		const r = await list(U.s1, 'subject=x:7001');
		expect(r.status).toBe(200);
		expect(r.json.creations.map((c) => c.id)).toEqual([newer.id, older.id]);
		expect(r.json.creations[0]).toMatchObject({
			prompt: 'newer',
			glb_url: `https://three.ws/cdn/${newer.glb}`,
			share_url: `https://three.ws/m/${newer.id}`,
			backend: 'trellis',
			tier: 'standard',
		});
		expect(typeof r.json.creations[0].created_at).toBe('string');
	});

	it('honours limit and scopes to the calling service', async () => {
		expect((await list(U.s1, 'subject=x:7001&limit=1')).json.creations.map((c) => c.id)).toEqual([newer.id]);
		const other = await list(U.s2, 'subject=x:7001');
		expect(other.json.creations.map((c) => c.prompt)).toEqual(['other service']);
	});

	it('refuses a bearer that is not allowlisted, and a cookie session of the service itself', async () => {
		expect((await list(U.human, 'subject=x:7001')).json.error).toBe('acting_for_not_allowed');
		const viaCookie = await call(listHandler, { url: '/api/forge/acting-for?subject=x:7001', headers: { 'x-test-user': U.s1 } });
		expect(viaCookie.status).toBe(403);
		expect((await call(listHandler, { url: '/api/forge/acting-for?subject=x:7001' })).status).toBe(401);
	});

	it('validates subject and limit', async () => {
		expect((await list(U.s1, 'subject=7001')).json.error).toBe('invalid_acting_for');
		expect((await list(U.s1, '')).status).toBe(400);
		expect((await list(U.s1, 'subject=x:7001&limit=0')).json.error).toBe('invalid_limit');
		expect((await list(U.s1, 'subject=x:7001&limit=51')).json.error).toBe('invalid_limit');
	});
});

describe('DELETE /api/forge-creation for a subject', () => {
	it('deletes a row the service owns for that subject, files included', async () => {
		const m = await makeModel({ owner: U.s1, subject: 'x:8001' });
		const r = await del(U.s1, m.id, 'x:8001');
		expect(r.status).toBe(200);
		expect(r.json).toEqual({ deleted: true });
		expect(await rowOf(m.id)).toBeNull();
		expect(holder.bucket.has(m.glb)).toBe(false);
	});

	it("answers another subject's row exactly like an id that does not exist", async () => {
		const m = await makeModel({ owner: U.s1, subject: 'x:8001' });
		const wrongSubject = await del(U.s1, m.id, 'x:8002');
		const missing = await del(U.s1, randomUUID(), 'x:8001');
		expect(wrongSubject.status).toBe(404);
		expect(wrongSubject.json).toEqual(missing.json);
		expect(await rowOf(m.id)).not.toBeNull();
		expect(holder.bucket.has(m.glb)).toBe(true);
	});

	it("answers another service's row and a human's row the same way", async () => {
		const otherService = await makeModel({ owner: U.s2, subject: 'x:8001' });
		const humanRow = await makeModel({ owner: U.human, subject: 'x:8001' });
		expect((await del(U.s1, otherService.id, 'x:8001')).status).toBe(404);
		expect((await del(U.s1, humanRow.id, 'x:8001')).status).toBe(404);
		expect(await rowOf(otherService.id)).not.toBeNull();
		expect(await rowOf(humanRow.id)).not.toBeNull();
	});

	it('refuses the header from anyone but an allowlisted service, and a malformed value', async () => {
		const m = await makeModel({ owner: U.human, subject: null });
		expect((await del(U.human, m.id, 'x:8001')).json.error).toBe('acting_for_not_allowed');
		expect((await del(U.s1, m.id, 'x:eight')).json.error).toBe('invalid_acting_for');
		expect(await rowOf(m.id)).not.toBeNull();
	});
});

describe('POST /api/forge/claim-x', () => {
	it('reports pending and the X link on GET', async () => {
		await makeModel({ owner: U.s1, subject: 'x:1001' });
		const a = await pending(U.a);
		expect(a.status).toBe(200);
		expect(a.json.x_linked).toBe(true);
		expect(a.json.pending).toBeGreaterThan(0);
		expect((await pending(U.c)).json).toEqual({ pending: 0, x_linked: false });
	});

	it("moves only the rows of the caller's own linked X id, never B's even when asked by body or query", async () => {
		const aRows = [await makeModel({ owner: U.s1, subject: 'x:1001' }), await makeModel({ owner: U.s2, subject: 'x:1001' })];
		const bRow = await makeModel({ owner: U.s1, subject: 'x:2002' });
		const humanRow = await makeModel({ owner: U.human, subject: 'x:1001' });
		const before = (await pending(U.a)).json.pending;

		const r = await claim(U.a, { url: '/api/forge/claim-x?subject=x:2002&x_user_id=2002', body: { subject: 'x:2002', x_user_id: '2002', ids: [bRow.id] } });
		expect(r.status).toBe(200);
		expect(r.json.claimed).toBe(before);
		for (const m of aRows) expect(await rowOf(m.id)).toMatchObject({ user_id: U.a, acting_for: null });
		expect(await rowOf(bRow.id)).toMatchObject({ user_id: U.s1, acting_for: 'x:2002' });
		expect(await rowOf(humanRow.id)).toMatchObject({ user_id: U.human, acting_for: 'x:1001' });
		expect((await list(U.s1, 'subject=x:1001')).json.creations).toEqual([]);

		// B's own claim takes B's row.
		expect((await claim(U.b)).json.claimed).toBe(1);
		expect(await rowOf(bRow.id)).toMatchObject({ user_id: U.b, acting_for: null });
	});

	it('is idempotent, and two concurrent claims move each row once', async () => {
		expect((await claim(U.a)).json.claimed).toBe(0);
		for (let i = 0; i < 4; i++) await makeModel({ owner: U.s1, subject: 'x:1001' });
		const [one, two] = await Promise.all([claim(U.a), claim(U.a)]);
		expect(one.json.claimed + two.json.claimed).toBe(4);
		expect((await claim(U.a)).json.claimed).toBe(0);
	});

	it('claims through a live X posting connection too', async () => {
		const m = await makeModel({ owner: U.s2, subject: 'x:4004' });
		expect((await claim(U.d)).json.claimed).toBe(1);
		expect(await rowOf(m.id)).toMatchObject({ user_id: U.d, acting_for: null });
	});

	it('answers 409 x_not_linked with the one-tap sign-in link when the account has no X link', async () => {
		const r = await claim(U.c);
		expect(r.status).toBe(409);
		expect(r.json).toMatchObject({
			error: 'x_not_linked',
			sign_in_url: '/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat',
			connect_url: '/api/auth/x/connect?return_to=%2Fx%2Fclaim',
		});
	});

	it('takes a cookie session only, with its CSRF token', async () => {
		const m = await makeModel({ owner: U.s1, subject: 'x:2002' });
		const viaKey = await call(claimHandler, { method: 'POST', url: '/api/forge/claim-x', headers: key(U.b), body: {} });
		expect(viaKey.status).toBe(401);
		expect(viaKey.json.sign_in_url).toBe('/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat');
		const noCsrf = await claim(U.b, { csrf: false });
		expect(noCsrf.status).toBe(403);
		expect(await rowOf(m.id)).toMatchObject({ user_id: U.s1, acting_for: 'x:2002' });
	});

	it('moves nothing when no service accounts are configured', async () => {
		const m = await makeModel({ owner: U.s1, subject: 'x:2002' });
		process.env.FORGE_SERVICE_ACCOUNT_IDS = '';
		expect((await claim(U.b)).json.claimed).toBe(0);
		expect(await rowOf(m.id)).toMatchObject({ user_id: U.s1 });
	});
});
