// The daily Forge smoke run (api/cron/forge-smoke.js) and its outcome rules
// (api/_lib/forge-smoke-outcome.js), on fixed inputs.
//
// On 2026-11-26 text prompts were failing at the reference-image step and the
// smoke run raised no alarm: a request whose reference ladder failed fell
// through to NVIDIA's native text-to-mesh lane, answered 200 with a real GLB,
// and the run counted that as a pass. These tests pin the run to the user's
// front door and to four distinct outcomes: passed, passed on a fallback (named),
// throttled (recorded, never a failure), and failed (step, provider, response).

import { test, expect, describe, afterEach, vi } from 'vitest';
import { runGeneration, runPhotoLeg, runEditLeg, slotFor, SMOKE_BACKGROUND_HEADER } from '../../api/cron/forge-smoke.js';
import {
	rungOfModel,
	classifySubmit,
	smokeAlertDecision,
	rotationLegFor,
	crashedRunRecord,
	ladderProvidersFrom,
	attachLadderProviders,
	LAST_FALLBACK_RUNGS,
	THROTTLE_ALERT_AFTER,
} from '../../api/_lib/forge-smoke-outcome.js';

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	vi.restoreAllMocks();
});

const ORIGIN = 'https://three.ws';
const PROGRESS_ID = 'smoke_fixed_trace_0001';
const GLTF_MAGIC = new TextEncoder().encode('glTF');

function response(status, body, headers = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
		json: async () => body,
		arrayBuffer: async () => GLTF_MAGIC.buffer,
	};
}

// Routes the smoke run's requests the way production answers them: the submit,
// its progress crumbs, the job poll, the GLB bytes and the remesh tool.
function stubSite({ submit, crumbs = [], polls = [], remesh = null, remeshPolls = [] }) {
	const calls = [];
	let poll = 0;
	let remeshPoll = 0;
	globalThis.fetch = vi.fn(async (url, options = {}) => {
		const u = String(url);
		calls.push({ url: u, options });
		if (u.endsWith('.glb')) return response(200, {});
		if (u === `${ORIGIN}/api/forge` && options.method === 'POST') return response(submit.status, submit.body, submit.headers);
		if (u.startsWith(`${ORIGIN}/api/forge?progress=`)) return response(200, { progress: crumbs });
		if (u.startsWith(`${ORIGIN}/api/forge?job=`)) return response(200, polls[Math.min(poll++, polls.length - 1)]);
		if (u === `${ORIGIN}/api/forge-remesh` && options.method === 'POST') return response(remesh.status, remesh.body, remesh.headers);
		if (u.startsWith(`${ORIGIN}/api/forge-remesh?job=`)) return response(200, remeshPolls[Math.min(remeshPoll++, remeshPolls.length - 1)]);
		throw new Error(`unexpected request ${u}`);
	});
	return calls;
}

const fastPolls = { pollIntervalMs: 1 };

