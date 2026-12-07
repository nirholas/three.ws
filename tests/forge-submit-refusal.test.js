// /forge and /forge-studio send the same POST /api/forge, so a refusal must
// tell the visitor the same thing on both pages. Bug found 2026-12-07: the
// Studio composer filed every 503 under the operator-only "unconfigured" panel
// (`res.status === 503 || data.error === 'unconfigured'`), so an engine whose
// worker was offline (503 lane_offline) and object storage being down (503
// storage_unavailable) both read as "this deployment is not set up", with no
// retry and no engine switch. /forge had already split those out. Both pages
// now read the answer through one classifier, src/forge-submit-refusal.js.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const PAGES = ['../src/forge.js', '../src/forge-studio/forge.js'];

// The refusal-reading half of startJob: from the POST's answer to `return data`.
function startJobBody(src) {
	const start = src.indexOf('async function startJob(');
	expect(start, 'startJob not found').toBeGreaterThan(-1);
	const end = src.indexOf('\n}\n', start);
	return src.slice(start, end);
}

describe('both Forge composers read a refusal the same way', () => {
	for (const page of PAGES) {
		it(`${page} never files every 503 as an unconfigured deployment`, () => {
			const body = startJobBody(read(page));
			expect(body).not.toMatch(/res\.status === 503\s*\|\|/);
			expect(body).toContain('submitRefusal(res.status, data, res.headers)');
		});

		it(`${page} has a designed storage-down state and never auto-hops off an offline engine`, () => {
			const src = read(page);
			expect(src).toMatch(/err\.kind === 'storage_down'/);
			expect(src).toMatch(/function showStorageDown\(/);
			expect(src).toMatch(/autoLaneHops < 1 && !err\.offline/);
		});

		it(`${page} tells a visitor whose session ended mid-visit that it ended`, () => {
			const src = read(page);
			expect(src).toMatch(/renderCreateSignIn\(els\.errorMessage, \{ sessionEnded \}\)/);
		});
	}
});

describe('submitRefusal', () => {
	let submitRefusal;
	beforeAll(async () => {
		({ submitRefusal } = await import('../src/forge-submit-refusal.js'));
	});
	const H = (h = {}) => new Headers(h);

	it('answers null for an accepted job', () => {
		expect(submitRefusal(200, { job_id: 'j1' }, H())).toBeNull();
		expect(submitRefusal(202, { job_id: 'j1', status: 'queued' }, H())).toBeNull();
	});

	it('reads a signed-out refusal as sign-in, never as a failure', () => {
		expect(submitRefusal(401, { error: 'sign_in_required' }, H())).toMatchObject({ kind: 'sign_in' });
	});

	it('keeps a place in line ahead of the throttle countdown', () => {
		const e = submitRefusal(429, { error: 'forge_queued', position: 3, retry_after: 20 }, H());
		expect(e.kind).toBe('queued');
		expect(e.line).toMatchObject({ kind: 'queued' });
	});

	it('marks a region refusal and names the engine to disable', () => {
		const hop = submitRefusal(403, { error: 'region_restricted', backend: 'hunyuan3d', retry_backends: ['trellis'] }, H());
		expect(hop).toMatchObject({ kind: 'lane_failed', regionRestricted: true, backend: 'hunyuan3d', retryBackends: ['trellis'] });
		const dead = submitRefusal(403, { error: 'region_restricted', backend: 'hunyuan3d' }, H());
		expect(dead).toMatchObject({ kind: 'region', backend: 'hunyuan3d' });
	});

	it('hops off a busy free engine only when the server named another', () => {
		const hop = submitRefusal(503, { error: 'provider_busy', retry_backends: ['trellis'] }, H());
		expect(hop).toMatchObject({ kind: 'lane_failed', retryBackends: ['trellis'] });
		expect(hop.offline).toBeUndefined();
		expect(submitRefusal(503, { error: 'provider_busy', retry_after: 20 }, H())).toMatchObject({ kind: 'throttled' });
	});

	it('reads an offline engine as a lane failure that offers switches, not a deployment gap', () => {
		const e = submitRefusal(503, { error: 'lane_offline', retry_backends: ['trellis', 'triposg'] }, H());
		expect(e).toMatchObject({ kind: 'lane_failed', offline: true, retryBackends: ['trellis', 'triposg'] });
		const none = submitRefusal(503, { error: 'lane_offline' }, H());
		expect(none).toMatchObject({ kind: 'lane_failed', offline: true, retryBackends: [] });
	});

	it('keeps the unconfigured panel for a real deployment gap only', () => {
		expect(submitRefusal(503, { error: 'unconfigured' }, H())).toMatchObject({ kind: 'unconfigured' });
		expect(submitRefusal(503, { error: 'generation_unavailable' }, H())).toMatchObject({ kind: 'throttled' });
		expect(submitRefusal(503, {}, H())).toMatchObject({ kind: 'throttled' });
	});

	it('reads storage being down as its own state with the server wait or a minute', () => {
		expect(submitRefusal(503, { error: 'storage_unavailable', retry_after: 12.2 }, H())).toMatchObject({ kind: 'storage_down', retryAfter: 13 });
		expect(submitRefusal(503, { error: 'storage_unavailable' }, H())).toMatchObject({ kind: 'storage_down', retryAfter: 60 });
	});

	it('reads every wait through the shared throttle classifier', () => {
		const daily = submitRefusal(429, { error: 'daily_limit_reached' }, H());
		expect(daily.kind).toBe('throttled');
		expect(daily.throttle.kind).toBe('daily_cap');
		const account = submitRefusal(429, { error: 'rate_limited' }, H({ 'retry-after': '30' }));
		expect(account.kind).toBe('throttled');
		expect(account.throttle.waitSeconds).toBe(30);
	});

	it('reads the key, credit, photo and payment refusals into their designed states', () => {
		expect(submitRefusal(400, { error: 'needs_key', provider: 'meshy' }, H())).toMatchObject({ kind: 'needs_key', provider: 'meshy' });
		expect(submitRefusal(401, { error: 'invalid_key' }, H())).toMatchObject({ kind: 'invalid_key' });
		expect(submitRefusal(402, { error: 'insufficient_credits' }, H())).toMatchObject({ kind: 'credits' });
		expect(submitRefusal(422, { error: 'image_not_usable' }, H())).toMatchObject({ kind: 'not_usable' });
		const gate = { error: 'three_hold_required', usd_to_go: 4 };
		expect(submitRefusal(402, gate, H())).toMatchObject({ kind: 'hold_required', gate });
		expect(submitRefusal(402, { error: 'payment_expired' }, H())).toMatchObject({ kind: 'payment_invalid' });
		expect(submitRefusal(402, { error: 'payment_invalid' }, H())).toMatchObject({ kind: 'payment_invalid' });
		expect(submitRefusal(409, { error: 'payment_already_used' }, H())).toMatchObject({ kind: 'payment_used' });
	});

	it('turns any other refusal into a plain error with no kind and never the raw server text', () => {
		const e = submitRefusal(500, { error: 'internal', message: 'Traceback (most recent call last): boom' }, H());
		expect(e).toBeInstanceOf(Error);
		expect(e.kind).toBeUndefined();
		expect(e.message).not.toContain('Traceback');
	});
});
