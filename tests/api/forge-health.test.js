// /api/forge?health — the live backend probe behind the catalog.
//
// The catalog's `configured` flag only proves an env var exists; two prod
// outages (a Replicate account throttle, a misrouted Hunyuan3D worker) hid
// behind it. These tests pin the probe's verdict for each upstream response
// so the health surface can never drift back to "green because env-present".

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { probeForgeHealth, resetForgeHealthCache } from '../../api/_lib/forge-health.js';
import { BACKENDS } from '../../api/_lib/forge-tiers.js';
import { paidLaneDown, REPLICATE_PAID_COOLDOWN_KEY } from '../../api/_lib/forge-capacity.js';
import { clearProviderCooldown } from '../../api/_lib/provider-health.js';

const ENV_VARS = [
	'NVIDIA_API_KEY',
	'HF_TOKEN',
	'REPLICATE_API_TOKEN',
	'GCP_HUNYUAN3D_URL',
	'GCP_TRIPOSG_URL',
	'GCP_RECONSTRUCTION_URL',
	'GCP_RECONSTRUCTION_KEY',
	'GCP_REMESH_URL',
	'GCP_STYLIZE_URL',
	'GCP_SEGMENT_URL',
	'GCP_REMBG_URL',
	'GCP_TEXT2MOTION_URL',
	'GCP_UNIRIG_URL',
	'GCP_TEXTURE_URL',
	'MODEL_LATO2_URL',
	'UPSTASH_REDIS_REST_URL',
	'UPSTASH_REDIS_REST_TOKEN',
	'three_KV_REST_API_URL',
	'three_KV_REST_API_TOKEN',
	'KV_REST_API_URL',
	'KV_REST_API_TOKEN',
	// The host shell can leak a real OpenAI key into the suite (workspaces and
	// CI both carry one); the health probe treats any present key as a
	// configured backend and would probe api.openai.com, breaking the
	// nothing-configured assertions. Scrub it with the rest.
	'OPENAI_API_KEY',
];
const savedEnv = {};
let savedFetch;

// One mock upstream per probe URL; anything unrouted fails the test loudly.
// world.three.ws is probed unconditionally (no credential gates it), so it is
// always routed healthy here — per-backend tests stay focused on their upstream.
function mockUpstreams(routes) {
	global.fetch = vi.fn(async (url) => {
		if (String(url).includes('world.three.ws')) {
			return new Response(JSON.stringify({ protected: true, blueprints: [] }), { status: 200 });
		}
		for (const [match, status] of routes) {
			if (String(url).includes(match)) return new Response('{}', { status });
		}
		throw new Error(`unrouted probe fetch: ${url}`);
	});
}

// Replicate's two answers: the credit gate (flux-schnell), then the TRELLIS version.
function mockReplicate({ gate, trellis, posts = [] }) {
	global.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		if (u.includes('world.three.ws')) return new Response(JSON.stringify({ protected: true, blueprints: [] }), { status: 200 });
		if (init.method === 'POST') posts.push(JSON.parse(init.body));
		if (u.includes('/flux-schnell/predictions')) return new Response('{}', { status: gate });
		if (u.endsWith('/models/firtoz/trellis')) return new Response(JSON.stringify({ latest_version: { id: 'trellis-v1' } }), { status: 200 });
		if (u.endsWith('/v1/predictions')) return new Response('{}', { status: trellis });
		throw new Error(`unrouted probe fetch: ${url}`);
	});
}

// The world is the only always-on probe; these helpers assert that no
// credentialed *backend* upstream was hit when nothing is configured.
const backendProbes = () =>
	global.fetch.mock.calls.map((c) => String(c[0])).filter((u) => !u.includes('world.three.ws'));

// A component that tips the overall verdict must say so in `reasons`, with the
// status it contributes. Most suites here configure no 3D lane, so the overall
// status itself is 'down' ("no lane can take a job"); the per-component claim
// is what these tests pin.
function expectReason(health, component, status = 'degraded') {
	expect(health.status).not.toBe('ok');
	expect(health.reasons).toContainEqual(expect.objectContaining({ component, status }));
}

