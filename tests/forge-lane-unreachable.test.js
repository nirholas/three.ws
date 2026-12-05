/**
 * A self-hosted worker this service cannot reach must read DOWN, never "ok".
 *
 * When a Cloud Run service will not take a request (ingress set to internal
 * only, or the service removed), Google's front end answers it with its own
 * HTML 404 and the container never sees it. On 2026-12-05 the TRELLIS,
 * Hunyuan3D, Pixal3D and TripoSG workers sat behind internal-only ingress in a
 * project the API no longer runs in. Both readers called them healthy:
 *   - the router probe parsed no JSON body and fell open to "ok", so every
 *     photo generation queued on TRELLIS and Hunyuan3D before failing over;
 *   - /api/forge?health read zero instances from Cloud Monitoring and reported
 *     "scaled to zero; the next job cold-starts it", so the engine picker kept
 *     offering lanes no job could reach.
 * A worker's own 404 is JSON (FastAPI), so the front end's HTML page is the
 * tell. One refused probe pauses the lane fleet-wide with an `unreachable`
 * reason, and the health report reads that pause even while the worker is idle.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../api/_lib/gcp-auth.js', () => ({
	getGcpAccessToken: async () => 'test-token',
}));

import { laneHealthSnapshot, resetLaneHealthCache, laneCooldownKey } from '../api/_lib/forge-lane-health.js';
import { providerCooldownUntil, clearProviderCooldown } from '../api/_lib/provider-health.js';
import { probeForgeLane } from '../api/_lib/forge-health.js';
import { resetWorkerWarmth } from '../api/_lib/worker-warmth.js';
import { cacheDel } from '../api/_lib/cache.js';

const TRELLIS_URL = 'https://model-trellis-lp642k3kpa-uc.a.run.app';
const HUNYUAN_URL = 'https://model-hunyuan3d-21-rtx-93741856042.us-central1.run.app';

// The exact page Google's front end served for an internal-only worker.
const FRONT_END_404 = `<html><head>
<meta http-equiv="content-type" content="text/html;charset=utf-8">
<title>404 Not Found</title>
</head>
<body text=#000000 bgcolor=#ffffff>
<h1>Error: Not Found</h1>
<h2>The requested URL <code>/health</code> was not found on this server.</h2>
<h2></h2>
</body></html>`;

const frontEnd404 = () => new Response(FRONT_END_404, { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' } });
const workerJson404 = () => new Response(JSON.stringify({ detail: 'Not Found' }), { status: 404, headers: { 'content-type': 'application/json' } });

const ENV_KEYS = ['MODEL_TRELLIS_URL', 'GCP_HUNYUAN3D_URL', 'GCP_RECONSTRUCTION_KEY', 'GCP_WORKERS_PROJECT'];
let savedEnv;
let calls;

function installFetch({ health, instances = 0 }) {
	calls = [];
	globalThis.fetch = vi.fn(async (input) => {
		const url = String(input);
		calls.push(url);
		if (url.startsWith('https://monitoring.googleapis.com/')) {
			return new Response(JSON.stringify({
				timeSeries: [{
					resource: { labels: { service_name: 'model-hunyuan3d-21-rtx', location: 'us-central1' } },
					points: [{ value: { int64Value: String(instances) } }],
				}],
			}), { status: 200 });
		}
		if (url.endsWith('/health')) return health();
		return new Response('{}', { status: 200 });
	});
}

beforeEach(async () => {
	savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	process.env.MODEL_TRELLIS_URL = TRELLIS_URL;
	process.env.GCP_HUNYUAN3D_URL = HUNYUAN_URL;
	process.env.GCP_RECONSTRUCTION_KEY = 'k';
	process.env.GCP_WORKERS_PROJECT = 'workers-project';
	resetLaneHealthCache();
	resetWorkerWarmth();
	await cacheDel('worker-warmth:v1:workers-project');
	await clearProviderCooldown(laneCooldownKey('trellis_selfhost'));
	await clearProviderCooldown(laneCooldownKey('hunyuan3d'));
});

afterEach(() => {
	for (const [k, v] of Object.entries(savedEnv)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	vi.restoreAllMocks();
});

describe('router probe', () => {
	it('reads a front-end 404 as down and pauses the lane for a long window', async () => {
		installFetch({ health: frontEnd404 });
		const snap = await laneHealthSnapshot(['trellis_selfhost']);
		expect(snap.statusMap.trellis_selfhost).toBe('down');
		const until = await providerCooldownUntil(laneCooldownKey('trellis_selfhost'));
		expect(until).toBeGreaterThan(Date.now() + 20 * 60_000);
	});

	it("keeps a worker's own JSON 404 routable", async () => {
		installFetch({ health: workerJson404 });
		const snap = await laneHealthSnapshot(['trellis_selfhost']);
		expect(snap.statusMap.trellis_selfhost).toBe('ok');
		expect(await providerCooldownUntil(laneCooldownKey('trellis_selfhost'))).toBe(null);
	});
});

describe('health report', () => {
	it('reads a front-end 404 from a probed worker as down', async () => {
		installFetch({ health: frontEnd404, instances: 1 });
		const r = await probeForgeLane('hunyuan3d');
		expect(r.status).toBe('down');
		expect(r.message).toMatch(/cannot reach/i);
	});

	it('reports an idle worker down once a probe found it unreachable, without calling it', async () => {
		installFetch({ health: frontEnd404 });
		await laneHealthSnapshot(['hunyuan3d']);
		const before = calls.length;
		const r = await probeForgeLane('hunyuan3d');
		expect(calls.slice(before).filter((u) => u.endsWith('/health'))).toHaveLength(0);
		expect(r.status).toBe('down');
		expect(r.message).toMatch(/cannot reach/i);
	});

	it('still reports a plain idle worker as scaled to zero', async () => {
		installFetch({ health: workerJson404 });
		const r = await probeForgeLane('hunyuan3d');
		expect(r.status).toBe('ok');
		expect(r.idle).toBe(true);
	});
});
