// /forged prop thumbnails (api/_lib/forged-thumbs.js) on a real in-process
// Postgres, and the feed field that carries them.
//
// Measured on 2026-12-08: every /forged card was a live <model-viewer>, so one
// desktop screen downloaded 7.5 MB of GLBs in its first 8 seconds and a scroll
// through the first 100 cards pulled 20 MB. The props have no reference image
// (geometry-first lane), so the fix renders each GLB once to a 512px WebP and
// the feed returns it as thumb_url. Only the renderer and the object store,
// the network boundary, are stubbed.

import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import sharp from 'sharp';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null, render: null, puts: [] }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: async () => ({ success: true }) },
	clientIp: () => '203.0.113.7',
}));
vi.mock('../../api/_lib/render-glb.js', () => ({
	renderGlbToPng: (opts) => holder.render(opts),
	isBrowserInfrastructureError: (err) => err?.code === 'browser_dead',
}));
vi.mock('../../api/_lib/r2.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		putObject: async (obj) => { holder.puts.push(obj); return { key: obj.key }; },
		cdnUrl: (key) => `https://three.ws/cdn/${key}`,
	};
});

const { default: feedHandler } = await import('../../api/forged.js');
const { renderForgedThumbBatch, forgedThumbCoverage, claimForgedThumbs } = await import('../../api/_lib/forged-thumbs.js');
const { hideForgedProp, bumpFeedGeneration } = await import('../../api/_lib/forged-feed.js');

const PNG = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#335577' } }).png().toBuffer();

let server;
let base;
let tsBase = Date.parse('2026-11-01T00:00:00Z');

async function insertProp(prompt, { status = 'done', glb = true } = {}) {
	tsBase += 60_000;
	const [row] = await holder.db.sql`
		insert into forge_autonomous_props (ts, prompt, category, tier, status, glb_url, amount_atomic)
		values (${new Date(tsBase).toISOString()}, ${prompt}, 'furniture', 'standard', ${status},
			${glb ? `https://three.ws/cdn/forge/nvidia/${prompt}.glb` : null}, 150000)
		returning id
	`;
	return Number(row.id);
}

async function thumbRow(id) {
	const [row] = await holder.db.sql`select thumb_url, thumb_attempts, thumb_error, thumb_claimed_at from forge_autonomous_props where id = ${id}`;
	return row;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	// The live table exactly as the buying pipeline creates it: none of the
	// columns this feature adds exist yet.
	await holder.db.sql`
		create table forge_autonomous_props (
			id bigserial primary key, run_id uuid, ts timestamptz default now(), prompt text not null,
			category text not null, tier text, mode text, backend text, job_id text, glb_url text,
			status text, embedder text, embedding jsonb, novelty numeric(6,5), cluster_id int,
			tx_sig text, payer text, amount_atomic bigint
		)
	`;
	server = createServer((req, res) => feedHandler(req, res));
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}`;
}, 120_000);

afterAll(() => server?.close());

beforeEach(async () => {
	await holder.db.sql`truncate forge_autonomous_props restart identity`;
	await bumpFeedGeneration();
	holder.puts = [];
	holder.render = vi.fn(async () => PNG);
});

describe('rendering /forged prop thumbnails', () => {
	it('renders the newest finished props to a 512px WebP and the feed serves it as thumb_url', async () => {
		const older = await insertProp('older-chair');
		const newer = await insertProp('newer-lamp');
		await insertProp('still-queued', { status: 'queued', glb: false });

		const out = await renderForgedThumbBatch({ limit: 1 });
		expect(out).toMatchObject({ claimed: 1, rendered: 1, failed: 0, aborted: false });
		expect(holder.render).toHaveBeenCalledWith(expect.objectContaining({
			glbUrl: 'https://three.ws/cdn/forge/nvidia/newer-lamp.glb', width: 512, height: 512,
		}));
		expect(holder.puts[0]).toMatchObject({ key: `forge/thumb/forged-${newer}.webp`, contentType: 'image/webp' });
		const meta = await sharp(holder.puts[0].body).metadata();
		expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });

		const body = await (await fetch(`${base}/api/forged`)).json();
		const byId = Object.fromEntries(body.props.map((p) => [p.id, p]));
		expect(byId[newer].thumb_url).toBe(`https://three.ws/cdn/forge/thumb/forged-${newer}.webp`);
		expect(byId[older].thumb_url).toBeNull();
		expect(await forgedThumbCoverage()).toMatchObject({ total: 2, covered: 1, missing: 1, exhausted: 0 });
	});

	it('never renders a hidden prop', async () => {
		const hidden = await insertProp('hidden-crate');
		await hideForgedProp(hidden, 'test');
		expect(await claimForgedThumbs(5)).toEqual([]);
		expect(holder.render).not.toHaveBeenCalled();
	});

	it('retires a GLB that fails three renders, and keeps the reason', async () => {
		const id = await insertProp('broken-glb');
		holder.render = vi.fn(async () => { throw new Error('glTF parse failed'); });
		for (let i = 0; i < 4; i++) await renderForgedThumbBatch({ limit: 1 });
		expect(holder.render).toHaveBeenCalledTimes(3);
		const row = await thumbRow(id);
		expect(row).toMatchObject({ thumb_url: null, thumb_attempts: 3, thumb_error: 'glTF parse failed', thumb_claimed_at: null });
		expect(await forgedThumbCoverage()).toMatchObject({ missing: 1, exhausted: 1 });
	});

	it('hands every attempt back when the browser dies, so a crash never retires a good model', async () => {
		const a = await insertProp('a');
		const b = await insertProp('b');
		holder.render = vi.fn(async () => { throw Object.assign(new Error('Target closed'), { code: 'browser_dead' }); });
		const out = await renderForgedThumbBatch({ limit: 2, concurrency: 1 });
		expect(out.aborted).toBe('Target closed');
		for (const id of [a, b]) expect(await thumbRow(id)).toMatchObject({ thumb_attempts: 0, thumb_claimed_at: null });
	});

	it('does not claim a row another tick is still rendering (the lease holds)', async () => {
		await insertProp('busy');
		expect((await claimForgedThumbs(1)).length).toBe(1);
		expect(await claimForgedThumbs(1)).toEqual([]);
	});
});