beforeEach(async () => {
	for (const v of ENV_VARS) {
		savedEnv[v] = process.env[v];
		delete process.env[v];
	}
	savedFetch = global.fetch;
	resetForgeHealthCache();
	// A 402 in one test marks the paid account dry for the next.
	await Promise.all([REPLICATE_PAID_COOLDOWN_KEY, 'forge-lane:trellis'].map((k) => clearProviderCooldown(k)));
});

afterEach(() => {
	for (const v of ENV_VARS) {
		if (savedEnv[v] === undefined) delete process.env[v];
		else process.env[v] = savedEnv[v];
	}
	global.fetch = savedFetch;
	resetForgeHealthCache();
});

describe('forge-health — per-backend verdicts', () => {
	it('reports every backend in the registry, with BYOK lanes marked byok', async () => {
		mockUpstreams([]);
		const health = await probeForgeHealth();
		// Coverage is derived from the registry so a newly added backend can never
		// be silently absent from the health report.
		expect(Object.keys(health.backends).sort()).toEqual(Object.keys(BACKENDS).sort());
		expect(health.backends.meshy.status).toBe('byok');
		expect(health.backends.tripo.status).toBe('byok');
		// No platform env at all → no credentialed backend probe fired.
		expect(backendProbes()).toEqual([]);
	});

	it('marks unset platform lanes unconfigured', async () => {
		mockUpstreams([]);
		const health = await probeForgeHealth();
		expect(health.backends.nvidia.status).toBe('unconfigured');
		expect(health.backends.huggingface.status).toBe('unconfigured');
		expect(health.backends.trellis.status).toBe('unconfigured');
		expect(health.backends.hunyuan3d.status).toBe('unconfigured');
	});

	it('hunyuan3d stays unconfigured on the avatar pipeline env alone', async () => {
		process.env.GCP_RECONSTRUCTION_URL = 'https://avatar-reconstruction.example.run.app';
		process.env.GCP_RECONSTRUCTION_KEY = 'secret';
		mockUpstreams([]);
		const health = await probeForgeHealth();
		expect(health.backends.hunyuan3d.status).toBe('unconfigured');
		expect(backendProbes()).toEqual([]);
	});

	it('passes Replicate when the invalid-version probe is rejected after auth (422)', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockUpstreams([['api.replicate.com', 422]]);
		const health = await probeForgeHealth();
		expect(health.backends.trellis.status).toBe('ok');
	});

	// A funded account since 2026-12-28: the empty flux-schnell input answers 500.
	// Read as down, it kept a topped-up account out of rotation for good.
	it('passes a funded Replicate account whose credit gate answers 500, and clears its credit trip', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockUpstreams([['api.replicate.com', 402]]);
		expect((await probeForgeHealth()).backends.trellis.status).toBe('down');
		expect(await paidLaneDown()).toBe(true);
		resetForgeHealthCache();
		const posts = [];
		mockReplicate({ gate: 500, trellis: 422, posts });
		const health = await probeForgeHealth();
		expect(health.backends.trellis.status).toBe('ok');
		expect(await paidLaneDown()).toBe(false);
		// Neither question can start a run: both carry an empty input.
		expect(posts.map((p) => p.input)).toEqual([{}, {}]);
		expect(posts[1].version).toBe('trellis-v1');
	});

	it('still reports Replicate down when both questions fail, or the second one names the credit', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockReplicate({ gate: 500, trellis: 503 });
		expect((await probeForgeHealth()).backends.trellis).toMatchObject({ status: 'down', http_status: 503 });
		expect(await paidLaneDown()).toBe(false);
		resetForgeHealthCache();
		mockReplicate({ gate: 500, trellis: 402 });
		expect((await probeForgeHealth()).backends.trellis).toMatchObject({ status: 'down', http_status: 402 });
		expect(await paidLaneDown()).toBe(true);
	});

	it('never asks the second question of an account refused for credit', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		const posts = [];
		mockReplicate({ gate: 402, trellis: 422, posts });
		expect((await probeForgeHealth()).backends.trellis).toMatchObject({ status: 'down', http_status: 402 });
		expect(posts).toHaveLength(1);
	});

	it('flags a throttled Replicate account as degraded (429)', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockUpstreams([['api.replicate.com', 429]]);
		const health = await probeForgeHealth();
		expect(health.backends.trellis.status).toBe('degraded');
		expect(health.backends.trellis.message).toMatch(/throttling/i);
		expect(health.status).toBe('degraded');
	});

	it('flags a billing failure as down (402) and a bad token as down (401)', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockUpstreams([['api.replicate.com', 402]]);
		expect((await probeForgeHealth()).backends.trellis.status).toBe('down');
		resetForgeHealthCache();
		mockUpstreams([['api.replicate.com', 401]]);
		expect((await probeForgeHealth()).backends.trellis.status).toBe('down');
	});

	it('passes NVIDIA when the synthetic status id 404s under a live key', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-test';
		mockUpstreams([['api.nvcf.nvidia.com', 404]]);
		const health = await probeForgeHealth();
		expect(health.backends.nvidia.status).toBe('ok');
	});

	it('fails NVIDIA when the key is rejected (401)', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-bad';
		mockUpstreams([['api.nvcf.nvidia.com', 401]]);
		const health = await probeForgeHealth();
		expect(health.backends.nvidia.status).toBe('down');
	});

	it('passes HuggingFace when whoami authenticates the token (200)', async () => {
		process.env.HF_TOKEN = 'hf_test';
		mockUpstreams([['huggingface.co', 200]]);
		const health = await probeForgeHealth();
		expect(health.backends.huggingface.status).toBe('ok');
	});

	it('fails HuggingFace on a rejected token (401) and degrades on rate-limit (429)', async () => {
		process.env.HF_TOKEN = 'hf_bad';
		mockUpstreams([['huggingface.co', 401]]);
		expect((await probeForgeHealth()).backends.huggingface.status).toBe('down');
		resetForgeHealthCache();
		mockUpstreams([['huggingface.co', 429]]);
		expect((await probeForgeHealth()).backends.huggingface.status).toBe('degraded');
	});

	it('reports HuggingFace down while a chain-wide Space failure has the lane paused', async () => {
		// whoami only proves the token; the Spaces fail on their own. The real
		// generation path pauses the lane after every Space failed, and the report
		// must say so, or the engine picker keeps offering a dead lane.
		const { markLaneUnhealthy, laneCooldownKey } = await import('../../api/_lib/forge-lane-health.js');
		const { clearProviderCooldown } = await import('../../api/_lib/provider-health.js');
		process.env.HF_TOKEN = 'hf_test';
		mockUpstreams([['huggingface.co', 200]]);
		try {
			await markLaneUnhealthy('huggingface', 300);
			const health = await probeForgeHealth({ force: true });
			expect(health.backends.huggingface.status).toBe('down');
			expect(health.backends.huggingface.message).toMatch(/paused/);
		} finally {
			await clearProviderCooldown(laneCooldownKey('huggingface'));
		}
		const healed = await probeForgeHealth({ force: true });
		expect(healed.backends.huggingface.status).toBe('ok');
	});

	it('never probes HuggingFace when HF_TOKEN is unset', async () => {
		mockUpstreams([]);
		const health = await probeForgeHealth();
		expect(health.backends.huggingface.status).toBe('unconfigured');
		expect(backendProbes()).toEqual([]);
	});

	it('probes a deployed Hunyuan3D worker and reports 5xx as down', async () => {
		process.env.GCP_HUNYUAN3D_URL = 'https://hunyuan3d.example.run.app';
		process.env.GCP_RECONSTRUCTION_KEY = 'secret';
		mockUpstreams([['hunyuan3d.example.run.app', 200]]);
		expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('ok');
		resetForgeHealthCache();
		mockUpstreams([['hunyuan3d.example.run.app', 503]]);
		expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('down');
	});

	// The self-host workers bind their port in seconds and then load multi-GiB
	// weights in a background thread, so "routable" and "able to generate" are
	// different questions. The probe used to GET the service root, which no
	// worker serves, and score the resulting 404 as ok, which made a worker
	// whose model load had already failed indistinguishable from a working one
	// (and logged a 404 warning in that worker's log once a minute forever).
	describe('self-host worker readiness', () => {
		function mockWorkerHealth(body, status = 200) {
			global.fetch = vi.fn(async (url) => {
				if (String(url).includes('world.three.ws')) {
					return new Response(JSON.stringify({ protected: true, blueprints: [] }), { status: 200 });
				}
				if (String(url).includes('hunyuan3d.example.run.app')) {
					return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
				}
				throw new Error(`unrouted probe fetch: ${url}`);
			});
		}

		beforeEach(() => {
			process.env.GCP_HUNYUAN3D_URL = 'https://hunyuan3d.example.run.app';
			process.env.GCP_RECONSTRUCTION_KEY = 'secret';
		});

		const workerProbeUrl = () =>
			global.fetch.mock.calls.map((c) => String(c[0])).find((u) => u.includes('hunyuan3d.example.run.app'));

		it('probes /health, not the service root', async () => {
			mockWorkerHealth({ ok: true, ready: true });
			await probeForgeHealth();
			expect(workerProbeUrl()).toBe('https://hunyuan3d.example.run.app/health');
		});

		it('does not double the slash when the configured URL has a trailing one', async () => {
			process.env.GCP_HUNYUAN3D_URL = 'https://hunyuan3d.example.run.app/';
			mockWorkerHealth({ ok: true, ready: true });
			await probeForgeHealth();
			expect(workerProbeUrl()).toBe('https://hunyuan3d.example.run.app/health');
		});

		it('reports a loaded, ready worker ok', async () => {
			mockWorkerHealth({ ok: true, model: 'hunyuan3d-2.1', pipeline_loaded: true, ready: true, load_error: null });
			expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('ok');
		});

		it('reports a failed model load as down, not ok', async () => {
			mockWorkerHealth({ ok: true, ready: false, load_error: 'internal error (ref 9f2c1a)' });
			const health = await probeForgeHealth();
			expect(health.backends.hunyuan3d.status).toBe('down');
			expect(health.backends.hunyuan3d.message).toMatch(/failed to load/i);
			expectReason(health, 'lane:hunyuan3d');
		});

		it('reports a worker that is still loading its weights as degraded', async () => {
			mockWorkerHealth({ ok: true, pipeline_loaded: false, ready: false, load_error: null });
			const health = await probeForgeHealth();
			expect(health.backends.hunyuan3d.status).toBe('degraded');
			expect(health.backends.hunyuan3d.message).toMatch(/still loading/i);
		});

		// TripoSG publishes model_loaded rather than ready; the probe reads
		// whichever readiness field the worker actually exposes.
		it('reads the model_loaded field when the worker publishes no ready flag', async () => {
			mockWorkerHealth({ ok: true, model: 'triposg', model_loaded: false });
			expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('degraded');
			resetForgeHealthCache();
			mockWorkerHealth({ ok: true, model: 'triposg', model_loaded: true });
			expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('ok');
		});

		it('stays ok for a worker that publishes no readiness fields at all', async () => {
			mockWorkerHealth({ ok: true });
			expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('ok');
		});

		it('stays ok when /health is absent (404) rather than dropping a routable worker', async () => {
			mockWorkerHealth('not found', 404);
			const health = await probeForgeHealth();
			expect(health.backends.hunyuan3d.status).toBe('ok');
			expect(health.backends.hunyuan3d.message).toMatch(/no health contract/i);
		});

		it('stays ok when the body is not JSON', async () => {
			mockWorkerHealth('OK', 200);
			expect((await probeForgeHealth()).backends.hunyuan3d.status).toBe('ok');
		});
	});

	it('marks an unreachable upstream down instead of throwing', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		global.fetch = vi.fn(async () => {
			throw new Error('network down');
		});
		const health = await probeForgeHealth();
		expect(health.backends.trellis.status).toBe('down');
	});
});

