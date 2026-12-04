// The homepage archive feed: listArchive in api/_lib/forge-store.js and the
// scope=archive branch of /api/forge-gallery, run against real SQL (PGlite).
// Guards what a stranger landing on / can see (public, finished, pictured,
// not held or blocked by the content screen) and that the keyset cursor walks
// the whole archive with no card repeated or skipped, for both sorts.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, objectStorageConfigured: () => true };
});
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, limits: { ...actual.limits, publicIp: async () => ({ success: true }) } };
});

Object.assign(process.env, {
	DATABASE_URL: process.env.DATABASE_URL || 'postgres://pglite.test/db',
	S3_ENDPOINT: 'https://s3.example.com',
	S3_BUCKET: 'test-bucket',
	S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
	S3_ACCESS_KEY_ID: 'test-key',
	S3_SECRET_ACCESS_KEY: 'test-secret',
});

const { listArchive, encodeArchiveCursor, decodeArchiveCursor } = await import('../api/_lib/forge-store.js');
const { default: handler } = await import('../api/forge-gallery.js');

const SCHEMA = `
	create table users (
		id uuid primary key, username text, display_name text, avatar_url text, deleted_at timestamptz
	);
	create table forge_creations (
		id uuid primary key, client_key text, prompt text, preview_image_url text, glb_url text,
		status text, outcome text, visibility text, safety_status text, model_category text,
		vote_count integer not null default 0, user_id uuid, created_at timestamptz not null default now()
	);
	create table forge_creation_descriptions (
		creation_id uuid primary key, status text not null default 'queued', caption text
	);
`;

let clock = Date.parse('2026-12-01T00:00:00Z');
async function seed(over = {}) {
	const id = over.id || crypto.randomUUID();
	clock += 60_000;
	const r = {
		prompt: 'a brass owl', preview: 'https://cdn.example.com/p.jpg', glb: 'https://cdn.example.com/m.glb',
		status: 'done', outcome: 'generated', visibility: 'public', safety: 'clear', category: 'item',
		votes: 0, user: null, at: new Date(clock).toISOString(), ...over,
	};
	await holder.db.sql`
		insert into forge_creations (id, client_key, prompt, preview_image_url, glb_url, status, outcome,
			visibility, safety_status, model_category, vote_count, user_id, created_at)
		values (${id}, 'ck', ${r.prompt}, ${r.preview}, ${r.glb}, ${r.status}, ${r.outcome}, ${r.visibility},
			${r.safety}, ${r.category}, ${r.votes}, ${r.user}, ${r.at})
	`;
	return id;
}

beforeAll(async () => {
	holder.db = createPgliteSql();
});

beforeEach(async () => {
	await holder.db.sql`drop table if exists forge_creation_descriptions`;
	await holder.db.sql`drop table if exists forge_creations`;
	await holder.db.sql`drop table if exists users`;
	for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) await holder.db.sql([stmt]);
});

async function walk(opts) {
	const seen = [];
	let cursor = null;
	for (let i = 0; i < 50; i += 1) {
		const page = await listArchive({ ...opts, cursor });
		seen.push(...page.items.map((x) => x.id));
		if (!page.nextCursor) return seen;
		cursor = page.nextCursor;
	}
	throw new Error('cursor never ended');
}

describe('listArchive', () => {
	it('shows only public, finished, pictured models the content screen did not stop', async () => {
		const ok = await seed();
		const unscreened = await seed({ safety: null });
		await seed({ safety: 'held' });
		await seed({ safety: 'blocked' });
		await seed({ visibility: 'unlisted' });
		await seed({ visibility: 'private' });
		await seed({ outcome: 'rejected' });
		await seed({ status: 'running' });
		await seed({ glb: null });
		await seed({ preview: null });
		const { items, nextCursor } = await listArchive({ limit: 24 });
		expect(items.map((x) => x.id).sort()).toEqual([ok, unscreened].sort());
		expect(nextCursor).toBeNull();
	});

	it('narrows to one category and ignores an unknown one', async () => {
		const avatar = await seed({ category: 'avatar' });
		await seed({ category: 'vehicle' });
		expect((await listArchive({ category: 'avatar' })).items.map((x) => x.id)).toEqual([avatar]);
		expect((await listArchive({ category: 'nonsense' })).items).toHaveLength(2);
	});

	it('walks every fresh card exactly once, newest first, even when timestamps tie', async () => {
		const ids = [];
		for (let i = 0; i < 7; i += 1) ids.push(await seed());
		const tie = new Date(clock + 60_000).toISOString();
		for (let i = 0; i < 4; i += 1) ids.push(await seed({ at: tie }));
		const seen = await walk({ limit: 3 });
		expect(seen).toHaveLength(ids.length);
		expect(new Set(seen).size).toBe(ids.length);
		expect(seen.slice(-7)).toEqual(ids.slice(0, 7).reverse());
	});

	it('walks every top card exactly once, most votes first, with ties broken stably', async () => {
		const votes = [5, 0, 5, 2, 9, 0, 2, 5, 1, 0];
		const byId = {};
		for (const v of votes) byId[await seed({ votes: v })] = v;
		const seen = await walk({ sort: 'top', limit: 4 });
		expect(new Set(seen).size).toBe(votes.length);
		const counts = seen.map((id) => byId[id]);
		expect(counts).toEqual([...counts].sort((a, b) => b - a));
	});

	it('shows the subject a person typed, without the framing the seed pipeline appends', async () => {
		const { composeSeedPrompt } = await import('../api/_lib/seed-prompts.js');
		const avatar = await seed({ prompt: composeSeedPrompt({ prompt: 'a locksmith in a utility vest', category: 'avatar' }) });
		const prop = await seed({ prompt: composeSeedPrompt({ prompt: 'a brass rabbit paperweight', category: 'accessory' }) });
		const typed = await seed({ prompt: 'a knight, full body visible from head to feet' });
		const byId = Object.fromEntries((await listArchive({})).items.map((x) => [x.id, x.prompt]));
		expect(byId[avatar]).toBe('a locksmith in a utility vest');
		expect(byId[prop]).toBe('a brass rabbit paperweight');
		expect(byId[typed]).toBe('a knight, full body visible from head to feet');
	});

	it('attaches the caption and a signed-in creator, and nothing for an anonymous one', async () => {
		const uid = crypto.randomUUID();
		await holder.db.sql`insert into users (id, username, display_name) values (${uid}, 'maker', 'The Maker')`;
		const mine = await seed({ user: uid });
		const anon = await seed();
		await holder.db.sql`insert into forge_creation_descriptions (creation_id, status, caption) values (${mine}, 'done', 'A brass owl on a perch')`;
		const { items } = await listArchive({});
		const a = items.find((x) => x.id === mine);
		const b = items.find((x) => x.id === anon);
		expect(a.caption).toBe('A brass owl on a perch');
		expect(a.creator).toEqual({ username: 'maker', display_name: 'The Maker', avatar_url: null });
		expect(b.creator).toBeNull();
		expect(b.caption).toBeNull();
	});
});

