// The Workbench "Remove Background" step (src/workbench/runner.js over
// /api/forge-rembg) is an improvement to the photo, never a gate on the model.
// When the removal service is unconfigured, down, refuses the photo's mask or
// runs slow, the run carries on with the original photo, says so on the node,
// and still reaches Generate within a bounded wait. The step reports state
// 'fallback' (not 'skipped', which the run log strikes through for nodes that
// are switched off) so the reason stays readable.
//
// Only the network boundary (fetch) is stubbed; the runner and the API client
// are the real modules.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runWorkflow } from '../src/workbench/runner.js';
import { REMBG_MAX_WAIT_MS } from '../src/workbench/api.js';
import { defaultParams } from '../src/workbench/workflows.js';

const PHOTO = 'https://cdn.three.ws/uploads/chair.jpg';
const CUTOUT = 'https://storage.googleapis.com/bucket/rembg/job.png';
const GLB = 'https://cdn.three.ws/forge/model.glb';

function flow() {
	const types = ['image', 'rembg', 'generate', 'output'];
	const nodes = types.map((type, i) => ({ id: `${type}-${i}`, type, x: 0, y: 0, enabled: true, params: defaultParams(type) }));
	return { name: 'Cut out, then 3D', nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) };
}

const viewport = { loadGLB: vi.fn(async () => {}) };

function reply(status, body) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** A fetch that answers the forge endpoints; `rembg` decides what removal does. */
function installFetch(rembg) {
	const generated = [];
	globalThis.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		if (u === '/api/forge-rembg' && init.method === 'POST') return rembg.start();
		if (u.startsWith('/api/forge-rembg?job=')) return rembg.poll();
		if (u === '/api/forge' && init.method === 'POST') {
			generated.push(JSON.parse(init.body));
			return reply(200, { status: 'done', glb_url: GLB, backend: 'trellis_selfhost' });
		}
		throw new Error(`unexpected fetch ${init.method || 'GET'} ${u}`);
	});
	return generated;
}

async function run() {
	const steps = [];
	const out = await runWorkflow(flow(), { viewport, source: { url: PHOTO }, onStep: (s) => steps.push(s) });
	return { out, steps, rembgStep: steps.filter((s) => s.nodeId === 'rembg-1').at(-1) };
}

let realFetch;
beforeEach(() => {
	realFetch = globalThis.fetch;
	viewport.loadGLB.mockClear();
});
afterEach(() => {
	globalThis.fetch = realFetch;
	vi.useRealTimers();
});

describe('Workbench background removal never dead-ends a generation', () => {
	it('sends the cut-out to Generate when removal works', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
		const generated = installFetch({
			start: () => reply(202, { job_id: 'job_abcdefghijklmnopqrstuvwxyz', status: 'queued' }),
			poll: () => reply(200, { status: 'done', result_url: CUTOUT }),
		});
		const { out, rembgStep } = await run();
		expect(generated[0].image_urls).toEqual([CUTOUT]);
		expect(rembgStep.state).toBe('done');
		expect(out.glbUrl).toBe(GLB);
	});

	it('generates from the original photo when the removal service is not configured', async () => {
		const generated = installFetch({
			start: () => reply(503, { error: 'unconfigured', message: 'Background removal is not configured.' }),
			poll: () => {
				throw new Error('never polled');
			},
		});
		const { out, rembgStep } = await run();
		expect(generated).toHaveLength(1);
		expect(generated[0].image_urls).toEqual([PHOTO]);
		expect(rembgStep.state).toBe('fallback');
		expect(rembgStep.text).toMatch(/original photo/i);
		expect(out.glbUrl).toBe(GLB);
	});

	it('generates from the original photo when the removal job fails (an empty or whole-frame mask)', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
		const generated = installFetch({
			start: () => reply(202, { job_id: 'job_abcdefghijklmnopqrstuvwxyz', status: 'queued' }),
			poll: () => reply(200, { status: 'failed', error: 'background removal found no subject; use the original photo' }),
		});
		const { out, rembgStep } = await run();
		expect(generated[0].image_urls).toEqual([PHOTO]);
		expect(rembgStep.state).toBe('fallback');
		expect(rembgStep.text).toMatch(/no subject/);
		expect(out.glbUrl).toBe(GLB);
	});

	it('generates from the original photo when the network drops during removal', async () => {
		const generated = installFetch({
			start: () => Promise.reject(new TypeError('Failed to fetch')),
			poll: () => {
				throw new Error('never polled');
			},
		});
		const { rembgStep } = await run();
		expect(generated[0].image_urls).toEqual([PHOTO]);
		expect(rembgStep.state).toBe('fallback');
	});

	it('stops waiting on a slow or cold removal within the bound, then generates from the original', async () => {
		vi.useFakeTimers();
		const generated = installFetch({
			start: () => reply(202, { job_id: 'job_abcdefghijklmnopqrstuvwxyz', status: 'queued' }),
			poll: () => reply(200, { status: 'running' }),
		});
		const started = performance.now();
		const pending = run();
		await vi.advanceTimersByTimeAsync(REMBG_MAX_WAIT_MS + 5_000);
		const { out, rembgStep } = await pending;
		expect(performance.now() - started).toBeLessThanOrEqual(REMBG_MAX_WAIT_MS + 5_000);
		expect(generated[0].image_urls).toEqual([PHOTO]);
		expect(rembgStep.state).toBe('fallback');
		expect(rembgStep.text).toMatch(/too long/i);
		expect(out.glbUrl).toBe(GLB);
	});

	it('keeps the bound short next to the 12 minutes a generation may take', () => {
		expect(REMBG_MAX_WAIT_MS).toBeGreaterThanOrEqual(30_000);
		expect(REMBG_MAX_WAIT_MS).toBeLessThanOrEqual(120_000);
	});

	it('still stops the run when the visitor cancels during removal', async () => {
		installFetch({
			start: () => reply(202, { job_id: 'job_abcdefghijklmnopqrstuvwxyz', status: 'queued' }),
			poll: () => reply(200, { status: 'running' }),
		});
		const ctl = new AbortController();
		const pending = runWorkflow(flow(), { viewport, source: { url: PHOTO }, signal: ctl.signal, onStep: () => {} });
		await new Promise((r) => setTimeout(r, 20));
		ctl.abort();
		await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
	});
});