describe('forge-health — rate-limiter store', () => {
	// The June 2026 outage: Upstash over quota → critical limiters failed
	// closed → every paid-lane generation 429'd while all backends read ok.
	// These tests pin the limiter store to the health report so that failure
	// mode can never be invisible again.
	it('reports ok with the in-memory fallback outside production', async () => {
		mockUpstreams([]);
		const health = await probeForgeHealth();
		expect(health.limiter.status).toBe('ok');
		expect(health.limiter.message).toMatch(/in-memory/i);
	});

	it('reports down (and degrades overall) when unconfigured in production', async () => {
		const prev = process.env.NODE_ENV;
		process.env.NODE_ENV = 'production';
		try {
			mockUpstreams([]);
			const health = await probeForgeHealth();
			expect(health.limiter.status).toBe('down');
			expect(health.limiter.message).toMatch(/fail closed/i);
			expectReason(health, 'limiter');
		} finally {
			process.env.NODE_ENV = prev;
		}
	});

	it('passes when the store answers PING', async () => {
		process.env.UPSTASH_REDIS_REST_URL = 'https://probe.upstash.io';
		process.env.UPSTASH_REDIS_REST_TOKEN = 'token';
		global.fetch = vi.fn(async () => new Response('{"result":"PONG"}', { status: 200 }));
		const health = await probeForgeHealth();
		expect(health.limiter.status).toBe('ok');
	});

	it('reports down when the store rejects commands (over quota)', async () => {
		process.env.UPSTASH_REDIS_REST_URL = 'https://probe.upstash.io';
		process.env.UPSTASH_REDIS_REST_TOKEN = 'token';
		global.fetch = vi.fn(
			async () =>
				new Response('{"error":"ERR max requests limit exceeded. Limit: 500000, Usage: 500000"}', {
					status: 429,
				}),
		);
		const health = await probeForgeHealth();
		expect(health.limiter.status).toBe('down');
		expect(health.limiter.message).toMatch(/max requests limit/i);
		expectReason(health, 'limiter');
	});

	it('resolves the store through the three_KV fallback names', async () => {
		process.env.three_KV_REST_API_URL = 'https://fallback.upstash.io';
		process.env.three_KV_REST_API_TOKEN = 'token';
		global.fetch = vi.fn(async () => new Response('{"result":"PONG"}', { status: 200 }));
		const health = await probeForgeHealth();
		expect(health.limiter.status).toBe('ok');
		expect(global.fetch).toHaveBeenCalledWith(
			'https://fallback.upstash.io',
			expect.objectContaining({ method: 'POST' }),
		);
	});
});