describe('archive cursor', () => {
	const row = { id: '6f1c2a40-1111-4a2b-9c3d-000000000001', created_at: '2026-12-01T10:00:00.000Z', vote_count: 4 };

	it('round-trips for both sorts', () => {
		expect(decodeArchiveCursor('fresh', encodeArchiveCursor('fresh', row))).toEqual({ at: row.created_at, id: row.id });
		expect(decodeArchiveCursor('top', encodeArchiveCursor('top', row))).toEqual({ votes: 4, at: row.created_at, id: row.id });
	});

	it('rejects a cursor minted for the other sort, or tampered with', () => {
		expect(decodeArchiveCursor('top', encodeArchiveCursor('fresh', row))).toBeNull();
		expect(decodeArchiveCursor('fresh', encodeArchiveCursor('top', row))).toBeNull();
		expect(decodeArchiveCursor('fresh', Buffer.from("2026-12-01T00:00:00Z|' or 1=1 --").toString('base64url'))).toBeNull();
		expect(decodeArchiveCursor('fresh', 'not a cursor')).toBeNull();
		expect(decodeArchiveCursor('fresh', 'x'.repeat(500))).toBeNull();
	});
});

function call(query) {
	return new Promise((resolve) => {
		const headers = {};
		const res = {
			statusCode: 200,
			setHeader(k, v) { headers[k.toLowerCase()] = v; },
			getHeader(k) { return headers[k.toLowerCase()]; },
			removeHeader(k) { delete headers[k.toLowerCase()]; },
			writeHead(code, h = {}) { this.statusCode = code; for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v; return this; },
			end(body) { resolve({ status: this.statusCode, headers, body: body ? JSON.parse(String(body)) : null }); },
			write() {},
			headersSent: false,
		};
		const req = { method: 'GET', url: `/api/forge-gallery?${query}`, headers: { host: 'three.ws' }, socket: { remoteAddress: '127.0.0.1' } };
		handler(req, res);
	});
}

describe('GET /api/forge-gallery?scope=archive', () => {
	it('pages with next_cursor, counts the archive on the first page, and is publicly cacheable', async () => {
		for (let i = 0; i < 5; i += 1) await seed();
		const first = await call('scope=archive&limit=3');
		expect(first.status).toBe(200);
		expect(first.body.creations).toHaveLength(3);
		expect(first.body.total).toBe(5);
		expect(first.body.next_cursor).toEqual(expect.any(String));
		expect(first.headers['cache-control']).toContain('public');
		const second = await call(`scope=archive&limit=3&cursor=${encodeURIComponent(first.body.next_cursor)}`);
		expect(second.body.creations).toHaveLength(2);
		expect(second.body.next_cursor).toBeNull();
		expect(second.body.total).toBeUndefined();
		const all = [...first.body.creations, ...second.body.creations].map((c) => c.id);
		expect(new Set(all).size).toBe(5);
	});

	it('refuses an unknown category or a forged cursor with a clear 400', async () => {
		expect((await call('scope=archive&category=weapons')).body.error).toBe('invalid_category');
		const bad = await call('scope=archive&cursor=abc');
		expect(bad.status).toBe(400);
		expect(bad.body.error).toBe('invalid_cursor');
	});

	it('answers 503 with a retry hint when the database read fails', async () => {
		await holder.db.sql`drop table forge_creation_descriptions`;
		await seed();
		const r = await call('scope=archive');
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('archive_unavailable');
		expect(r.headers['retry-after']).toBe('30');
	});
});
