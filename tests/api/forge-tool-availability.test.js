/**
 * Forge offers exactly what the worker fleet can deliver.
 *
 * Found on 2026-11-27 (forge-hardening order 83): production had no
 * MODEL_HOLOPART_URL, GCP_TEXTURE_URL or MODEL_LATO2_URL, yet the page offered
 * the three features those workers serve (Restyle "Regenerate part", Magic Brush
 * region retexture, and the Game-Ready "Artist mesh" topology). Each click ended
 * in a 501/503 that told the visitor to set an environment variable, or, for the
 * artist mesh, in a QuadriFlow mesh the visitor did not ask for.
 *
 * The fix: GET /api/forge?catalog carries a `tools` map whose `available` flag is
 * the same gate each tool's handler uses (the GCP provider's supportsMode, or the
 * USD worker config), so the page can hide or disable a tool before anyone
 * clicks. These tests pin that a tool whose worker env var is missing is
 * reported unavailable, and that the generation backends' `configured` flag
 * keeps doing the same for engines.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';

beforeAll(() => {
	process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-at-least-32-characters-long';
});

// The catalog never probes; keep the health module hermetic anyway.
vi.mock('../../api/_lib/forge-health.js', () => ({
	probeForgeHealth: vi.fn(async () => ({ status: 'ok', backends: {}, generated_at: 'now' })),
}));

const WORKER_ENV = [
	'GCP_RECONSTRUCTION_KEY',
	'GCP_REMESH_URL',
	'MODEL_LATO2_URL',
	'GCP_STYLIZE_URL',
	'GCP_SEGMENT_URL',
	'GCP_REMBG_URL',
	'GCP_UNIRIG_URL',
	'GCP_TEXT2MOTION_URL',
	'GCP_TEXTURE_URL',
	'MODEL_HOLOPART_URL',
	'MODEL_SAM3D_URL',
	'MODEL_TRIPOSPLAT_URL',
	'GCP_USD_EXPORT_URL',
	'MODEL_TRELLIS2_URL',
	'REPLICATE_API_TOKEN',
	'REPLICATE_RERIG_MODEL',
	'GROK_API_KEY',
	'XAI_API_KEY',
	'GCP_REMESH_KEY',
	'GCP_STYLIZE_KEY',
	'GCP_SEGMENT_KEY',
	'GCP_REMBG_KEY',
	'MODEL_HOLOPART_KEY',
	'USD_EXPORT_KEY',
];

const saved = Object.fromEntries(WORKER_ENV.map((k) => [k, process.env[k]]));

function setEnv(values) {
	for (const k of WORKER_ENV) delete process.env[k];
	Object.assign(process.env, values);
}

afterEach(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

// The worker set production had on 2026-11-27 (read from the three-ws-api
// service): remesh, stylize, segment, rembg, rig, text2motion, triposplat and
// USD export are set; lato2, texture, holopart and sam3d are not.
const PRODUCTION_2026_11_27 = {
	GCP_RECONSTRUCTION_KEY: 'test-key',
	GCP_REMESH_URL: 'https://remesh.example.run.app',
	GCP_STYLIZE_URL: 'https://stylize.example.run.app',
	GCP_SEGMENT_URL: 'https://segment.example.run.app',
	GCP_REMBG_URL: 'https://rembg.example.run.app',
	GCP_UNIRIG_URL: 'https://rig.example.run.app',
	GCP_TEXT2MOTION_URL: 'https://text2motion.example.run.app',
	MODEL_TRIPOSPLAT_URL: 'https://triposplat.example.run.app',
	GCP_USD_EXPORT_URL: 'https://usd.example.run.app',
};

describe('forgeToolAvailability', () => {
	it('reports a tool unavailable when its worker URL is missing, and available when set', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv(PRODUCTION_2026_11_27);
		const tools = forgeToolAvailability();

		for (const id of ['remesh', 'stylize', 'segment', 'rembg', 'rig', 'text2motion', 'triposplat', 'usd_export']) {
			expect(tools[id]?.available, id).toBe(true);
		}
		for (const id of ['lato2', 'texture', 'holopart', 'sam3d']) {
			expect(tools[id]?.available, id).toBe(false);
		}

		setEnv({ ...PRODUCTION_2026_11_27, MODEL_HOLOPART_URL: 'https://holopart.example.run.app' });
		expect(forgeToolAvailability().holopart.available).toBe(true);
	});

	it('reports every worker tool unavailable when the shared worker key is missing', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		const { GCP_RECONSTRUCTION_KEY: _key, ...urlsOnly } = PRODUCTION_2026_11_27;
		setEnv(urlsOnly);
		const tools = forgeToolAvailability();
		for (const [id, t] of Object.entries(tools)) expect(t.available, id).toBe(false);
	});

	// The production catalog on 2026-12-08, after the 2026-12-07 project move:
	// the shared key and MODEL_TRELLIS_URL survived, GCP_USD_EXPORT_URL was put
	// back that morning, and every editing worker URL was gone. The catalog must
	// say so for each tool rather than let the page offer them.
	it('reports every editing tool unavailable when only the key and the USD export URL are set', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv({ GCP_RECONSTRUCTION_KEY: 'test-key', GCP_USD_EXPORT_URL: 'https://usd.example.run.app' });
		const tools = forgeToolAvailability();
		expect(tools.usd_export.available).toBe(true);
		for (const [id, t] of Object.entries(tools)) {
			if (id !== 'usd_export') expect(t.available, id).toBe(false);
		}
	});

	// POST /api/forge?action=rig falls back to Replicate when REPLICATE_RERIG_MODEL
	// is set (api/forge.js handleRig). The catalog has to apply the same gate, or
	// the page hides a rig button that would have worked.
	it('reports auto-rig available when only the Replicate rerig model is configured', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv({ REPLICATE_API_TOKEN: 'r8_test', REPLICATE_RERIG_MODEL: 'owner/rigger:abc' });
		expect(forgeToolAvailability().rig.available).toBe(true);

		setEnv({ REPLICATE_API_TOKEN: 'r8_test' });
		expect(forgeToolAvailability().rig.available).toBe(false);
	});

	// Forge Workflows' Edit image, Inpaint and Guided image nodes need Grok. The
	// catalog says whether this deployment has it, so the page marks them Offline
	// and preflight blocks them before a run spends anything.
	it('reports Grok image editing available exactly when the xAI key is set', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv(PRODUCTION_2026_11_27);
		expect(forgeToolAvailability().grok_image).toEqual({ label: 'Grok image editing', available: false });
		setEnv({ GROK_API_KEY: 'xai-test-key' });
		expect(forgeToolAvailability().grok_image.available).toBe(true);
	});

	it('never leaks an env var name or worker address into the public payload', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv(PRODUCTION_2026_11_27);
		const text = JSON.stringify(forgeToolAvailability());
		expect(text).not.toMatch(/_URL|_KEY|run\.app|example/);
	});
});

describe('GET /api/forge?catalog', () => {
	function makeReq(url) {
		return { method: 'GET', url, headers: { 'content-type': 'application/json' }, on() {} };
	}
	function makeRes() {
		return {
			statusCode: 200,
			headers: {},
			body: null,
			setHeader(name, value) {
				this.headers[String(name).toLowerCase()] = value;
			},
			getHeader(name) {
				return this.headers[String(name).toLowerCase()];
			},
			end(body) {
				this.body = body ? JSON.parse(body) : null;
			},
		};
	}

	it('reports a tool whose worker env var is missing as unavailable', async () => {
		setEnv(PRODUCTION_2026_11_27);
		const { default: handler } = await import('../../api/forge.js');
		const res = makeRes();
		await handler(makeReq('/api/forge?catalog=1'), res);

		expect(res.statusCode).toBe(200);
		expect(res.body.tools?.holopart?.available).toBe(false);
		expect(res.body.tools?.texture?.available).toBe(false);
		expect(res.body.tools?.lato2?.available).toBe(false);
		expect(res.body.tools?.remesh?.available).toBe(true);
	});

	it('reports a generation engine whose worker env var is missing as not configured', async () => {
		setEnv(PRODUCTION_2026_11_27);
		const { default: handler } = await import('../../api/forge.js');
		const res = makeRes();
		await handler(makeReq('/api/forge?catalog=1'), res);

		const trellis2 = res.body.backends.find((b) => b.id === 'trellis2');
		expect(trellis2.configured).toBe(false);
	});
});

// 2026-12-27: the Cloud Run fleet is gone, but its URLs were carried into the
// Oracle server's env and the shared key was not. The CPU workers come back on
// the server (deploy/oracle/cpu-workers.sh) with a key each, so connecting one
// must not light up the dead Cloud Run URLs beside it.
const DEAD_CLOUD_RUN_URLS = {
	GCP_STYLIZE_URL: 'https://stylize.example.run.app',
	GCP_UNIRIG_URL: 'https://rig.example.run.app',
	MODEL_TRELLIS2_URL: 'https://trellis2.example.run.app',
	MODEL_HOLOPART_URL: 'https://holopart.example.run.app',
};

describe('per-worker keys', () => {
	it('connects exactly the worker that holds its own key', async () => {
		const { forgeToolAvailability } = await import('../../api/_lib/forge-tool-availability.js');
		setEnv({ ...DEAD_CLOUD_RUN_URLS, GCP_REMESH_URL: 'http://forge-remesh:8080', GCP_REMESH_KEY: 'remesh-key' });
		const tools = forgeToolAvailability();
		expect(tools.remesh.available).toBe(true);
		for (const id of ['stylize', 'rig', 'holopart', 'segment', 'rembg']) expect(tools[id].available, id).toBe(false);
	});

	it('leaves the generation engines with dead URLs not configured', async () => {
		setEnv({ ...DEAD_CLOUD_RUN_URLS, GCP_REMESH_URL: 'http://forge-remesh:8080', GCP_REMESH_KEY: 'remesh-key' });
		const { buildCatalog } = await import('../../api/_lib/forge-tiers.js');
		const trellis2 = buildCatalog().backends.find((b) => b.id === 'trellis2');
		expect(trellis2.configured).toBe(false);
	});

	it('sends each worker its own key, and the shared key to the rest', async () => {
		setEnv({
			GCP_RECONSTRUCTION_KEY: 'shared-key',
			GCP_REMESH_URL: 'http://forge-remesh:8080',
			GCP_REMESH_KEY: 'remesh-key',
			GCP_STYLIZE_URL: 'http://forge-stylize:8080',
		});
		const { createRegenProvider } = await import('../../api/_providers/gcp.js');
		const seen = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async (url, init) => {
			seen.push({ url: String(url), auth: init?.headers?.authorization });
			const body = String(url).includes('/tasks/')
				? { status: 'done', result_url: 'https://remesh.three.ws/files/remesh/x.glb' }
				: { task_id: 'abc', status: 'queued' };
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		try {
			const provider = createRegenProvider();
			const remeshJob = await provider.submit({ mode: 'remesh', sourceUrl: 'https://cdn.example/m.glb', params: {} });
			await provider.submit({ mode: 'stylize', sourceUrl: 'https://cdn.example/m.glb', params: { style: 'voxel' } });
			const polled = await provider.status(remeshJob.extJobId);
			expect(polled.status).toBe('done');
		} finally {
			globalThis.fetch = realFetch;
		}
		const byHost = (host) => seen.filter((s) => s.url.includes(host)).map((s) => s.auth);
		expect(byHost('forge-remesh')).toEqual(['Bearer remesh-key', 'Bearer remesh-key']);
		expect(byHost('forge-stylize')).toEqual(['Bearer shared-key']);
	});

	it('still throws "not configured" with no key of any kind', async () => {
		setEnv(DEAD_CLOUD_RUN_URLS);
		const { createRegenProvider } = await import('../../api/_providers/gcp.js');
		expect(() => createRegenProvider()).toThrow(/GCP_RECONSTRUCTION_KEY/);
	});
});

describe('forgeToolAvailabilityLive', () => {
	it('reports a self-hosted worker that fails /health as unavailable, and a healthy one as available', async () => {
		const mod = await import('../../api/_lib/forge-tool-availability.js');
		mod.resetToolProbesForTests();
		setEnv({
			GCP_REMESH_URL: 'http://forge-remesh:8080',
			GCP_REMESH_KEY: 'k1',
			GCP_SEGMENT_URL: 'http://forge-segment:8080',
			GCP_SEGMENT_KEY: 'k2',
		});
		const fetchImpl = vi.fn(async (url) => {
			if (String(url) === 'http://forge-remesh:8080/health') return new Response('{"ok":true}', { status: 200 });
			throw new TypeError('fetch failed: ECONNREFUSED');
		});
		const tools = await mod.forgeToolAvailabilityLive({ fetchImpl, now: 1_000 });
		expect(tools.remesh.available).toBe(true);
		expect(tools.segment.available).toBe(false);
		expect(fetchImpl).toHaveBeenCalledTimes(2);

		// Cached: a second catalog read inside the window asks nobody.
		await mod.forgeToolAvailabilityLive({ fetchImpl, now: 2_000 });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	it('never probes an https worker, so no scale-to-zero GPU is woken', async () => {
		const mod = await import('../../api/_lib/forge-tool-availability.js');
		mod.resetToolProbesForTests();
		setEnv({ MODEL_HOLOPART_URL: 'https://holopart.example.run.app', MODEL_HOLOPART_KEY: 'k' });
		const fetchImpl = vi.fn();
		const tools = await mod.forgeToolAvailabilityLive({ fetchImpl, now: 1_000 });
		expect(tools.holopart.available).toBe(true);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('probes the OpenUSD worker on the site network too', async () => {
		const mod = await import('../../api/_lib/forge-tool-availability.js');
		mod.resetToolProbesForTests();
		setEnv({ GCP_USD_EXPORT_URL: 'http://usd-export:8080', USD_EXPORT_KEY: 'k' });
		const down = await mod.forgeToolAvailabilityLive({ fetchImpl: async () => new Response('', { status: 503 }), now: 1_000 });
		expect(down.usd_export.available).toBe(false);
	});
});

describe('FORGE_TOOLS worker variables', () => {
	it('match the variables the GCP provider reads for each mode', async () => {
		const { FORGE_TOOLS } = await import('../../api/_lib/forge-tool-availability.js');
		const { serviceUrlEnvForMode, workerKeyEnvForMode } = await import('../../api/_providers/gcp.js');
		for (const t of FORGE_TOOLS.filter((x) => x.mode)) {
			expect(t.urlEnv, t.id).toBe(serviceUrlEnvForMode(t.mode));
			expect(t.urlEnv.replace(/_URL$/, '_KEY'), t.id).toBe(workerKeyEnvForMode(t.mode));
		}
	});
});

describe('toolUnavailableBody', () => {
	it('tells the visitor what is off and the operator the one command for a CPU worker', async () => {
		const { toolUnavailableBody } = await import('../../api/_lib/forge-tool-availability.js');
		const body = toolUnavailableBody('segment');
		expect(body.error).toBe('unconfigured');
		expect(body.tool).toBe('segment');
		expect(body.message).toMatch(/Segment into parts is offline/);
		expect(body.fix).toContain('sudo bash /opt/three-ws/cpu-workers.sh up segment');
	});

	it('names the GPU worker and the exact variables for a GPU tool', async () => {
		const { toolUnavailableBody } = await import('../../api/_lib/forge-tool-availability.js');
		expect(toolUnavailableBody('holopart').fix).toMatch(/workers\/model-holopart needs an NVIDIA GPU.*MODEL_HOLOPART_URL and MODEL_HOLOPART_KEY/);
		expect(toolUnavailableBody('rig').fix).toMatch(/GCP_UNIRIG_URL and GCP_UNIRIG_KEY.*REPLICATE_RERIG_MODEL/);
		// Animate from text runs on the server's CPU now (MoMask, Dockerfile.cpu).
		expect(toolUnavailableBody('text2motion').fix).toContain('sudo bash /opt/three-ws/cpu-workers.sh up text2motion');
	});

	it('is what the editing endpoints answer when their worker is missing', async () => {
		setEnv({});
		const { default: handler } = await import('../../api/forge-segment.js');
		const res = {
			statusCode: 200,
			headers: {},
			body: null,
			setHeader(n, v) {
				this.headers[String(n).toLowerCase()] = v;
			},
			getHeader(n) {
				return this.headers[String(n).toLowerCase()];
			},
			end(b) {
				this.body = b ? JSON.parse(b) : null;
			},
		};
		await handler({ method: 'GET', url: '/api/forge-segment?job=' + 'a'.repeat(40), headers: {}, on() {} }, res);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('unconfigured');
		expect(res.body.tool).toBe('segment');
		expect(res.body.fix).toContain('cpu-workers.sh up segment');
	});
});