describe('forge-health — world.three.ws', () => {
	const HASH = 'a'.repeat(64);
	const ASSET = `https://world.three.ws/assets/${HASH}.glb`;

	function mockWorld(statusBody, { assetStatus = 200 } = {}) {
		global.fetch = vi.fn(async (url, opts = {}) => {
			if (String(url).includes('/status')) {
				return new Response(JSON.stringify(statusBody), { status: 200 });
			}
			if (opts.method === 'HEAD') return new Response(null, { status: assetStatus });
			throw new Error(`unrouted probe fetch: ${url}`);
		});
	}

	it('reports ok when the world is protected and every asset resolves', async () => {
		mockWorld({ protected: true, blueprints: [{ id: '$scene', assetUrl: ASSET }] });
		const health = await probeForgeHealth();
		expect(health.world.status).toBe('ok');
		expect(health.world.protected).toBe(true);
		expect(health.world.blueprint_count).toBe(1);
	});

	it('reports degraded (and degrades overall) when the world is unprotected', async () => {
		mockWorld({ protected: false, blueprints: [] });
		const health = await probeForgeHealth();
		expect(health.world.status).toBe('degraded');
		expect(health.world.message).toMatch(/unprotected/i);
		expectReason(health, 'world');
	});

	it('reports down when a blueprint asset 404s — the scene would crash on join', async () => {
		mockWorld({ protected: true, blueprints: [{ id: '$scene', assetUrl: ASSET }] }, { assetStatus: 404 });
		const health = await probeForgeHealth();
		expect(health.world.status).toBe('down');
		expect(health.world.message).toMatch(/missing/i);
		// A down world degrades overall, never escalates it past 'degraded'.
		expectReason(health, 'world', 'degraded');
		expect(health.reasons.filter((r) => r.component === 'world').every((r) => r.status === 'degraded')).toBe(true);
	});

	it('reports down when /status is unreachable instead of throwing', async () => {
		global.fetch = vi.fn(async () => {
			throw new Error('network down');
		});
		const health = await probeForgeHealth();
		expect(health.world.status).toBe('down');
	});
});

