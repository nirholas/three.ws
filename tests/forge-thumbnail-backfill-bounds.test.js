// api/cron/forge-thumbnail-backfill.js runs on the shared API container, so a
// tick must never take more than its share (work order 172, task 4). The batch
// size, parallel renders and legacy upgrade size come from env; an operator
// typo (FORGE_THUMBNAIL_CONCURRENCY=40) or a non-number used to go straight
// into the renderer and the SQL LIMIT. This pins:
//   1. env values are clamped to the documented ceilings, and junk falls back
//      to the defaults instead of reaching the query as NaN
//   2. every render tick hands renderBatch a deadline that leaves a worst-case
//      render time inside the cron's maxDuration, so the tick ends on time
import { test, expect, vi, beforeAll } from 'vitest';

let cov = { total: 100, covered: 50, missing: 50, exhausted: 0 };
const renderBatch = vi.fn(async () => ({ results: [], claimed: 0, rendered: 0, failed: 0, aborted: false }));
const upgradeLegacyBatch = vi.fn(async () => ({ scanned: 0, upgraded: 0, failed: 0 }));

vi.mock('../api/_lib/cron-auth.js', () => ({ requireCron: () => true }));
vi.mock('../api/_lib/forge-store.js', () => ({ forgeStoreEnabled: () => true }));
const renderForgedThumbBatch = vi.fn(async () => ({ results: [], claimed: 0, rendered: 0, failed: 0, aborted: false }));
vi.mock('../api/_lib/forged-thumbs.js', () => ({
	renderForgedThumbBatch: (...a) => renderForgedThumbBatch(...a),
}));
vi.mock('../api/_lib/forge-thumbs.js', () => ({
	coverage: async () => cov,
	renderBatch: (...a) => renderBatch(...a),
	upgradeLegacyBatch: (...a) => upgradeLegacyBatch(...a),
}));

function makeRes() {
	return {
		statusCode: 0,
		body: null,
		headersSent: false,
		writableEnded: false,
		setHeader() {},
		getHeader() {},
		status(code) { this.statusCode = code; return this; },
		end(payload) {
			this.writableEnded = true;
			if (payload && this.body === null) {
				try { this.body = JSON.parse(payload); } catch { this.body = payload; }
			}
			return this;
		},
		json(payload) { this.body = payload; return this; },
	};
}

async function load(env) {
	vi.resetModules();
	for (const k of ['FORGE_THUMBNAIL_RENDER_BATCH', 'FORGE_THUMBNAIL_CONCURRENCY', 'FORGE_THUMBNAIL_UPGRADE_BATCH', 'FORGED_THUMBNAIL_RENDER_BATCH']) delete process.env[k];
	Object.assign(process.env, env);
	const mod = await import('../api/cron/forge-thumbnail-backfill.js');
	return mod;
}

async function tick(mod) {
	const res = makeRes();
	await mod.default({ method: 'GET', url: '/api/cron/forge-thumbnail-backfill', headers: {} }, res);
	return res;
}

beforeAll(() => {
	renderBatch.mockClear();
});

test('oversized env values are clamped to the ceilings', async () => {
	const mod = await load({ FORGE_THUMBNAIL_RENDER_BATCH: '500', FORGE_THUMBNAIL_CONCURRENCY: '40', FORGE_THUMBNAIL_UPGRADE_BATCH: '100000' });
	renderBatch.mockClear();
	upgradeLegacyBatch.mockClear();
	cov = { total: 100, covered: 50, missing: 50, exhausted: 0 };
	await tick(mod);
	const opts = renderBatch.mock.calls[0][0];
	expect(opts.limit).toBe(mod.THUMB_BOUNDS.renderBatch.max);
	expect(opts.concurrency).toBe(mod.THUMB_BOUNDS.concurrency.max);
	// No render work: the upgrade runs, capped.
	cov = { total: 100, covered: 100, missing: 0, exhausted: 0 };
	await tick(mod);
	expect(upgradeLegacyBatch.mock.calls[0][0].limit).toBe(mod.THUMB_BOUNDS.upgradeBatch.max);
});

test('junk env values fall back to the defaults instead of reaching SQL as NaN', async () => {
	const mod = await load({ FORGE_THUMBNAIL_RENDER_BATCH: 'eight', FORGE_THUMBNAIL_CONCURRENCY: '-3' });
	renderBatch.mockClear();
	cov = { total: 100, covered: 50, missing: 50, exhausted: 0 };
	await tick(mod);
	const opts = renderBatch.mock.calls[0][0];
	expect(opts.limit).toBe(mod.THUMB_BOUNDS.renderBatch.fallback);
	expect(opts.concurrency).toBe(mod.THUMB_BOUNDS.concurrency.fallback);
});

test('a render tick carries a deadline that ends inside maxDuration with room for one last render', async () => {
	const mod = await load({});
	renderBatch.mockClear();
	cov = { total: 100, covered: 50, missing: 50, exhausted: 0 };
	const before = Date.now();
	await tick(mod);
	const after = Date.now();
	const { deadlineAt } = renderBatch.mock.calls[0][0];
	expect(typeof deadlineAt).toBe('number');
	expect(deadlineAt).toBeGreaterThan(before);
	// The tick starts between before and after; the last render to start must
	// still finish by the tick's maxDuration.
	const budget = mod.maxDuration * 1000;
	expect(deadlineAt + mod.WORST_RENDER_MS).toBeLessThanOrEqual(after + budget);
	expect(deadlineAt + mod.WORST_RENDER_MS).toBeGreaterThanOrEqual(before + budget);
});

test('the /forged prop share is clamped too, and shares the tick deadline', async () => {
	renderForgedThumbBatch.mockClear();
	const mod = await load({ FORGED_THUMBNAIL_RENDER_BATCH: '90' });
	const before = Date.now();
	await tick(mod);
	const opts = renderForgedThumbBatch.mock.calls.at(-1)[0];
	expect(opts.limit).toBe(mod.THUMB_BOUNDS.forgedBatch.max);
	expect(opts.deadlineAt).toBeLessThanOrEqual(before + mod.maxDuration * 1000 - mod.WORST_RENDER_MS + 1000);
});
