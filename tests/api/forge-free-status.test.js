// GET /api/forge?status=1 and the `free` block of ?health=1: is free generation
// up, and the one thing to do about it (api/_lib/forge-free-status.js).
//
// The overall health status answers for operators and reads "degraded" for
// reasons a visitor never meets (a paid lane out of credit, an editing worker).
// These pin what the visitor's version may and may not react to.

import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(() => {
	process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-at-least-32-characters-long';
});

const health = vi.hoisted(() => ({ payload: null }));
vi.mock('../../api/_lib/forge-health.js', () => ({ probeForgeHealth: vi.fn(async () => health.payload) }));

const { freeForgeStatus } = await import('../../api/_lib/forge-free-status.js');
const { default: handler } = await import('../../api/forge.js');

const up = (id, extra = {}) => ({ id, status: 'ok', rotation: 'in_rotation', ...extra });
const down = (id) => up(id, { status: 'down' });
const cooling = (id) => up(id, { rotation: 'cooling' });
const unset = (id) => ({ id, status: 'unconfigured', rotation: 'disabled' });
const rung = (state) => ({ rung: 'x', configured: true, state });
const byId = (...lanes) => Object.fromEntries(lanes.map((l) => [l.id, l]));
const hour = (h) => ({ last_hour: { accepted: 20, jobs_created: 20, delivered_in_response: 0, queued_places: 0, lane_success_rate: 1, by_cause: [], ...h } });
const code = (h) => freeForgeStatus(h).code;

describe('freeForgeStatus: what the lanes allow', () => {
	it('is healthy when free lanes answer for prompts and photos', () => {
		const s = freeForgeStatus({ backends: byId(up('huggingface'), up('nvidia')), generated_at: '2026-12-25T00:00:00.000Z' });
		expect(s).toEqual({
			state: 'healthy',
			code: 'ready',
			headline: 'Free generation is up.',
			advice: 'Describe an object or add a photo, then generate.',
			next_step: { action: 'generate', url: 'https://three.ws/forge' },
			accepts: { text: true, photo: true },
			lanes: { ready: ['huggingface', 'nvidia'], starting: [], busy: [], out: [] },
			checked_at: '2026-12-25T00:00:00.000Z',
		});
	});

	it('ignores the paid lane, key lanes, the sketch lane and the editing tools', () => {
		const backends = byId(up('huggingface'), up('nvidia'), down('trellis'), down('triposg'), { id: 'meshy', status: 'byok', rotation: 'byok' });
		expect(code({ backends, status: 'degraded', editing: { rig: down('rig') }, llm: { overall: 'down' } })).toBe('ready');
		// A paid or sketch lane never makes free generation look available either.
		const s = freeForgeStatus({ backends: byId(down('huggingface'), up('trellis'), up('triposg')) });
		expect(s.state).toBe('unavailable');
	});

	it('is unavailable, and points at local generation, when every free lane is out', () => {
		for (const backends of [{}, byId(unset('trellis2')), byId(down('huggingface'), cooling('nvidia'))]) {
			const s = freeForgeStatus({ backends }, { origin: 'https://example.test' });
			expect(s).toMatchObject({
				state: 'unavailable',
				code: 'down',
				next_step: { action: 'run_local', url: 'https://example.test/forge-local' },
				accepts: { text: false, photo: false },
			});
		}
	});

	it('says starting when the only lanes are asleep or loading, and ready once one is warm', () => {
		expect(code({ backends: byId(up('trellis_selfhost', { idle: true })) })).toBe('starting');
		expect(code({ backends: byId(up('trellis_selfhost', { status: 'degraded' })) })).toBe('starting');
		expect(code({ backends: byId(up('trellis_selfhost', { idle: true }), up('huggingface')) })).toBe('ready');
	});

	it('says busy when the only lane is throttled', () => {
		expect(code({ backends: byId(up('huggingface', { status: 'degraded', http_status: 429 })) })).toBe('busy');
	});

	it('says photos only when nothing can draw the picture a prompt needs', () => {
		const drawn = { backends: byId(up('huggingface')), image_ladder: [rung('open'), rung('open')] };
		expect(freeForgeStatus(drawn)).toMatchObject({ code: 'photos_only', state: 'degraded', accepts: { text: false, photo: true }, next_step: { action: 'use_photo' } });
		// One working rung is enough, and the NVIDIA lane reads a prompt without one.
		expect(code({ ...drawn, image_ladder: [rung('open'), rung('closed')] })).toBe('ready');
		expect(code({ ...drawn, backends: byId(up('huggingface'), up('nvidia')) })).toBe('ready');
	});

	it('says prompts only when no lane reads photos, and a rescue lane is a wait at best', () => {
		expect(freeForgeStatus({ backends: byId(up('nvidia')) })).toMatchObject({ code: 'text_only', accepts: { text: true, photo: false } });
		expect(code({ backends: byId(up('nvidia'), up('pollinations')) })).toBe('busy');
	});
});