describe('a reference-image failure is a failed run with the step named', () => {
	test('a 502 after the director pass fails at the reference step', async () => {
		stubSite({
			submit: { status: 502, body: { error: 'generation_failed', message: 'Generation failed. Try again.', ref: 'abc123' } },
			crumbs: [{ stage: 'directed', direction: 'skipped' }],
		});

		const run = await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });

		expect(run.outcome).toBe('failed');
		expect(run.ok).toBe(false);
		expect(run.step).toBe('reference');
		expect(run.response).toMatchObject({ status: 502, error: 'generation_failed', ref: 'abc123' });
	});

	// The 2026-11-26 failure exactly: the ladder failed, the request fell through
	// to NVIDIA's native text-to-mesh lane and came back 200 with a real GLB.
	test('a 200 that skipped the reference image fails at the reference step', async () => {
		stubSite({
			submit: {
				status: 200,
				body: { job_id: null, status: 'done', backend: 'nvidia', text_to_image_model: null, glb_url: 'https://three.ws/cdn/forge/nvidia/x.glb' },
			},
		});

		const run = await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });

		expect(run.outcome).toBe('failed');
		expect(run.step).toBe('reference');
		expect(run.provider).toBe('nvidia');
		expect(run.reason).toMatch(/no reference image/i);
	});

	test('the failure names every image provider that refused, from the health ladder', () => {
		const health = {
			image_ladder: [
				{ rung: 'vertex', configured: true, state: 'open', last_failure_class: 'billing', last_failure_status: 403, last_failure_detail: 'vertex returned 403' },
				{ rung: 'nim', configured: true, state: 'half_open', last_failure_class: 'timeout', last_failure_status: null, last_failure_detail: 'nim flux timed out' },
				{ rung: 'hf:fal-ai', configured: true, state: 'closed', last_failure_class: null },
				{ rung: 'replicate', configured: false, state: 'closed' },
			],
		};
		expect(ladderProvidersFrom(health)).toEqual([
			{ rung: 'vertex', state: 'open', failure: 'billing', status: 403, detail: 'vertex returned 403' },
			{ rung: 'nim', state: 'half_open', failure: 'timeout', status: null, detail: 'nim flux timed out' },
		]);
		const run = attachLadderProviders(
			{ outcome: 'failed', step: 'reference', provider: null, reason: 'x' },
			health,
		);
		expect(run.provider).toBe('vertex, nim');
		expect(run.providers).toHaveLength(2);
		// Any other step keeps its own provider.
		expect(attachLadderProviders({ outcome: 'failed', step: 'reconstruct', provider: 'trellis_selfhost' }, health).provider).toBe('trellis_selfhost');
	});
});

describe('a pass on the last fallback raises an alert', () => {
	test('the keyless rung serving the reference is a named last-fallback pass', async () => {
		stubSite({
			submit: {
				status: 200,
				body: { job_id: 'job-1', creation_id: 'c-1', status: 'queued', backend: 'trellis_selfhost', text_to_image_model: 'pollinations/flux', direction: 'directed' },
			},
			polls: [{ status: 'processing' }, { status: 'done', glb_url: 'https://three.ws/cdn/forge/selfhost/y.glb', backend: 'trellis_selfhost' }],
		});

		const run = await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });

		expect(run.outcome).toBe('passed_fallback');
		expect(run.ok).toBe(true);
		expect(run.rung).toBe('pollinations');
		expect(run.last_fallback).toBe(true);
		expect(run.fallbacks).toContain('reference image from pollinations (pollinations/flux)');
		expect(run.creation_id).toBe('c-1');

		const alerts = smokeAlertDecision(run, []);
		expect(alerts).toHaveLength(1);
		expect(alerts[0].title).toMatch(/last fallback/i);
		expect(alerts[0].message).toContain('pollinations');
		expect(alerts[0].signature).toBe('forge-smoke:text:last-fallback');
	});

	test('every rung from the keyless one down counts as the last fallback', () => {
		expect(LAST_FALLBACK_RUNGS).toEqual(['pollinations', 'replicate', 'selfhost']);
		expect(rungOfModel('vertex-ai/gemini-2.5-flash-image')).toBe('vertex');
		expect(rungOfModel('vertex-reference')).toBe('vertex');
		expect(rungOfModel('xai/grok-2-image')).toBe('xai');
		expect(rungOfModel('black-forest-labs/flux.2-klein-4b')).toBe('nim');
		expect(rungOfModel('hf/fal-ai/flux-schnell')).toBe('hf:fal-ai');
		expect(rungOfModel('hf/wavespeed/flux-schnell')).toBe('hf:wavespeed');
		expect(rungOfModel('pollinations/flux')).toBe('pollinations');
		expect(rungOfModel('black-forest-labs/flux-schnell')).toBe('replicate');
		expect(rungOfModel('selfhost/sana-sprint-1.6b')).toBe('selfhost');
		expect(rungOfModel('someone/new-model')).toBe('replicate');
		expect(rungOfModel('ByteDance/SDXL-Lightning')).toBe('livepeer');
		expect(rungOfModel('flux')).toBe('unrecognised');
		expect(rungOfModel(null)).toBeNull();
	});

	test('a middle rung is a named fallback that does not page anyone', () => {
		const run = classifySubmit({
			leg: 'text',
			status: 200,
			body: { job_id: 'j', backend: 'trellis_selfhost', text_to_image_model: 'hf/fal-ai/flux-schnell', direction: 'directed' },
		});
		expect(run.settled).toBe(false);
		expect(run.partial.rung).toBe('hf:fal-ai');
		expect(run.partial.last_fallback).toBe(false);
		const passed = { leg: 'text', outcome: 'passed_fallback', ok: true, ...run.partial };
		expect(smokeAlertDecision(passed, [])).toEqual([]);
	});

	test('a skipped director pass is a named fallback', () => {
		const run = classifySubmit({
			leg: 'text',
			status: 200,
			body: { job_id: 'j', backend: 'trellis_selfhost', text_to_image_model: 'vertex-ai/gemini-2.5-flash-image', direction: 'skipped' },
		});
		expect(run.partial.fallbacks).toEqual(['prompt direction skipped (the chat model chain did not answer)']);
	});

	test('the primary rung with a directed prompt is a clean pass', async () => {
		stubSite({
			submit: {
				status: 200,
				body: { job_id: null, status: 'done', backend: 'trellis_selfhost', text_to_image_model: 'vertex-ai/gemini-2.5-flash-image', direction: 'directed', glb_url: 'https://three.ws/cdn/forge/a.glb' },
			},
		});
		const run = await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });
		expect(run.outcome).toBe('passed');
		expect(run.fallbacks).toEqual([]);
		expect(smokeAlertDecision(run, [])).toEqual([]);
	});
});

