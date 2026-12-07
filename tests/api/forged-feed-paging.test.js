// /api/forged on a real in-process Postgres: cursor paging, server-side search
// and sort, and moderation.
//
// The /forged gallery used to fetch one 100-row page and filter it in the
// browser, so anything past row 100 was unreachable and a search only searched
// what happened to be loaded. Paging is keyset (sort key, id), so a prop that
// lands while someone is scrolling can never push a row they already saw onto
// the next page. A prop an operator hides leaves the feed, the counts and every
// cached page at once, because the cache key carries a generation the hide bumps.

import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: async () => ({ success: true }) },
	clientIp: () => '203.0.113.7',
}));

const { default: handler } = await import('../../api/forged.js');
const { hideForgedProp, unhideForgedProp, bumpFeedGeneration } = await import('../../api/_lib/forged-feed.js');

let server;
let base;
async function call(path) {
	const r = await fetch(base + path);
	return { statusCode: r.status, body: await r.text() };
}
const parse = (res) => JSON.parse(res.body);

let tsBase = Date.parse('2026-11-01T00:00:00Z');
async function insertProp({ prompt, category = 'furniture', amount = 150000, novelty = 0.5, status = 'done', glb = true, ts = null } = {}) {
	tsBase += 60_000;
	const at = new Date(ts ?? tsBase).toISOString();
	const [row] = await holder.db.sql`
		insert into forge_autonomous_props (ts, prompt, category, tier, status, glb_url, novelty, tx_sig, payer, amount_atomic)
		values (${at}, ${prompt}, ${category}, 'standard', ${status},
			${glb ? `https://three.ws/cdn/forge/nvidia/${encodeURIComponent(prompt)}.glb` : null},
			${novelty}, ${'sig-' + prompt}, ${'PayerWallet1111111111111111111111111111111'}, ${amount})
		returning id
	`;
	return Number(row.id);
}

async function pageThrough(query, perPage) {
	const seen = [];
	let cursor = null;
	for (let guard = 0; guard < 50; guard++) {
		const res = await call(`/api/forged?limit=${perPage}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
		expect(res.statusCode).toBe(200);
		const body = parse(res);
		seen.push(...body.props.map((p) => p.id));
		cursor = body.next_cursor;
		if (!cursor) break;
	}
	return seen;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	// The live table as api/_lib/x402/pipelines/forge-content.js ensureSchema
	// creates it, before the moderation columns existed.
	await holder.db.sql`
		create table forge_autonomous_props (
			id bigserial primary key, run_id uuid, ts timestamptz default now(), prompt text not null,
			category text not null, tier text, mode text, backend text, job_id text, glb_url text,
			status text, embedder text, embedding jsonb, novelty numeric(6,5), cluster_id int,
			tx_sig text, payer text, amount_atomic bigint
		)
	`;
	server = createServer((req, res) => handler(req, res));
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}`;
}, 120_000);

afterAll(() => server?.close());

beforeEach(async () => {
	await holder.db.sql`truncate forge_autonomous_props restart identity`;
	// Each test starts from fresh rows, so move the cache to a new generation.
	await bumpFeedGeneration();
});

describe('/api/forged cursor paging', () => {
	it('walks every prop exactly once, newest first, across pages', async () => {
		const ids = [];
		for (let i = 0; i < 11; i++) ids.push(await insertProp({ prompt: `prop ${i}` }));
		const seen = await pageThrough('', 4);
		expect(seen).toEqual([...ids].reverse());
	});

	it('never repeats or skips a row when new props land between pages', async () => {
		const ids = [];
		for (let i = 0; i < 9; i++) ids.push(await insertProp({ prompt: `old ${i}` }));
		const first = parse(await call('/api/forged?limit=4'));
		expect(first.props).toHaveLength(4);
		// Three agents buy props while the visitor is still on page one.
		for (let i = 0; i < 3; i++) await insertProp({ prompt: `new ${i}` });
		const rest = [];
		let cursor = first.next_cursor;
		while (cursor) {
			const body = parse(await call(`/api/forged?limit=4&cursor=${encodeURIComponent(cursor)}`));
			rest.push(...body.props.map((p) => p.id));
			cursor = body.next_cursor;
		}
		const all = [...first.props.map((p) => p.id), ...rest];
		expect(new Set(all).size).toBe(all.length);
		expect(all).toEqual([...ids].reverse());
	});

	it('breaks ties on price by id so equal prices still page without duplicates', async () => {
		const ids = [];
		for (let i = 0; i < 7; i++) ids.push(await insertProp({ prompt: `same price ${i}`, amount: 150000 }));
		const pricey = await insertProp({ prompt: 'premium', amount: 900000 });
		const seen = await pageThrough('&sort=priciest', 3);
		expect(seen[0]).toBe(pricey);
		expect(new Set(seen).size).toBe(8);
		expect(seen.slice(1)).toEqual([...ids].reverse());
	});

	it('sorts oldest first and most novel first on the server', async () => {
		const a = await insertProp({ prompt: 'a', novelty: 0.1 });
		const b = await insertProp({ prompt: 'b', novelty: 0.9 });
		const c = await insertProp({ prompt: 'c', novelty: 0.4 });
		expect(await pageThrough('&sort=oldest', 2)).toEqual([a, b, c]);
		expect(await pageThrough('&sort=novel', 2)).toEqual([b, c, a]);
	});

	it('rejects a cursor it did not issue, and a cursor from another sort', async () => {
		await insertProp({ prompt: 'x' });
		await insertProp({ prompt: 'y' });
		const bad = await call('/api/forged?cursor=not-a-cursor');
		expect(bad.statusCode).toBe(400);
		expect(parse(bad).error).toBe('invalid_cursor');
		const { next_cursor } = parse(await call('/api/forged?limit=1&sort=priciest'));
		const crossed = await call(`/api/forged?limit=1&sort=newest&cursor=${encodeURIComponent(next_cursor)}`);
		expect(crossed.statusCode).toBe(400);
	});

	it('rejects an unknown sort', async () => {
		const res = await call('/api/forged?sort=random');
		expect(res.statusCode).toBe(400);
		expect(parse(res).error).toBe('invalid_sort');
	});
});

describe('/api/forged search', () => {
	it('searches every prop on the server, not just a loaded page', async () => {
		for (let i = 0; i < 6; i++) await insertProp({ prompt: `wooden chair ${i}` });
		const lamp = await insertProp({ prompt: 'brass lamp', category: 'club-decor' });
		for (let i = 0; i < 6; i++) await insertProp({ prompt: `stone bench ${i}` });
		const body = parse(await call('/api/forged?limit=3&q=LAMP'));
		expect(body.props.map((p) => p.id)).toEqual([lamp]);
		expect(body.next_cursor).toBeNull();
	});

	it('treats % and _ in a search as literal characters', async () => {
		const pct = await insertProp({ prompt: '100% cotton beanbag' });
		await insertProp({ prompt: 'plain beanbag' });
		expect((parse(await call('/api/forged?q=%25')).props).map((p) => p.id)).toEqual([pct]);
		expect(parse(await call('/api/forged?q=_')).props).toEqual([]);
	});
});

describe('/api/forged moderation', () => {
	it('drops a hidden prop from the feed, its category and the counts, even from a cached page', async () => {
		const keep = await insertProp({ prompt: 'keep me', category: 'vehicle' });
		const bad = await insertProp({ prompt: 'remove me', category: 'vehicle' });
		const before = parse(await call('/api/forged'));
		expect(before.props.map((p) => p.id)).toEqual([bad, keep]);
		expect(before.stats.categories.vehicle).toBe(2);

		expect(await hideForgedProp(bad, 'operator: reported')).toBe(true);

		for (const path of ['/api/forged', '/api/forged?category=vehicle', '/api/forged?q=remove']) {
			const after = parse(await call(path));
			expect(after.props.map((p) => p.id)).not.toContain(bad);
		}
		const after = parse(await call('/api/forged'));
		expect(after.stats.categories.vehicle).toBe(1);
		expect(after.stats.done).toBe(1);
		expect(after.stats.total).toBe(1);
		// The audit view (status=all) does not resurface it either.
		expect(parse(await call('/api/forged?status=all')).props.map((p) => p.id)).toEqual([keep]);
	});

	it('brings a prop back when it is unhidden', async () => {
		const id = await insertProp({ prompt: 'restored' });
		await hideForgedProp(id, 'mistake');
		expect(parse(await call('/api/forged')).props).toEqual([]);
		expect(await unhideForgedProp(id)).toBe(true);
		expect(parse(await call('/api/forged')).props.map((p) => p.id)).toEqual([id]);
	});

	it('reports false for an id that does not exist', async () => {
		expect(await hideForgedProp(987654, 'nope')).toBe(false);
	});
});
