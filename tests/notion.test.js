// Notion connection (api/_lib/notion.js).
//
// The pure half (OAuth state, Retry-After, the database schema, the page a
// model becomes, choosing the parent page) is tested directly. The sync runs
// against the real migration in an in-process Postgres (PGlite); only Notion's
// HTTP endpoints are replaced, at the fetch boundary, with the response shapes
// Notion documents for API version 2026-03-11.

import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const dbState = { pg: null };

vi.mock('../api/_lib/db.js', () => {
	const build = (strings, values) => ({
		text: strings.reduce((acc, part, i) => acc + part + (i < values.length ? `$${i + 1}` : ''), ''),
		values,
	});
	const sql = (strings, ...values) => {
		const q = build(strings, values);
		return { ...q, then: (res, rej) => dbState.pg.query(q.text, q.values).then((r) => r.rows).then(res, rej) };
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});

process.env.NOTION_CLIENT_ID = 'notion-client-id-test';
process.env.NOTION_CLIENT_SECRET = 'secret_notion_client_test_value';
process.env.WALLET_ENCRYPTION_KEY = process.env.WALLET_ENCRYPTION_KEY || 'test-wallet-encryption-key-for-notion-tests';
process.env.S3_PUBLIC_DOMAIN = 'https://pub-notiontest.r2.dev';
process.env.APP_ORIGIN = 'https://three.ws';

const n = await import('../api/_lib/notion.js');
const { decryptSecret } = await import('../api/_lib/secret-box.js');

const USER = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const OTHER_USER = '1a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const ORIGIN = 'https://three.ws';
const DS = 'ds-11111111-2222-4333-8444-555555555555';

const res = (status, body = {}, headers = {}) => ({
	ok: status >= 200 && status < 300,
	status,
	headers: { get: (k) => headers[k.toLowerCase()] ?? headers[k] ?? null },
	json: async () => body,
});

// ── OAuth state ─────────────────────────────────────────────────────────────

describe('OAuth state', () => {
	const nonce = 'abcdefghijklmnopqrstuv';

	it('round-trips the account and nonce', () => {
		const s = n.signInstallState({ userId: USER, nonce });
		expect(n.verifyInstallState(s)).toEqual({ userId: USER, nonce });
	});

	it('rejects a tampered account id', () => {
		const s = n.signInstallState({ userId: USER, nonce });
		expect(n.verifyInstallState(s.replace(USER, OTHER_USER))).toBeNull();
	});

	it('rejects a state signed with another secret', () => {
		const s = n.signInstallState({ userId: USER, nonce }, { env: { NOTION_CLIENT_SECRET: 'other' } });
		expect(n.verifyInstallState(s)).toBeNull();
	});

	it('expires after 15 minutes', () => {
		const now = Date.now();
		const s = n.signInstallState({ userId: USER, nonce }, { now });
		expect(n.verifyInstallState(s, { now: now + 14 * 60_000 })).not.toBeNull();
		expect(n.verifyInstallState(s, { now: now + 16 * 60_000 })).toBeNull();
	});

	it('only matches the nonce cookie of the browser that started', () => {
		const v = n.verifyInstallState(n.signInstallState({ userId: USER, nonce }));
		expect(n.installNonceMatches(v, nonce)).toBe(true);
		expect(n.installNonceMatches(v, 'zzzzzzzzzzzzzzzzzzzzzz')).toBe(false);
		expect(n.installNonceMatches(v, '')).toBe(false);
		expect(n.installNonceMatches(null, nonce)).toBe(false);
	});

	it('builds the authorize URL Notion documents, with the signed state', () => {
		const u = new URL(n.notionAuthorizeUrl({ userId: USER, nonce }));
		expect(u.origin + u.pathname).toBe('https://api.notion.com/v1/oauth/authorize');
		expect(u.searchParams.get('client_id')).toBe('notion-client-id-test');
		expect(u.searchParams.get('response_type')).toBe('code');
		expect(u.searchParams.get('owner')).toBe('user');
		expect(u.searchParams.get('redirect_uri')).toMatch(/\/api\/notion\/oauth$/);
		expect(n.verifyInstallState(u.searchParams.get('state'))).toEqual({ userId: USER, nonce });
	});

	it('scopes the nonce cookie to the Notion routes and clears it', () => {
		expect(n.installCookie('abc')).toMatch(/^tws_notion_install=abc; Path=\/api\/notion; HttpOnly; Secure; SameSite=Lax; Max-Age=900$/);
		expect(n.installCookie('', { clear: true })).toMatch(/Max-Age=0$/);
	});
});

// ── HTTP ────────────────────────────────────────────────────────────────────

describe('notionRequest', () => {
	it('reads Retry-After as seconds or an HTTP date', () => {
		expect(n.parseRetryAfter('3')).toBe(3000);
		expect(n.parseRetryAfter(new Date(Date.now() + 5000).toUTCString(), Date.now())).toBeGreaterThan(3000);
		expect(n.parseRetryAfter(null)).toBeNull();
	});

	it('sends the bearer token and the pinned Notion-Version, and retries a short rate limit', async () => {
		const fetchImpl = vi.fn()
			.mockResolvedValueOnce(res(429, { object: 'error', code: 'rate_limited', message: 'slow down' }, { 'retry-after': '1' }))
			.mockResolvedValueOnce(res(200, { object: 'list', results: [] }));
		const sleep = vi.fn(async () => {});
		const out = await n.notionRequest('tok', 'POST', '/search', { query: '' }, { fetchImpl, sleep });
		expect(out).toEqual({ object: 'list', results: [] });
		expect(sleep).toHaveBeenCalledWith(1000);
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('https://api.notion.com/v1/search');
		expect(init.headers.authorization).toBe('Bearer tok');
		expect(init.headers['notion-version']).toBe('2026-03-11');
	});

	it('gives up on a rate limit that asks for longer than it will wait, keeping the wait', async () => {
		const fetchImpl = vi.fn(async () => res(429, { code: 'rate_limited', message: 'slow down' }, { 'retry-after': '60' }));
		const err = await n.notionRequest('tok', 'GET', '/users/me', undefined, { fetchImpl, sleep: async () => {} }).catch((e) => e);
		expect(err).toBeInstanceOf(n.NotionError);
		expect(err.code).toBe('rate_limited');
		expect(err.retryAfterMs).toBe(60_000);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('does not retry an unauthorized token', async () => {
		const fetchImpl = vi.fn(async () => res(401, { code: 'unauthorized', message: 'API token is invalid.' }));
		const err = await n.notionRequest('bad', 'GET', '/users/me', undefined, { fetchImpl, sleep: async () => {} }).catch((e) => e);
		expect(err.code).toBe('unauthorized');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});
});

describe('exchangeNotionCode', () => {
	it('posts the code with Basic client auth and returns the workspace and tokens', async () => {
		const fetchImpl = vi.fn(async () => res(200, {
			access_token: 'ntn_access', refresh_token: 'ntn_refresh', token_type: 'bearer', bot_id: 'bot-1',
			workspace_id: 'ws-1', workspace_name: 'Studio', workspace_icon: 'https://s3.notion/icon.png',
			owner: { type: 'user', user: { object: 'user', id: 'u-1' } }, duplicated_template_id: null,
		}));
		const out = await n.exchangeNotionCode('code-1', { fetchImpl });
		expect(out).toEqual({
			botId: 'bot-1', workspaceId: 'ws-1', workspaceName: 'Studio', workspaceIcon: 'https://s3.notion/icon.png',
			accessToken: 'ntn_access', refreshToken: 'ntn_refresh', duplicatedTemplateId: null,
		});
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('https://api.notion.com/v1/oauth/token');
		expect(init.headers.authorization).toBe(`Basic ${Buffer.from('notion-client-id-test:secret_notion_client_test_value').toString('base64')}`);
		expect(JSON.parse(init.body)).toMatchObject({ grant_type: 'authorization_code', code: 'code-1' });
	});

	it('keeps an emoji workspace icon out of the stored icon URL', async () => {
		const fetchImpl = async () => res(200, { access_token: 'a', bot_id: 'b', workspace_id: 'w', workspace_icon: '🎨' });
		expect((await n.exchangeNotionCode('c', { fetchImpl })).workspaceIcon).toBeNull();
	});

	it('surfaces Notion\'s invalid_grant', async () => {
		const fetchImpl = async () => res(400, { error: 'invalid_grant', error_description: 'bad code' });
		await expect(n.exchangeNotionCode('c', { fetchImpl })).rejects.toMatchObject({ code: 'invalid_grant' });
	});
});

// ── Database and rows ───────────────────────────────────────────────────────

describe('databaseSchema', () => {
	it('defines exactly one title property and the documented property types', () => {
		const s = n.databaseSchema();
		const titles = Object.values(s).filter((p) => 'title' in p);
		expect(titles).toHaveLength(1);
		expect(Object.keys(s)).toEqual(['Name', 'Viewer', 'GLB', 'Preview', 'Category', 'Tier', 'Visibility', 'Size (KB)', 'Created', 'Model ID']);
		const allowed = new Set(['title', 'url', 'files', 'select', 'number', 'date', 'rich_text']);
		for (const p of Object.values(s)) expect(allowed.has(Object.keys(p)[0])).toBe(true);
	});

	it('names every Forge category as a select option', () => {
		expect(n.databaseSchema().Category.select.options.map((o) => o.name)).toEqual(n.MODEL_CATEGORIES);
	});
});

describe('pickParentPage', () => {
	it('prefers a top-level page, then a nested page, and skips trashed ones', () => {
		expect(n.pickParentPage([
			{ object: 'page', id: 'nested', parent: { type: 'page_id' } },
			{ object: 'page', id: 'trashed', in_trash: true, parent: { type: 'workspace' } },
			{ object: 'page', id: 'top', parent: { type: 'workspace' } },
		])).toBe('top');
		expect(n.pickParentPage([{ object: 'page', id: 'row', parent: { type: 'data_source_id' } }, { object: 'page', id: 'nested', parent: { type: 'page_id' } }])).toBe('nested');
		expect(n.pickParentPage([{ object: 'page', id: 'row', parent: { type: 'data_source_id' } }])).toBe('row');
		expect(n.pickParentPage([])).toBeNull();
		expect(n.pickParentPage(undefined)).toBeNull();
	});
});

describe('pageForCreation', () => {
	const c = {
		id: '20000000-0000-4000-8000-000000000001', prompt: 'a brass telescope', preview_image_url: 'https://three.ws/cdn/p.webp',
		glb_url: 'https://three.ws/cdn/m.glb', size_bytes: 204800, tier: 'pro', model_category: 'item', visibility: 'unlisted',
		created_at: new Date('2026-11-02T10:00:00Z'),
	};

	it('writes every property into the data source with the viewer link', () => {
		const p = n.pageForCreation(c, { dataSourceId: DS, origin: ORIGIN });
		expect(p.parent).toEqual({ type: 'data_source_id', data_source_id: DS });
		expect(p.properties.Name.title[0].text.content).toBe('a brass telescope');
		expect(p.properties.Viewer.url).toBe(`${ORIGIN}/m/${c.id}`);
		expect(p.properties.GLB.url).toBe('https://three.ws/cdn/m.glb');
		expect(p.properties.Preview.files[0].external.url).toBe('https://three.ws/cdn/p.webp');
		expect(p.properties.Category.select).toEqual({ name: 'item' });
		expect(p.properties.Tier.select).toEqual({ name: 'pro' });
		expect(p.properties.Visibility.select).toEqual({ name: 'unlisted' });
		expect(p.properties['Size (KB)'].number).toBe(200);
		expect(p.properties.Created.date.start).toBe('2026-11-02T10:00:00.000Z');
		expect(p.cover.external.url).toBe('https://three.ws/cdn/p.webp');
		expect(p.children.map((b) => b.type)).toEqual(['image', 'paragraph', 'bookmark', 'paragraph']);
	});

	it('degrades cleanly without a preview, category, tier or size, and stays within Notion limits', () => {
		const p = n.pageForCreation({ ...c, preview_image_url: null, model_category: 'mystery', tier: null, size_bytes: null, prompt: 'x'.repeat(5000) }, { dataSourceId: DS, origin: ORIGIN });
		expect(p.cover).toBeUndefined();
		expect(p.properties.Preview.files).toEqual([]);
		expect(p.properties.Category.select).toBeNull();
		expect(p.properties.Tier.select).toBeNull();
		expect(p.properties['Size (KB)'].number).toBeNull();
		expect(p.properties.Name.title[0].text.content).toHaveLength(2000);
		expect(p.children.length).toBeLessThanOrEqual(100);
		expect(p.children.map((b) => b.type)).toEqual(['paragraph', 'bookmark', 'paragraph']);
	});

	it('never sends a non-https file URL (Notion rejects them)', () => {
		const p = n.pageForCreation({ ...c, glb_url: 'http://insecure/m.glb', preview_image_url: 'javascript:alert(1)' }, { dataSourceId: DS, origin: ORIGIN });
		expect(p.properties.GLB.url).toBeNull();
		expect(p.properties.Preview.files).toEqual([]);
	});

	it('serves raw storage URLs through the three.ws CDN, like every other API response', () => {
		const p = n.pageForCreation({ ...c, glb_url: 'https://pub-notiontest.r2.dev/forge/m.glb' }, { dataSourceId: DS, origin: ORIGIN });
		expect(p.properties.GLB.url).toBe('https://three.ws/cdn/forge/m.glb');
	});

	it('removes commas from the tier, which Notion select options do not allow', () => {
		expect(n.pageForCreation({ ...c, tier: 'pro,hd' }, { dataSourceId: DS, origin: ORIGIN }).properties.Tier.select).toEqual({ name: 'pro hd' });
	});
});

// ── Sync against the real migration ─────────────────────────────────────────

/** A Notion workspace in memory, answering with the shapes Notion documents. */
function fakeNotion() {
	const state = {
		tokens: new Set(['tok-1']),
		refreshTokens: new Map([['ref-1', { access: 'tok-2', refresh: 'ref-2' }]]),
		sharedPages: [{ object: 'page', id: 'page-root', parent: { type: 'workspace', workspace: true } }],
		databases: new Map(),
		pages: [],
		rejectImages: false,
		rejectAll: false,
		rateLimitPages: 0,
		revoked: [],
		calls: [],
	};
	const fetchImpl = async (url, init) => {
		const path = url.replace('https://api.notion.com/v1', '');
		const body = init.body ? JSON.parse(init.body) : undefined;
		state.calls.push(`${init.method} ${path}`);
		if (path === '/oauth/token') {
			const next = state.refreshTokens.get(body.refresh_token);
			if (!next) return res(400, { error: 'invalid_grant', error_description: 'Invalid refresh token.' });
			state.refreshTokens.delete(body.refresh_token);
			state.tokens.add(next.access);
			return res(200, { access_token: next.access, refresh_token: next.refresh, bot_id: 'bot-1', workspace_id: 'ws-1' });
		}
		if (path === '/oauth/revoke') {
			state.revoked.push(body.token);
			state.tokens.delete(body.token);
			return res(200, {});
		}
		const token = init.headers.authorization.replace('Bearer ', '');
		if (!state.tokens.has(token)) return res(401, { object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' });
		if (init.method === 'POST' && path === '/search') return res(200, { object: 'list', results: state.sharedPages, has_more: false });
		if (init.method === 'POST' && path === '/databases') {
			if (!state.sharedPages.some((p) => p.id === body.parent.page_id)) return res(404, { object: 'error', code: 'object_not_found', message: 'Could not find page.' });
			const id = `db-${state.databases.size + 1}`;
			const ds = `ds-${state.databases.size + 1}`;
			state.databases.set(id, { id, ds, body, in_trash: false });
			return res(200, { object: 'database', id, url: `https://www.notion.so/${id}`, data_sources: [{ id: ds, name: body.title[0].text.content }] });
		}
		if (init.method === 'GET' && path.startsWith('/databases/')) {
			const db = state.databases.get(path.split('/')[2]);
			if (!db) return res(404, { object: 'error', code: 'object_not_found', message: 'Could not find database.' });
			return res(200, { object: 'database', id: db.id, in_trash: db.in_trash, data_sources: [{ id: db.ds }] });
		}
		if (init.method === 'POST' && path === '/pages') {
			if (state.rateLimitPages > 0) {
				state.rateLimitPages--;
				return res(429, { object: 'error', code: 'rate_limited', message: 'Rate limited.' }, { 'retry-after': '45' });
			}
			const db = [...state.databases.values()].find((d) => d.ds === body.parent.data_source_id);
			if (!db || db.in_trash) return res(404, { object: 'error', code: 'object_not_found', message: 'Could not find data source.' });
			if (state.rejectAll || (state.rejectImages && body.cover)) return res(400, { object: 'error', code: 'validation_error', message: 'body failed validation.' });
			const id = `pg-${state.pages.length + 1}`;
			state.pages.push({ id, body });
			return res(200, { object: 'page', id, url: `https://www.notion.so/${id}` });
		}
		return res(404, { object: 'error', code: 'object_not_found', message: `no route ${init.method} ${path}` });
	};
	return { state, fetchImpl };
}

const at = (i) => new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
const cid = (i) => `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

async function addCreation(i, { user = USER, visibility = null, status = 'done', glb = 'https://three.ws/cdn/m.glb', internal = false, supersededBy = null } = {}) {
	await dbState.pg.query(
		`insert into forge_creations (id, user_id, prompt, preview_image_url, glb_url, size_bytes, tier, model_category, visibility, status, superseded_by, internal, created_at)
		 values ($1, $2, $3, 'https://three.ws/cdn/p.webp', $4, 4096, 'free', 'item', $5, $6, $7, $8, $9)`,
		[cid(i), user, `model ${i}`, glb, visibility, status, supersededBy, internal, at(i)],
	);
}

async function connect(extra = {}) {
	return n.saveNotionConnection({
		userId: USER, botId: 'bot-1', workspaceId: 'ws-1', workspaceName: 'Studio', workspaceIcon: null,
		accessToken: 'tok-1', refreshToken: 'ref-1', duplicatedTemplateId: null, ...extra,
	});
}

const row = async () => (await dbState.pg.query(`select * from notion_connections where bot_id = 'bot-1'`)).rows[0];
const ledger = async () => (await dbState.pg.query(`select * from notion_synced_creations where bot_id = 'bot-1' order by synced_at, creation_id`)).rows;

describe('sync against the real migration', () => {
	let notion;
	let opts;

	beforeAll(async () => {
		dbState.pg = new PGlite();
		await dbState.pg.exec(`
			create table users (id uuid primary key, deleted_at timestamptz);
			create table forge_creations (id uuid primary key, user_id uuid, prompt text, preview_image_url text, glb_url text,
				size_bytes bigint, tier text, model_category text, visibility text, status text, superseded_by uuid,
				internal boolean, created_at timestamptz);
		`);
		await dbState.pg.exec(readFileSync(new URL('../api/_lib/migrations/20261128170000_notion_connections.sql', import.meta.url), 'utf8'));
		await dbState.pg.query(`insert into users (id) values ($1), ($2)`, [USER, OTHER_USER]);
	});

	beforeEach(async () => {
		await dbState.pg.exec(`delete from notion_synced_creations; delete from notion_connections; delete from forge_creations; update users set deleted_at = null;`);
		notion = fakeNotion();
		opts = { fetchImpl: notion.fetchImpl, sleep: async () => {}, origin: ORIGIN, deadline: Date.now() + 60_000 };
	});

	it('the migration is idempotent', async () => {
		await dbState.pg.exec(readFileSync(new URL('../api/_lib/migrations/20261128170000_notion_connections.sql', import.meta.url), 'utf8'));
	});

	it('stores the tokens sealed, never in the clear', async () => {
		await connect();
		const r = await row();
		expect(r.access_token).not.toContain('tok-1');
		expect(await decryptSecret(r.access_token)).toBe('tok-1');
		expect(await decryptSecret(r.refresh_token)).toBe('ref-1');
		expect(r.status).toBe('needs_page');
	});

	it('creates the database on the shared page, then writes each eligible model once', async () => {
		await addCreation(1);
		await addCreation(2, { visibility: 'unlisted' });
		await addCreation(3, { visibility: 'private' });
		await addCreation(4, { status: 'failed' });
		await addCreation(5, { glb: null });
		await addCreation(6, { internal: true });
		await addCreation(7, { supersededBy: cid(1) });
		await addCreation(8, { user: OTHER_USER });
		await connect();

		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run).toMatchObject({ status: 'ready', synced: 2, more: false });

		const db = notion.state.databases.get('db-1');
		expect(db.body.parent).toEqual({ type: 'page_id', page_id: 'page-root' });
		expect(db.body.title[0].text.content).toBe('three.ws models');
		expect(db.body.initial_data_source.properties).toEqual(n.databaseSchema());
		expect(notion.state.pages.map((p) => p.body.properties['Model ID'].rich_text[0].text.content)).toEqual([cid(1), cid(2)]);

		const r = await row();
		expect(r).toMatchObject({ status: 'ready', database_id: 'db-1', data_source_id: 'ds-1', database_url: 'https://www.notion.so/db-1', synced_count: 2, last_error: null });
		expect((await ledger()).map((l) => l.page_id)).toEqual(['pg-1', 'pg-2']);

		const again = await n.syncNotionConnection('bot-1', opts);
		expect(again).toMatchObject({ synced: 0, more: false });
		expect(notion.state.pages).toHaveLength(2);
		expect(notion.state.databases.size).toBe(1);
	});

	it('picks up a model that finishes after connecting', async () => {
		await addCreation(1);
		await connect();
		await n.syncNotionConnection('bot-1', opts);
		await addCreation(2);
		expect(await n.dueNotionConnections()).toEqual(['bot-1']);
		expect(await n.syncNotionConnection('bot-1', opts)).toMatchObject({ synced: 1 });
		expect(await n.dueNotionConnections()).toEqual([]);
	});

	it('stops syncing the moment the account is deleted, before the purge', async () => {
		await addCreation(1);
		await connect();
		await dbState.pg.query(`update users set deleted_at = now() where id = $1`, [USER]);
		expect(await n.dueNotionConnections()).toEqual([]);
		expect(await n.syncNotionConnection('bot-1', opts)).toMatchObject({ synced: 0, more: false });
		expect(notion.state.pages).toHaveLength(0);
		expect(notion.state.databases.size).toBe(0);
	});

	it('sends private models only once the owner turns them on', async () => {
		await addCreation(1, { visibility: 'private' });
		await connect();
		await n.syncNotionConnection('bot-1', opts);
		expect(notion.state.pages).toHaveLength(0);
		await n.setNotionIncludePrivate(USER, 'bot-1', true);
		await n.syncNotionConnection('bot-1', opts);
		expect(notion.state.pages).toHaveLength(1);
	});

	it('brings over only the 50 most recent models when connecting', async () => {
		for (let i = 1; i <= 55; i++) await addCreation(i);
		await connect();
		const first = await n.syncNotionConnection('bot-1', opts);
		expect(first).toMatchObject({ synced: n.PAGES_PER_RUN, more: true });
		await n.syncNotionConnection('bot-1', opts);
		const last = await n.syncNotionConnection('bot-1', opts);
		expect(last.more).toBe(false);
		const sent = notion.state.pages.map((p) => p.body.properties['Model ID'].rich_text[0].text.content);
		expect(sent).toHaveLength(50);
		expect(sent[0]).toBe(cid(6));
		expect(sent.at(-1)).toBe(cid(55));
	});

	it('waits with needs_page when nothing is shared, then builds once a page is', async () => {
		notion.state.sharedPages = [];
		await addCreation(1);
		await connect();
		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run.status).toBe('needs_page');
		const r = await row();
		expect(r.last_error).toMatch(/No Notion page is shared/);
		expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
		expect(await n.dueNotionConnections()).toEqual([]);

		notion.state.sharedPages = [{ object: 'page', id: 'page-root', parent: { type: 'workspace', workspace: true } }];
		await dbState.pg.query(`update notion_connections set next_attempt_at = null`);
		expect(await n.syncNotionConnection('bot-1', opts)).toMatchObject({ status: 'ready', synced: 1 });
	});

	it('uses the template page Notion duplicated during consent', async () => {
		notion.state.sharedPages.push({ object: 'page', id: 'tmpl-1', parent: { type: 'workspace', workspace: true } });
		await addCreation(1);
		await connect({ duplicatedTemplateId: 'tmpl-1' });
		await n.syncNotionConnection('bot-1', opts);
		expect(notion.state.databases.get('db-1').body.parent.page_id).toBe('tmpl-1');
		expect(notion.state.calls).not.toContain('POST /search');
	});

	it('refreshes an expired token once, stores the rotated pair, and carries on', async () => {
		await addCreation(1);
		await connect();
		notion.state.tokens.delete('tok-1');
		expect(await n.syncNotionConnection('bot-1', opts)).toMatchObject({ status: 'ready', synced: 1 });
		const r = await row();
		expect(await decryptSecret(r.access_token)).toBe('tok-2');
		expect(await decryptSecret(r.refresh_token)).toBe('ref-2');
	});

	it('revokes the connection and erases its tokens when Notion refuses the refresh', async () => {
		await addCreation(1);
		await connect();
		notion.state.tokens.delete('tok-1');
		notion.state.refreshTokens.clear();
		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run.status).toBe('revoked');
		const r = await row();
		expect(r).toMatchObject({ status: 'revoked', access_token: '', refresh_token: null });
		expect(r.revoked_at).not.toBeNull();
		expect(await n.dueNotionConnections()).toEqual([]);
		expect(await n.syncNotionConnection('bot-1', opts)).toMatchObject({ status: 'revoked', skipped: 'revoked' });
	});

	it('re-creates the database when the owner deletes it in Notion', async () => {
		await addCreation(1);
		await connect();
		await n.syncNotionConnection('bot-1', opts);
		notion.state.databases.get('db-1').in_trash = true;
		await addCreation(2);
		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run.more).toBe(true);
		expect((await row()).data_source_id).toBeNull();
		await n.syncNotionConnection('bot-1', opts);
		const r = await row();
		expect(r).toMatchObject({ database_id: 'db-2', data_source_id: 'ds-2', status: 'ready' });
		expect(notion.state.pages.at(-1).body.parent.data_source_id).toBe('ds-2');
	});

	it('backs off for as long as Notion asks when rate limited, keeping what it wrote', async () => {
		await addCreation(1);
		await addCreation(2);
		await connect();
		await n.syncNotionConnection('bot-1', { ...opts, limit: 1 });
		notion.state.rateLimitPages = 5;
		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run.error).toMatch(/Rate limited/);
		const r = await row();
		expect(r.synced_count).toBe(1);
		const wait = new Date(r.next_attempt_at).getTime() - Date.now();
		expect(wait).toBeGreaterThan(40_000);
		expect(wait).toBeLessThan(50_000);
		expect(await n.dueNotionConnections()).toEqual([]);
	});

	it('retries a rejected row without images, and skips one Notion refuses outright so it cannot block the rest', async () => {
		await addCreation(1);
		await addCreation(2);
		await connect();
		notion.state.rejectImages = true;
		expect(await n.syncNotionConnection('bot-1', { ...opts, limit: 1 })).toMatchObject({ synced: 1 });
		expect(notion.state.pages[0].body.cover).toBeUndefined();

		notion.state.rejectAll = true;
		const run = await n.syncNotionConnection('bot-1', opts);
		expect(run).toMatchObject({ synced: 0, more: false });
		expect(run.error).toBeUndefined();
		const skipped = (await ledger()).find((l) => l.creation_id === cid(2));
		expect(skipped.page_id).toMatch(/^skipped:/);
		expect(skipped.page_url).toBeNull();
		expect((await row()).synced_count).toBe(1);
		expect(await n.dueNotionConnections()).toEqual([]);
	});

	it('never writes the same model twice when two runs overlap', async () => {
		for (let i = 1; i <= 3; i++) await addCreation(i);
		await connect();
		const [a, b] = await Promise.all([n.syncNotionConnection('bot-1', opts), n.syncNotionConnection('bot-1', opts)]);
		expect([a.status, b.status]).toContain('busy');
		expect(notion.state.pages).toHaveLength(3);
	});

	it('a reconnect by the same account keeps its backfill floor and database', async () => {
		await addCreation(1);
		await connect();
		await n.syncNotionConnection('bot-1', opts);
		const before = await row();
		notion.state.tokens.add('tok-9');
		await connect({ accessToken: 'tok-9', refreshToken: null });
		const after = await row();
		expect(after).toMatchObject({ status: 'ready', database_id: before.database_id, revoked_at: null });
		expect(after.sync_from?.toString()).toBe(before.sync_from?.toString());
		expect(await decryptSecret(after.access_token)).toBe('tok-9');
	});

	it('disconnect revokes the token at Notion and erases it here, scoped to the owner', async () => {
		await connect();
		expect(await n.disconnectNotion(OTHER_USER, 'bot-1', opts)).toBe(false);
		expect(await n.disconnectNotion(USER, 'bot-1', opts)).toBe(true);
		expect(notion.state.revoked).toEqual(['tok-1']);
		const r = await row();
		expect(r).toMatchObject({ status: 'revoked', access_token: '', refresh_token: null });
		expect(await n.disconnectNotion(USER, 'bot-1', opts)).toBe(false);
		expect((await n.listNotionConnections(USER))[0].status).toBe('revoked');
	});

	it('settings and reads are scoped to the owning account', async () => {
		await connect();
		expect(await n.getNotionConnection(OTHER_USER, 'bot-1')).toBeNull();
		expect(await n.setNotionIncludePrivate(OTHER_USER, 'bot-1', true)).toBeNull();
		expect(await n.listNotionConnections(OTHER_USER)).toEqual([]);
		const mine = await n.getNotionConnection(USER, 'bot-1');
		expect(mine).not.toHaveProperty('access_token');
		expect(mine).not.toHaveProperty('refresh_token');
	});
});