describe('throttled is recorded, never a failure, and never retried early', () => {
	test('a provider-busy 429 is throttled with the stated wait', async () => {
		const calls = stubSite({
			submit: { status: 429, body: { error: 'rate_limited', limit: 'provider_busy', retry_after: 45 }, headers: { 'retry-after': '45' } },
		});
		const run = await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });
		expect(run.outcome).toBe('throttled');
		expect(run.ok).toBe(true);
		expect(run.retry_after).toBe(45);
		// One submit, no retry inside the stated wait.
		expect(calls.filter((c) => c.options.method === 'POST')).toHaveLength(1);
		expect(smokeAlertDecision(run, [])).toEqual([]);
	});

	test('yielding to people in the waiting line is throttled', () => {
		const yielded = classifySubmit({ leg: 'text', status: 503, body: { error: 'forge_yielding', retry_after: 30 } });
		expect(yielded.record).toMatchObject({ outcome: 'throttled', retry_after: 30 });
		const full = classifySubmit({ leg: 'text', status: 503, body: { error: 'forge_full' } });
		expect(full.record.outcome).toBe('throttled');
		const queued = classifySubmit({ leg: 'text', status: 429, body: { error: 'forge_queued', queued: true, retry_after: 12 } });
		expect(queued.record).toMatchObject({ outcome: 'throttled', retry_after: 12 });
	});

	test('the same leg throttled several runs in a row pages a human', () => {
		const run = { leg: 'text', outcome: 'throttled', ok: true, retry_after: 45 };
		const history = Array.from({ length: THROTTLE_ALERT_AFTER - 1 }, () => ({ leg: 'text', outcome: 'throttled' }));
		const alerts = smokeAlertDecision(run, history);
		expect(alerts).toHaveLength(1);
		expect(alerts[0].title).toMatch(/throttled/i);
		// A pass in between resets the streak; another leg never counts.
		expect(smokeAlertDecision(run, [{ leg: 'text', outcome: 'throttled' }, { leg: 'text', outcome: 'passed' }, { leg: 'text', outcome: 'throttled' }])).toEqual([]);
		expect(smokeAlertDecision(run, [{ leg: 'photo', outcome: 'throttled' }, { leg: 'photo', outcome: 'throttled' }])).toEqual([]);
	});
});