describe('forge-health — caching', () => {
	it('serves the cached payload within the TTL and re-probes on force', async () => {
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		mockUpstreams([['api.replicate.com', 422]]);
		const first = await probeForgeHealth();
		expect(first.cached).toBe(false);
		const calls = global.fetch.mock.calls.length;
		const second = await probeForgeHealth();
		expect(second.cached).toBe(true);
		expect(global.fetch.mock.calls.length).toBe(calls);
		const third = await probeForgeHealth({ force: true });
		expect(third.cached).toBe(false);
		expect(global.fetch.mock.calls.length).toBeGreaterThan(calls);
	});
});

describe('forge-health: editing lanes', () => {
	// Every tool the result panel offers after a mesh exists. They were absent
	// from this report entirely, which is how the retexture lane ran dead in
	// production (GCP_TEXTURE_URL unset, 501 to every caller) while health said
	// the forge was fine. Coverage is derived from the payload so a newly added
	// tool worker cannot be silently missing.
	const LANES = ['remesh', 'stylize', 'segment', 'rembg', 'text2motion', 'rig', 'texture', 'lato2'];

	it('reports every editing lane, unconfigured when its URL is unset', async () => {
		mockUpstreams([]);
		const health = await probeForgeHealth();
		expect(Object.keys(health.editing).sort()).toEqual([...LANES].sort());
		for (const id of LANES) expect(health.editing[id].status).toBe('unconfigured');
		// An unconfigured lane is reported but does not by itself declare an
		// outage, matching how an unconfigured backend is treated.
		expect(backendProbes()).toEqual([]);
	});

	it('probes a configured lane live and passes it on a healthy worker', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'secret';
		process.env.GCP_REMESH_URL = 'https://remesh-service.example.run.app';
		mockUpstreams([['remesh-service.example.run.app', 200]]);
		const health = await probeForgeHealth();
		expect(health.editing.remesh.status).toBe('ok');
		expect(health.editing.remesh.latency_ms).toBeGreaterThanOrEqual(0);
		// It really went to the worker rather than reading the env var.
		expect(backendProbes().some((u) => u.includes('remesh-service.example.run.app/health'))).toBe(true);
	});

	// deploy/oracle/cpu-workers.sh gives each worker its own key and writes the Magic
	// Brush's address as GCP_TEXTURE_REGION_URL. The probe asked for the shared key
	// and GCP_TEXTURE_URL only, so all six would have read unconfigured while serving.
	it('reads workers started by cpu-workers.sh: own keys, no shared key, texture-region', async () => {
		delete process.env.GCP_RECONSTRUCTION_KEY;
		const added = { GCP_REMESH_URL: 'https://remesh.example', GCP_REMESH_KEY: 'k1', GCP_TEXTURE_REGION_URL: 'https://region.example', GCP_TEXTURE_REGION_KEY: 'k2' };
		Object.assign(process.env, added);
		try {
			mockUpstreams([['remesh.example', 200], ['region.example', 200]]);
			const { editing } = await probeForgeHealth();
			expect(editing.remesh.status).toBe('ok');
			expect(editing.texture.status).toBe('ok');
			expect(editing.stylize.status).toBe('unconfigured');
		} finally {
			for (const k of Object.keys(added)) delete process.env[k];
		}
	});

	it('does not call a tool unconfigured when its free Space serves it', async () => {
		process.env.HF_TOKEN = 'hf_test';
		mockUpstreams([]);
		const { editing } = await probeForgeHealth();
		expect(editing.rig).toMatchObject({ status: 'ok', served_by: 'fallback' });
		expect(editing.lato2.status).toBe('ok');
		expect(editing.remesh.status).toBe('unconfigured');
	});

	it('a 5xx from a tool worker degrades the overall verdict', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'secret';
		process.env.GCP_SEGMENT_URL = 'https://segment-service.example.run.app';
		mockUpstreams([['segment-service.example.run.app', 503]]);
		const health = await probeForgeHealth();
		expect(health.editing.segment.status).toBe('down');
		expectReason(health, 'editing:segment');
	});
});