describe('freeForgeStatus: what the last hour shows', () => {
	const backends = byId(up('huggingface'), up('nvidia'));
	const cause = (stage, name, count) => ({ stage, cause: name, count });

	it('says busy when most requests waited in line (production, 2026-12-25)', () => {
		const pre_job = hour({ accepted: 22, jobs_created: 16, queued_places: 21, by_cause: [cause('reference', 'line_expired', 3), cause('submit', 'no_engine_in_region', 2), cause('access', 'needs_key', 1)] });
		expect(code({ backends, pre_job })).toBe('busy');
	});

	it('says failing when a quarter of requests died at the engines, or finished jobs fail', () => {
		expect(code({ backends, pre_job: hour({ jobs_created: 15, by_cause: [cause('submit', 'all_lanes_failed', 5)] }) })).toBe('failing');
		expect(code({ backends, pre_job: hour({ lane_success_rate: 0.7 }) })).toBe('failing');
	});

	it('does not blame the engines for a missing key, a bad prompt or a region', () => {
		const by_cause = [cause('access', 'needs_key', 9), cause('input', 'invalid_prompt', 3), cause('submit', 'no_engine_in_region', 5)];
		expect(code({ backends, pre_job: hour({ jobs_created: 3, by_cause }) })).toBe('ready');
	});

	it('is down when probes are green but nothing got through', () => {
		expect(code({ backends, pre_job: hour({ jobs_created: 0, lane_success_rate: null, by_cause: [cause('submit', 'all_lanes_failed', 20)] }) })).toBe('down');
		expect(code({ backends, pre_job: hour({ lane_success_rate: 0 }) })).toBe('down');
	});

	it('reads nothing into a handful of requests, and never lifts a lane that is out', () => {
		expect(code({ backends, pre_job: hour({ accepted: 4, jobs_created: 0, by_cause: [cause('submit', 'all_lanes_failed', 4)] }) })).toBe('ready');
		expect(code({ backends: byId(down('huggingface')), pre_job: hour() })).toBe('down');
	});
});

describe('GET /api/forge?status=1', () => {
	const call = async (url) => {
		const res = { statusCode: 200, headers: {}, body: null, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, end(b) { this.body = b ? JSON.parse(b) : null; } };
		await handler({ method: 'GET', url, headers: {}, on() {} }, res);
		return res;
	};

	it('answers with the free block alone, edge cached like ?health', async () => {
		const free = freeForgeStatus({ backends: byId(up('huggingface')) });
		health.payload = { status: 'degraded', backends: {}, free };
		const res = await call('/api/forge?status=1');
		expect(res.statusCode).toBe(200);
		expect(res.body).toEqual(free);
		expect(res.headers['cache-control']).toBe('public, max-age=15, s-maxage=30, stale-while-revalidate=120');
	});
});