describe('failed runs and recovery', () => {
	test('a failure pages with the step, provider and response', () => {
		const run = { leg: 'text', outcome: 'failed', ok: false, step: 'reconstruct', provider: 'trellis_selfhost', response: { status: 200, error: 'worker returned 500' }, reason: 'job failed: worker returned 500' };
		const [alert] = smokeAlertDecision(run, []);
		expect(alert.title).toBe('FORGE SMOKE FAILED: text leg at the reconstruct step');
		expect(alert.message).toContain('trellis_selfhost');
		expect(alert.message).toContain('worker returned 500');
		expect(alert.signature).toBe('forge-smoke:text:failed');
	});

	test('the first good run after a failure announces recovery once', () => {
		const run = { leg: 'text', outcome: 'passed', ok: true };
		const alerts = smokeAlertDecision(run, [{ leg: 'text', outcome: 'failed', step: 'reference' }], { now: 1_700_000_000_000 });
		expect(alerts).toHaveLength(1);
		expect(alerts[0].title).toMatch(/RECOVERED/);
		expect(smokeAlertDecision(run, [{ leg: 'text', outcome: 'passed' }])).toEqual([]);
		// A throttled run in between does not hide the earlier failure.
		expect(smokeAlertDecision(run, [{ leg: 'text', outcome: 'throttled' }, { leg: 'text', outcome: 'failed' }])).toHaveLength(1);
	});

	test('a run that never finished is reported as failed at the crash step', () => {
		const marker = { leg: 'photo', run_id: 'r-9', started_at: 1_700_000_000_000 };
		const record = crashedRunRecord(marker, 1_700_000_400_000);
		expect(record).toMatchObject({ leg: 'photo', run_id: 'r-9', outcome: 'failed', ok: false, step: 'crash' });
		expect(record.reason).toMatch(/never finished/);
		const [alert] = smokeAlertDecision(record, []);
		expect(alert.title).toBe('FORGE SMOKE FAILED: photo leg at the crash step');
	});
});

describe('the run walks the front door as a background platform job', () => {
	test('the text submit is a draft text prompt with a progress trace and the smoke header', async () => {
		const prev = process.env.CRON_SECRET;
		process.env.CRON_SECRET = 'smoke-secret';
		try {
			const calls = stubSite({
				submit: { status: 200, body: { job_id: null, status: 'done', backend: 'trellis_selfhost', text_to_image_model: 'pollinations/flux', glb_url: 'https://three.ws/cdn/forge/a.glb' } },
			});
			await runGeneration(ORIGIN, { progressId: PROGRESS_ID, ...fastPolls });
			const submit = calls.find((c) => c.url === `${ORIGIN}/api/forge`);
			expect(submit.options.headers).toMatchObject({ 'x-forge-seed': 'smoke-secret', 'x-forge-on-behalf': '1', 'x-forge-background': SMOKE_BACKGROUND_HEADER });
			const body = JSON.parse(submit.options.body);
			expect(body).toMatchObject({ tier: 'draft', force_regenerate: true, progress_id: PROGRESS_ID });
			expect(body.image_url).toBeUndefined();
			expect(body.backend).toBeUndefined();
		} finally {
			if (prev === undefined) delete process.env.CRON_SECRET;
			else process.env.CRON_SECRET = prev;
		}
	});
});

