// GET /api/ops/forge-smoke: the operator view of the daily smoke run. The run
// history is written by the run store's own writers (appendRun, startInflight,
// storeSubject) into the shared cache's in-memory adapter, then read back
// through the handler. Covers the auth gate and that every outcome the run can
// record is visible to an operator with its step, provider and response.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

let auth = { ok: true, actor: 'ops-secret' };
vi.mock('../../api/_lib/ops-auth.js', () => ({ authorizeOps: vi.fn(async () => auth) }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { authedReadIp: vi.fn(async () => ({ success: true, limit: 300, remaining: 299, reset: Date.now() + 1000 })) },
	clientIp: () => '127.0.0.1',
}));

delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const { default: handler, SMOKE_SCHEDULE } = await import('../../api/ops/forge-smoke.js');
const { appendRun, startInflight, storeSubject } = await import('../../api/_lib/forge-smoke-runs.js');
const { summarizeSmokeRuns } = await import('../../api/_lib/forge-smoke-outcome.js');

function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		writableEnded: false,
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(body) { this.writableEnded = true; this._body = body; },
	};
}

async function call(url = '/api/ops/forge-smoke') {
	const res = makeRes();
	await handler({ url, method: 'GET', headers: { host: 'three.ws' }, query: {} }, res);
	return { status: res.statusCode, body: JSON.parse(res._body), headers: res._h };
}

const T0 = Date.parse('2026-12-07T09:30:00Z');
const run = (leg, outcome, at, extra = {}) => ({ leg, outcome, ok: outcome !== 'failed', started_at: at, finished_at: at + 60_000, ...extra });

beforeAll(async () => {
	// Oldest first, so the history reads newest first.
	await appendRun(run('text', 'passed', T0 - 86_400_000, { rung: 'vertex', model: 'vertex-ai/gemini-2.5-flash-image' }));
	await appendRun(run('photo', 'failed', T0 - 43_200_000, { step: 'reconstruct', provider: 'trellis_selfhost', response: { status: 502, error: 'upstream_error' } }));
	await appendRun(run('text', 'throttled', T0 - 3_600_000, { step: 'reference', retry_after: 45, reason: 'provider_busy' }));
	await appendRun(
		run('text', 'passed_fallback', T0, {
			rung: 'pollinations',
			model: 'pollinations/flux',
			last_fallback: true,
			fallbacks: ['reference image from pollinations (pollinations/flux)'],
		}),
	);
	await appendRun(run('edit', 'skipped', T0 + 43_200_000, { step: 'subject', reason: 'no model from the text leg to work on' }));
	await startInflight('rotate', { slot: 'rotate', leg: 'photo', run_id: 'r-1', started_at: T0 + 86_400_000 });
	await storeSubject({ creation_id: 'c-1', glb_url: 'https://three.ws/cdn/forge/x/c-1.glb', preview_image_url: 'https://three.ws/cdn/forge/x/c-1.png' });
});

beforeEach(() => {
	auth = { ok: true, actor: 'ops-secret' };
});

describe('GET /api/ops/forge-smoke', () => {
	it('refuses anyone without an admin session or the ops secret', async () => {
		auth = { ok: false, actor: '' };
		const r = await call();
		expect(r.status).toBe(401);
		expect(r.body.runs).toBeUndefined();
	});

	it('sends an admin without a second factor to verification', async () => {
		auth = { ok: false, actor: '', mfaRequired: true };
		const r = await call();
		expect(r.status).toBe(403);
		expect(r.body.runs).toBeUndefined();
	});

	it('shows every recorded outcome, newest first, with its step, provider and response', async () => {
		const r = await call();
		expect(r.status).toBe(200);
		expect(r.headers['cache-control']).toBe('private, no-store');
		expect(r.body.runs.map((x) => x.outcome)).toEqual(['skipped', 'passed_fallback', 'throttled', 'failed', 'passed']);
		const failed = r.body.runs.find((x) => x.outcome === 'failed');
		expect(failed).toMatchObject({ leg: 'photo', step: 'reconstruct', provider: 'trellis_selfhost', response: { status: 502 } });
		expect(r.body.runs.find((x) => x.outcome === 'throttled').retry_after).toBe(45);
		expect(r.body.inflight).toEqual([{ slot: 'rotate', leg: 'photo', run_id: 'r-1', started_at: T0 + 86_400_000 }]);
		expect(r.body.subject.creation_id).toBe('c-1');
		expect(r.body.schedule).toEqual(JSON.parse(JSON.stringify(SMOKE_SCHEDULE)));
		expect(r.body.schedule.daily_cost).toMatch(/1\.5 GPU generations/);
	});

	it('summarises each leg: the photo leg is failing and the text leg is on its last fallback', async () => {
		const { summary } = (await call()).body;
		expect(summary.healthy).toBe(false);
		expect(summary.failing).toEqual(['photo']);
		expect(summary.on_last_fallback).toEqual(['text']);
		expect(summary.legs.text.counts).toEqual({ passed: 1, passed_fallback: 1, throttled: 1, failed: 0, skipped: 0 });
		// A throttled run does not hide the latest real result.
		expect(summary.legs.text.latest_settled.outcome).toBe('passed_fallback');
		expect(summary.legs.edit.latest_settled).toBeNull();
	});

	it('caps the history at the asked limit', async () => {
		const r = await call('/api/ops/forge-smoke?limit=2');
		expect(r.body.runs).toHaveLength(2);
		expect((await call('/api/ops/forge-smoke?limit=0')).body.runs).toHaveLength(1);
	});

	it('reads an empty history as healthy with nothing run yet', () => {
		expect(summarizeSmokeRuns([])).toMatchObject({ healthy: true, failing: [], last_run_at: null });
	});
});
