/**
 * Managing a Forge model on the real schema (forge-hardening order 144).
 *
 * The real /api/forge-creation, /api/forge/mine and /api/forge-share handlers
 * and the real forge-store SQL run against PGlite carrying every production
 * migration, so the ownership predicates are proven as Postgres evaluates them,
 * not as a fake interpreter reads them. Only three boundaries are replaced:
 * object storage (an in-memory bucket), the session lookup (a test header names
 * the signed-in account), and the CDN purge call (recorded).
 *
 *   1. Account B cannot read A's private model, rename, change the visibility
 *      of, retag or delete any of A's models, with B's session, B's browser id,
 *      or the manage token of B's own model, and every refusal answers exactly
 *      like an id that does not exist.
 *   2. The owner renames a model through each credential; the name heads the
 *      library, the model read and the share page, and clearing it restores the
 *      prompt-derived name.
 *   3. Deleting removes the row, every stored file (mesh, preview, delivery
 *      variants, poster, thumbnails, resized derivatives, source upload), every
 *      listing (library, browser gallery, public showcase, archive, search),
 *      purges the CDN, and the share link then answers the designed removed
 *      page. Another account's files are never touched.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const SECRET = 'test-jwt-secret-for-manage-tokens-db-0123456789';
Object.assign(process.env, {
	DATABASE_URL: process.env.DATABASE_URL || 'postgres://pglite.test/db',
	S3_ENDPOINT: 'https://s3.example.com',
	S3_BUCKET: 'test-bucket',
	S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
	S3_ACCESS_KEY_ID: 'test-key',
	S3_SECRET_ACCESS_KEY: 'test-secret',
	JWT_SECRET: SECRET,
	APP_ORIGIN: 'https://three.ws',
});

const holder = vi.hoisted(() => ({ db: null, bucket: new Map(), purged: [], screen: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args), databaseConfigured: () => true };
});

// Object storage: an in-memory bucket keyed by object key.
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

// The session: x-test-user names the signed-in account.
vi.mock('../api/_lib/auth.js', async (importActual) => {
	const actual = await importActual();
	const fromHeader = async (req) => {
		const id = req.headers['x-test-user'];
		return id ? { id, scope: 'avatars:read' } : null;
	};
	return { ...actual, getSessionUser: fromHeader, getRequestUser: fromHeader };
});

vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, limits: { ...actual.limits, mcp3dStatus: async () => ({ success: true }) } };
});

vi.mock('../api/_lib/cdn-invalidate.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		invalidateCdnPaths: async (paths) => {
			holder.purged.push(...paths);
			return { status: 'ok', failed: [] };
		},
	};
});

// The text classifier is a network call; the slur pre-filter stays real.
vi.mock('../api/_lib/content-safety.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, screenText: async (text) => (holder.screen ? holder.screen(text) : { checked: true, flagged: false, categories: [] }) };
});

vi.mock('../api/_lib/indexnow-queue.js', () => ({ announceIndexNow: vi.fn() }));

let store;
let mintManageToken;
let creationHandler;
let mineHandler;
let shareHandler;

const A = { client: 'browser-of-account-a' };
const B = { client: 'browser-of-account-b' };
const MISSING_ID = '7c0d5e1a-9b2f-4c3d-8e4f-5a6b7c8d9e0f';

async function makeUser(email) {
	const [u] = await holder.db.sql`insert into users (email, display_name) values (${email}, ${email.split('@')[0]}) returning id`;
	return u.id;
}

// A finished model with every stored artifact a real one carries.
async function makeModel(who, { prompt, visibility = 'public' }) {
	const id = randomUUID();
	const ck = store.hashClient(who.client);
	const dir = `forge/${ck.slice(0, 12)}`;
	const keys = {
		glb: `${dir}/${id}.glb`,
		preview: `${dir}/${id}.png`,
		web: `${dir}/${id}.web.glb`,
		lod: `${dir}/${id}.lod.glb`,
		poster: `${dir}/${id}-poster.webp`,
		upload: `forge/uploads/${ck.slice(0, 12)}/${id.slice(0, 8)}.png`,
		thumbWebp: `forge/thumb/${id}.webp`,
		thumbPng: `forge/thumb/${id}.png`,
		resized: `variants/512/${dir}/${id}.png.etag1.webp`,
	};
	const url = (k) => `https://three.ws/cdn/${k}`;
	await holder.db.sql`
		insert into forge_creations (id, client_key, user_id, prompt, status, visibility,
			glb_key, glb_url, preview_key, preview_image_url, web_glb_key, web_glb_url,
			lod_glb_key, lod_glb_url, source_image_keys, safety_status, outcome)
		values (${id}, ${ck}, ${who.user}, ${prompt}, 'done', ${visibility},
			${keys.glb}, ${url(keys.glb)}, ${keys.preview}, ${url(keys.preview)}, ${keys.web}, ${url(keys.web)},
			${keys.lod}, ${url(keys.lod)}, ${[keys.upload]}, 'clear', 'generated')
	`;
	for (const k of Object.values(keys)) holder.bucket.set(k, 1);
	return { id, keys };
}

async function rowOf(id) {
	const [r] = await holder.db.sql`select id, title, visibility from forge_creations where id = ${id}`;
	return r || null;
}

function call(handler, { method = 'GET', url, headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const sent = {};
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
			writeHead(code, h) {
				this.statusCode = code;
				Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v));
				return this;
			},
			write() {
				return true;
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
				resolve({ status: this.statusCode, json, text, headers: sent });
			},
		};
		Promise.resolve(
			handler(
				{
					method,
					url,
					// A signed-in browser always sends its session cookie, which is
					// what tells the public read to look the session up at all.
					headers: { host: 'three.ws', 'content-type': 'application/json', ...(headers['x-test-user'] ? { cookie: '__Host-sid=test' } : {}), ...headers },
					rawBody: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
					socket: { remoteAddress: '127.0.0.1' },
				},
				res,
			),
		).catch(reject);
	});
}

const creation = (id, opts = {}) => call(creationHandler, { url: `/api/forge-creation?id=${id}`, ...opts });
const asA = () => ({ 'x-test-user': A.user, 'x-forge-client': A.client });
const asB = () => ({ 'x-test-user': B.user, 'x-forge-client': B.client });

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	store = await import('../api/_lib/forge-store.js');
	({ mintManageToken } = await import('../api/_lib/forge-manage-token.js'));
	creationHandler = (await import('../api/forge-creation.js')).default;
	mineHandler = (await import('../api/forge/mine.js')).default;
	shareHandler = (await import('../api/forge-share.js')).default;
	A.user = await makeUser('owner-a-144@example.test');
	B.user = await makeUser('stranger-b-144@example.test');
}, 180_000);

beforeEach(() => {
	holder.purged = [];
	holder.screen = null;
});

describe('another account cannot read, rename, change or delete a model, and learns nothing', () => {
	let priv;
	let pub;
	let bOwn;
	beforeAll(async () => {
		priv = await makeModel(A, { prompt: 'a private prototype nobody may see', visibility: 'private' });
		pub = await makeModel(A, { prompt: 'a public bronze dragon', visibility: 'public' });
		bOwn = await makeModel(B, { prompt: 'a bee', visibility: 'public' });
	});

	// Every credential B can bring: B's session and browser, B's browser alone,
	// the manage token of B's own model, and the shared anon bucket.
	const strangers = () => [
		asB(),
		{ 'x-forge-client': B.client },
		{ 'x-forge-manage-token': mintManageToken(bOwn.id) },
		{ 'x-test-user': B.user, 'x-forge-manage-token': mintManageToken(bOwn.id) },
		{ 'x-forge-client': 'anon' },
	];

	it("hides A's private model from every stranger exactly like a missing id", async () => {
		for (const headers of [{}, ...strangers()]) {
			const stranger = await creation(priv.id, { headers });
			const missing = await creation(MISSING_ID, { headers });
			expect(stranger.status).toBe(404);
			expect(stranger.json).toEqual(missing.json);
			expect(stranger.text).not.toContain('private prototype');
		}
	});

	it("never marks a stranger the owner of A's public model", async () => {
		for (const headers of strangers()) {
			const res = await creation(pub.id, { headers });
			expect(res.status).toBe(200);
			expect(res.json.creation.is_owner).toBe(false);
		}
	});

	it("refuses every rename, visibility and tag change on A's models with the answer a missing id gets", async () => {
		const bodies = [{ title: 'Stolen' }, { title: '' }, { visibility: 'public' }, { visibility: 'unlisted' }, { visibility: 'private' }, { tags: ['stolen'] }];
		for (const headers of strangers()) {
			for (const body of bodies) {
				for (const target of [priv, pub]) {
					const stranger = await creation(target.id, { method: 'PATCH', headers, body });
					const missing = await creation(MISSING_ID, { method: 'PATCH', headers, body });
					// Publishing without an account is refused before any lookup
					// (401 sign_in_required); everything else is the plain 404.
					// Either way a stranger's answer is a missing id's answer.
					expect(stranger.status, JSON.stringify({ headers, body })).toBe(missing.status);
					expect([401, 404]).toContain(stranger.status);
					expect(stranger.json).toEqual(missing.json);
				}
			}
		}
		expect(await rowOf(priv.id)).toMatchObject({ title: null, visibility: 'private' });
		expect(await rowOf(pub.id)).toMatchObject({ title: null, visibility: 'public' });
	});

	it('never runs the text check on a stranger\'s rename, so a refusal costs and reveals nothing', async () => {
		const screened = [];
		holder.screen = (text) => {
			screened.push(text);
			return { checked: true, flagged: false, categories: [] };
		};
		await creation(pub.id, { method: 'PATCH', headers: asB(), body: { title: 'Probe' } });
		expect(screened).toEqual([]);
	});

	it("refuses every delete of A's models with the answer a missing id gets, and touches no file", async () => {
		const before = new Set(holder.bucket.keys());
		for (const headers of strangers()) {
			for (const target of [priv, pub]) {
				const stranger = await creation(target.id, { method: 'DELETE', headers });
				const missing = await creation(MISSING_ID, { method: 'DELETE', headers });
				expect(stranger.status).toBe(404);
				expect(stranger.json).toEqual(missing.json);
			}
		}
		expect(await rowOf(priv.id)).not.toBe(null);
		expect(await rowOf(pub.id)).not.toBe(null);
		expect(new Set(holder.bucket.keys())).toEqual(before);
		expect(holder.purged).toEqual([]);
	});

	it("lists none of A's models in B's library", async () => {
		const res = await call(mineHandler, { url: '/api/forge/mine?include=unfinished', headers: asB() });
		expect(res.status).toBe(200);
		const ids = res.json.models.map((m) => m.id);
		expect(ids).toContain(bOwn.id);
		expect(ids).not.toContain(priv.id);
		expect(ids).not.toContain(pub.id);
	});

	it('lets A through each credential, so the refusals above are about identity', async () => {
		expect((await creation(priv.id, { headers: asA() })).json.creation.is_owner).toBe(true);
		expect((await creation(priv.id, { headers: { 'x-test-user': A.user } })).json.creation.is_owner).toBe(true);
		expect((await creation(priv.id, { headers: { 'x-forge-client': A.client } })).json.creation.is_owner).toBe(true);
		expect((await creation(priv.id, { headers: { 'x-forge-manage-token': mintManageToken(priv.id) } })).json.creation.is_owner).toBe(true);
	});
});

describe('renaming a model', () => {
	let model;
	beforeAll(async () => {
		model = await makeModel(A, { prompt: 'a cracked clay pot with a blue glaze', visibility: 'unlisted' });
	});

	it('saves a normalized name for the signed-in owner and shows it in the library and on the model read', async () => {
		const res = await creation(model.id, { method: 'PATCH', headers: { 'x-test-user': A.user }, body: { title: '  Grandma\'s\n  pot  ' } });
		expect(res.status).toBe(200);
		expect(res.json).toEqual({ title: "Grandma's pot" });
		expect((await rowOf(model.id)).title).toBe("Grandma's pot");

		const mine = await call(mineHandler, { url: '/api/forge/mine', headers: asA() });
		const listed = mine.json.models.find((m) => m.id === model.id);
		expect(listed).toMatchObject({ title: "Grandma's pot", renamed: true, prompt: 'a cracked clay pot with a blue glaze' });

		const read = await creation(model.id);
		expect(read.json.creation.title).toBe("Grandma's pot");
		expect(read.json.creation.prompt).toBe('a cracked clay pot with a blue glaze');
	});

	it('names the share page after the rename and still quotes the prompt', async () => {
		const res = await call(shareHandler, { url: `/api/forge-share?id=${model.id}` });
		expect(res.status).toBe(200);
		expect(res.text).toContain('<h1>Grandma&#39;s pot</h1>');
		expect(res.text).toContain('a cracked clay pot with a blue glaze');
	});

	it('renames through the manage token and through the forging browser alone', async () => {
		const byToken = await creation(model.id, { method: 'PATCH', headers: { 'x-forge-manage-token': mintManageToken(model.id) }, body: { title: 'Pot one' } });
		expect(byToken.json).toEqual({ title: 'Pot one' });
		const byBrowser = await creation(model.id, { method: 'PATCH', headers: { 'x-forge-client': A.client }, body: { title: 'Pot two' } });
		expect(byBrowser.json).toEqual({ title: 'Pot two' });
	});

	it('goes back to the prompt-derived name when the name is cleared', async () => {
		const res = await creation(model.id, { method: 'PATCH', headers: asA(), body: { title: '   ' } });
		expect(res.status).toBe(200);
		expect(res.json).toEqual({ title: null });
		const mine = await call(mineHandler, { url: '/api/forge/mine', headers: asA() });
		expect(mine.json.models.find((m) => m.id === model.id)).toMatchObject({ title: 'A cracked clay pot with a blue glaze', renamed: false });
	});

	it('refuses an oversized or non-text name before reading the row', async () => {
		for (const title of ['x'.repeat(121), 42, ['a']]) {
			const res = await creation(model.id, { method: 'PATCH', headers: asA(), body: { title } });
			expect(res.status).toBe(400);
			expect(res.json.error).toBe('invalid_title');
		}
		expect((await rowOf(model.id)).title).toBe(null);
	});

	it('refuses a name the text check flags, and keeps the old one', async () => {
		await creation(model.id, { method: 'PATCH', headers: asA(), body: { title: 'Kept name' } });
		holder.screen = () => ({ checked: true, flagged: true, categories: ['harassment'] });
		const res = await creation(model.id, { method: 'PATCH', headers: asA(), body: { title: 'Something hateful' } });
		expect(res.status).toBe(422);
		expect(res.json.error).toBe('rejected');
		expect((await rowOf(model.id)).title).toBe('Kept name');
	});

	it('still renames when the text classifier cannot answer', async () => {
		holder.screen = () => {
			throw new Error('classifier timeout');
		};
		const res = await creation(model.id, { method: 'PATCH', headers: asA(), body: { title: 'Saved anyway' } });
		expect(res.status).toBe(200);
		expect((await rowOf(model.id)).title).toBe('Saved anyway');
	});

	it('is held to 120 characters by the database itself', async () => {
		await expect(holder.db.sql`update forge_creations set title = ${'y'.repeat(121)} where id = ${model.id}`).rejects.toThrow(/forge_creations_title_len/);
		await expect(holder.db.sql`update forge_creations set title = '' where id = ${model.id}`).rejects.toThrow(/forge_creations_title_len/);
	});
});

describe('deleting a model removes every stored artifact and every listing', () => {
	it('takes down the row, the files, the listings and the CDN copies, and the share link says it was removed', async () => {
		const target = await makeModel(A, { prompt: 'a lantern with a paper shade', visibility: 'public' });
		const bystander = await makeModel(B, { prompt: 'a lantern with a glass shade', visibility: 'public' });

		// Listed everywhere before the delete, so the absences below mean something.
		const listedIds = async () => ({
			mine: (await call(mineHandler, { url: '/api/forge/mine', headers: asA() })).json.models.map((m) => m.id),
			gallery: (await store.listCreations({ clientKey: store.hashClient(A.client), limit: 48 })).map((r) => r.id),
			showcase: (await store.listShowcase({ limit: 24 })).map((r) => r.id),
			archive: (await store.listArchive({ limit: 48 })).items.map((r) => r.id),
			search: (await store.searchPublicCreations({ q: 'lantern', limit: 12 })).map((r) => r.id),
		});
		const before = await listedIds();
		for (const where of ['mine', 'gallery', 'showcase', 'archive', 'search']) expect(before[where], where).toContain(target.id);
		expect((await call(shareHandler, { url: `/api/forge-share?id=${target.id}` })).status).toBe(200);

		const res = await creation(target.id, { method: 'DELETE', headers: { 'x-test-user': A.user } });
		expect(res.status).toBe(200);
		expect(res.json).toEqual({ deleted: true });

		// The row.
		expect(await rowOf(target.id)).toBe(null);
		// Every stored file: mesh, preview, delivery variants, poster, the source
		// upload, both thumbnails and the resized derivative.
		for (const [name, key] of Object.entries(target.keys)) expect(holder.bucket.has(key), name).toBe(false);
		// Nothing queued for later: storage answered, so the purge finished now.
		const [{ n }] = await holder.db.sql`select count(*)::int as n from forge_storage_purges where creation_id = ${target.id}`;
		expect(n).toBe(0);
		// The bystander's model and files are untouched.
		expect(await rowOf(bystander.id)).not.toBe(null);
		for (const key of Object.values(bystander.keys)) expect(holder.bucket.has(key)).toBe(true);

		// Every listing.
		const after = await listedIds();
		for (const where of ['mine', 'gallery', 'showcase', 'archive', 'search']) expect(after[where], where).not.toContain(target.id);
		expect(after.search).toContain(bystander.id);

		// The cache: every path of this model, and only this model, is purged.
		expect(holder.purged).toEqual(expect.arrayContaining([`/m/${target.id}`, `/cdn/${target.keys.glb}`, `/cdn/${target.keys.thumbWebp}`]));
		expect(holder.purged.some((p) => p.includes(bystander.id))).toBe(false);

		// The share link and the model read answer the removed state.
		const share = await call(shareHandler, { url: `/api/forge-share?id=${target.id}` });
		expect(share.status).toBe(404);
		expect(share.text).toContain('removed by its creator');
		const read = await creation(target.id);
		expect(read.status).toBe(404);
		expect(read.json).toEqual({ enabled: true, creation: null });

		// A second delete (another tab) is a plain not-found, not an error.
		const again = await creation(target.id, { method: 'DELETE', headers: { 'x-test-user': A.user } });
		expect(again.status).toBe(404);
	});
});