describe('the rotating photo and editing legs', () => {
	test('the one cron entry fires the text slot in the morning and the rotate slot in the evening', () => {
		expect(slotFor('/api/cron/forge-smoke', new Date('2026-12-08T09:30:00Z'))).toBe('text');
		expect(slotFor('/api/cron/forge-smoke', new Date('2026-12-08T21:30:00Z'))).toBe('rotate');
		expect(slotFor('/api/cron/forge-smoke?leg=rotate', new Date('2026-12-08T09:30:00Z'))).toBe('rotate');
		expect(slotFor('/api/cron/forge-smoke?leg=text', new Date('2026-12-08T21:30:00Z'))).toBe('text');
		expect(slotFor('/api/cron/forge-smoke?leg=nonsense', new Date('2026-12-08T09:30:00Z'))).toBe('text');
	});

	test('the legs alternate by UTC day', () => {
		const a = rotationLegFor(new Date('2026-12-08T21:30:00Z'));
		const b = rotationLegFor(new Date('2026-12-09T21:30:00Z'));
		expect(new Set([a, b])).toEqual(new Set(['photo', 'edit']));
		expect(rotationLegFor(new Date('2026-12-10T00:00:01Z'))).toBe(a);
	});

	test('the photo leg reconstructs the reference image the text leg made', async () => {
		const calls = stubSite({
			submit: { status: 200, body: { job_id: 'p-1', creation_id: 'c-2', status: 'queued', backend: 'trellis_selfhost' } },
			polls: [{ status: 'done', glb_url: 'https://three.ws/cdn/forge/p.glb', backend: 'trellis_selfhost' }],
		});
		const run = await runPhotoLeg(ORIGIN, { imageUrl: 'https://three.ws/cdn/forge/previews/ref.png', ...fastPolls });
		expect(run).toMatchObject({ leg: 'photo', outcome: 'passed', ok: true, backend: 'trellis_selfhost', creation_id: 'c-2' });
		const body = JSON.parse(calls.find((c) => c.url === `${ORIGIN}/api/forge`).options.body);
		expect(body).toMatchObject({ image_url: 'https://three.ws/cdn/forge/previews/ref.png', tier: 'draft', force_regenerate: true });
		expect(body.prompt).toBeUndefined();
	});

	test('the photo leg reports a failed job at the reconstruct step', async () => {
		stubSite({
			submit: { status: 200, body: { job_id: 'p-2', status: 'queued', backend: 'trellis_selfhost' } },
			polls: [{ status: 'failed', error: 'worker returned 500', backend: 'trellis_selfhost' }],
		});
		const run = await runPhotoLeg(ORIGIN, { imageUrl: 'https://three.ws/cdn/forge/previews/ref.png', ...fastPolls });
		expect(run).toMatchObject({ outcome: 'failed', step: 'reconstruct', provider: 'trellis_selfhost' });
		expect(run.response).toMatchObject({ error: 'worker returned 500' });
	});

	test('the editing leg simplifies a model and verifies the result', async () => {
		const calls = stubSite({
			submit: { status: 500, body: {} },
			remesh: { status: 200, body: { job_id: 'opt_' + 'a'.repeat(40), status: 'done', noop: false, result_url: 'https://three.ws/cdn/forge/optimized/x.glb', face_count: 4000 } },
		});
		const run = await runEditLeg(ORIGIN, { meshUrl: 'https://three.ws/cdn/forge/a.glb', ...fastPolls });
		expect(run).toMatchObject({ leg: 'edit', outcome: 'passed', ok: true, tool: 'simplify', job_id: 'opt_' + 'a'.repeat(40) });
		const body = JSON.parse(calls.find((c) => c.url === `${ORIGIN}/api/forge-remesh`).options.body);
		expect(body).toMatchObject({ mesh_url: 'https://three.ws/cdn/forge/a.glb', operation: 'simplify' });
	});

	test('the editing leg reports a tool limit as throttled and an error as failed', async () => {
		stubSite({ submit: { status: 500, body: {} }, remesh: { status: 429, body: { error: 'rate_limited', limit: 'tool_hourly', retry_after: 600 } } });
		const throttled = await runEditLeg(ORIGIN, { meshUrl: 'https://three.ws/cdn/forge/a.glb', ...fastPolls });
		expect(throttled).toMatchObject({ outcome: 'throttled', retry_after: 600 });

		stubSite({ submit: { status: 500, body: {} }, remesh: { status: 503, body: { error: 'unconfigured', message: 'Mesh processing is not configured.' } } });
		const failed = await runEditLeg(ORIGIN, { meshUrl: 'https://three.ws/cdn/forge/a.glb', ...fastPolls });
		expect(failed).toMatchObject({ outcome: 'failed', step: 'tool', provider: 'forge-remesh' });
		expect(failed.response).toMatchObject({ status: 503, error: 'unconfigured' });
	});
});
