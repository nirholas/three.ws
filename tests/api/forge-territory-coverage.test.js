/**
 * Every way into Forge, walked with a visitor from a region the Hunyuan3D
 * licence excludes (EU, UK, South Korea) or whose region is unknown.
 *
 * The rule lives in api/_lib/forge-territory.js. These tests pin three things
 * that broke it before they existed:
 *
 *  1. A self-call loses the visitor. Batch, iterate, the MCP clients and the
 *     developer API reach /api/forge by HTTP on the public origin, so the load
 *     balancer geolocates that inner request as our own server (a US address)
 *     and a German visitor's batch item could name `hunyuan3d` and be served.
 *     The visitor's territory now rides along as a signed relay header.
 *  2. The direct Cloud Run URL skips the load balancer, so a geo header a
 *     caller sends there arrives untouched. With EDGE_PROOF_SECRET set, a geo
 *     header only counts when the load balancer's own proof header came with it.
 *  3. A new lane from the Tencent model family could be added without anyone
 *     deciding whether its licence restricts it. Every such lane must now carry
 *     a recorded decision.
 *
 * Only the network edges are stubbed: the GPU worker submit, the Hugging Face
 * provider, the image ladder, the creation store and lane health.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'territory-walker' }),
}));

const ENV = {
	APP_ORIGIN: 'https://three.ws',
	GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
	NVIDIA_API_KEY: 'nvapi-test',
	JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	CRON_SECRET: 'test-cron-secret',
	MODEL_TRELLIS2_URL: 'https://trellis2.example.run.app',
	MODEL_TRELLIS_URL: 'https://trellis.example.run.app',
	GCP_HUNYUAN3D_URL: 'https://hunyuan.example.run.app',
	MODEL_MODLY_URL: 'https://modly.example.run.app',
	HF_TOKEN: 'hf_test',
	FORGE_HANDOVER_LANE_LIMIT: '100000',
};
const saved = {};
beforeAll(() => {
	for (const k of Object.keys(ENV)) saved[k] = process.env[k];
	Object.assign(process.env, ENV);
});

const gcpSubmit = vi.fn();
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ submit: gcpSubmit }),
}));
const hfSubmit = vi.fn();
vi.mock('../../api/_providers/huggingface.js', () => ({
	createRegenProvider: () => ({ submit: hfSubmit, status: vi.fn() }),
}));
vi.mock('../../api/_mcp3d/text-to-image.js', () => ({
	textToImage: vi.fn(async () => ({ imageUrl: 'https://cdn.example/ref.png', model: 'flux' })),
	synthesizeTurnaroundViews: vi.fn(async () => []),
}));
vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));
vi.mock('../../api/_lib/forge-lane-health.js', async () => {
	const markLaneUnhealthy = vi.fn(async () => {});
	return {
		laneHealthSnapshot: vi.fn(async () => ({ statusMap: {}, byId: {} })),
		markLaneUnhealthy,
		coolLaneAfterSubmitFailure: vi.fn(async (id) => markLaneUnhealthy(id)),
		laneCooling: vi.fn(async () => false),
		hfLaneCooling: vi.fn(async () => false),
		HF_LANE_COOLDOWN_SECONDS: 300,
		laneCooldownKey: (id) => `forge-lane:${id}`,
	};
});
vi.mock('../../api/_lib/forge-image-validate.js', () => ({
	validateForgeImage: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../api/_lib/content-safety.js', () => ({
	screenText: async () => ({ checked: false, flagged: false, categories: [] }),
}));

// forge-batch keeps its record in Redis; a Map stands in for the store.
const store = new Map();
vi.mock('../../api/_lib/redis.js', async (importActual) => ({
	...(await importActual()),
	getRedis: () => ({
		async set(key, value, opts = {}) {
			if (opts.nx && store.has(key)) return null;
			store.set(key, value);
			return 'OK';
		},
		async get(key) {
			return store.has(key) ? store.get(key) : null;
		},
		async del(key) {
			return store.delete(key) ? 1 : 0;
		},
	}),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = () => vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: ok(),
			mcp3dGenerateFree: ok(),
			forgeBatchSubmit: ok(),
			forgeBatchStatus: ok(),
			forgeIterate: ok(),
		},
		clientIp: () => '203.0.113.9',
	};
});

const territory = await import('../../api/_lib/forge-territory.js');
const { TENCENT_LANES, requestTerritory, laneAllowedInTerritory } = territory;
const { BACKENDS, resolveBackendId } = await import('../../api/_lib/forge-tiers.js');
const { pickRedispatchLane, retryBackendSuggestions } = await import('../../api/_lib/forge-failover.js');
const { forwardCreatorAuth } = await import('../../api/_lib/creator-account.js');
const { creatorForgeAuth } = await import('../../api/_mcp/creator-gate.js');
const forgeClient = await import('../../api/_mcp-studio/forge-client.js');
const gptForgeClient = await import('../../api/_mcp-studio/gpt-forge-client.js');
const { default: forgeHandler } = await import('../../api/forge.js');
const { default: gptForgeHandler } = await import('../../api/gpt-forge.js');
const { default: batchHandler } = await import('../../api/forge-batch.js');
const { default: iterateHandler } = await import('../../api/forge-iterate.js');

const tencent = (id) => TENCENT_LANES.includes(id);

// What our load balancer stamps on a request that leaves Cloud Run (a US
// egress address) and comes back in on the public origin.
const LB_STAMP_US = { 'x-client-region': 'US', 'x-client-geo-location': 'US,Council Bluffs' };

const RESTRICTED_VISITORS = [
	['Germany', { 'x-client-region': 'DE', 'x-client-geo-location': 'DE,Berlin' }],
	['United Kingdom', { 'x-client-region': 'GB', 'x-client-geo-location': 'GB,London' }],
	['South Korea', { 'x-client-geo-location': 'KR,Seoul' }],
	['unknown location', {}],
];

function postReq(url, body, headers = {}) {
	return {
		method: 'POST',
		url,
		headers: { host: 'three.ws', 'content-type': 'application/json', 'x-forge-client': 'walker', cookie: 'session=walker', ...headers },
		body,
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		raw: '',
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		getHeader(name) {
			return this.headers[String(name).toLowerCase()];
		},
		end(body) {
			this.raw = body || '';
		},
		get body() {
			try {
				return JSON.parse(this.raw || 'null');
			} catch {
				return null;
			}
		},
	};
}

const jsonResponse = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

// Replay a captured self-call into the real /api/forge handler, the way it
// arrives in production: through the load balancer, which adds its own geo
// stamp for the server's egress address.
async function replayIntoForge(capturedHeaders, body) {
	const res = makeRes();
	await forgeHandler(postReq('/api/forge', body, { ...capturedHeaders, ...LB_STAMP_US }), res);
	return res;
}

const PHOTO = 'https://cdn.example/photo.png';
const photoBody = (backend) => ({ image_urls: [PHOTO], tier: 'standard', path: 'image', skip_validation: true, ...(backend ? { backend } : {}) });

function expectRefusalWithAlternatives(res, backend) {
	expect(res.statusCode).toBe(403);
	expect(res.body).toMatchObject({ error: 'region_restricted', backend });
	expect(typeof res.body.message).toBe('string');
	expect(res.body.message).toMatch(/licen[cs]e/i);
	expect(Array.isArray(res.body.retry_backends)).toBe(true);
	expect(res.body.retry_backends.length).toBeGreaterThan(0);
	for (const id of res.body.retry_backends) {
		expect(tencent(id)).toBe(false);
		expect(BACKENDS[id]).toBeTruthy();
	}
}

beforeEach(() => {
	store.clear();
	gcpSubmit.mockReset();
	gcpSubmit.mockResolvedValue({ extJobId: 'gcpjob-01', viewsUsed: 1, multiview: false });
	hfSubmit.mockReset();
	hfSubmit.mockResolvedValue({ extJobId: 'hf-packed' });
	delete process.env.EDGE_PROOF_SECRET;
});

afterEach(() => {
	vi.unstubAllGlobals();
	delete process.env.EDGE_PROOF_SECRET;
});

describe('a region value the client supplies is ignored', () => {
	it('never reads the Cloudflare or Vercel header, which Cloud Run passes through', () => {
		expect(requestTerritory({ headers: { 'cf-ipcountry': 'US' } })).toBeNull();
		expect(requestTerritory({ headers: { 'x-vercel-ip-country': 'US' } })).toBeNull();
	});

	it('ignores a load balancer geo header that arrived without the edge proof (the direct run.app URL)', () => {
		process.env.EDGE_PROOF_SECRET = 'edge-proof-secret-value';
		// Sent straight to *.run.app: nothing overwrote the caller's header.
		expect(requestTerritory({ headers: { 'x-client-region': 'US' } })).toBeNull();
		expect(requestTerritory({ headers: { 'x-client-region': 'US', 'x-edge-proof': 'guess' } })).toBeNull();
		expect(laneAllowedInTerritory('hunyuan3d', requestTerritory({ headers: { 'x-client-region': 'US' } }))).toBe(false);
	});

	it('honours the geo header when the load balancer proof came with it', () => {
		process.env.EDGE_PROOF_SECRET = 'edge-proof-secret-value';
		expect(requestTerritory({ headers: { 'x-client-region': 'US', 'x-edge-proof': 'edge-proof-secret-value' } })).toBe('US');
		expect(requestTerritory({ headers: { 'x-client-geo-location': 'DE,Berlin', 'x-edge-proof': 'edge-proof-secret-value' } })).toBe('DE');
	});

	it('keeps reading the load balancer headers when no edge proof is configured, so a deploy changes nothing on its own', () => {
		expect(requestTerritory({ headers: { 'x-client-region': 'US' } })).toBe('US');
	});

	it('treats a forged, tampered or expired territory relay as an unknown location, never as the claimed country', () => {
		const forged = [
			'US',
			'v1.US.9999999999.not-a-signature',
			territory.signTerritoryRelay('DE').replace('.DE.', '.US.'),
			territory.signTerritoryRelay('US', { now: Date.now() - (territory.TERRITORY_RELAY_TTL_SECONDS + 60) * 1000 }),
			'',
		];
		for (const value of forged) {
			const country = requestTerritory({ headers: { [territory.TERRITORY_RELAY_HEADER]: value, ...LB_STAMP_US } });
			expect(country).toBeNull();
		}
	});
});

describe('the visitor survives a self-call', () => {
	it.each(RESTRICTED_VISITORS)('%s: the relay overrides the load balancer stamp on the inner request', (_label, headers) => {
		const visitor = { headers };
		const inner = { headers: { ...forwardCreatorAuth(visitor), ...LB_STAMP_US } };
		expect(requestTerritory(inner)).toBe(requestTerritory(visitor));
		for (const id of TENCENT_LANES) expect(laneAllowedInTerritory(id, requestTerritory(inner))).toBe(false);
	});

	it('relays an allowed visitor unchanged, so nobody outside the restricted case is moved', () => {
		const visitor = { headers: { 'x-client-region': 'JP' } };
		const inner = { headers: { ...forwardCreatorAuth(visitor), 'x-client-region': 'US' } };
		expect(requestTerritory(inner)).toBe('JP');
	});

	it('the MCP credential for a signed-in account carries the relay beside the platform secret', () => {
		const visitor = { headers: { 'x-client-region': 'FR' } };
		const auth = creatorForgeAuth({ userId: 'acct-1' }, visitor);
		expect(auth['x-forge-seed']).toBe('test-cron-secret');
		expect(requestTerritory({ headers: { ...auth, ...LB_STAMP_US } })).toBe('FR');
	});
});

describe('every /mcp/3d generation path carries the visitor', () => {
	it('regenerate_region: the job that builds the new part gets the visitor, not our server', async () => {
		const spy = vi.fn(async () => ({ status: 404, body: { message: 'gone' } }));
		vi.resetModules();
		vi.doMock('../../api/_lib/region-edit-job.js', async (orig) => ({ ...(await orig()), advanceRegionJob: spy }));
		const { regionStatusResult } = await import('../../api/_mcp3d/region-edit.js');
		for (const [region, want] of [['FR', 'FR'], ['JP', 'JP'], [null, null]]) {
			await regionStatusResult('job', { userId: 'acct-1' }, { url: '/api/mcp/3d', headers: { host: 'three.ws', ...(region ? { 'x-client-region': region } : {}) } }, { viewerArtifact: () => ({}) });
			const { forgeHeaders } = spy.mock.calls.at(-1)[1];
			expect(forgeHeaders['x-forge-on-behalf-user']).toBe('acct-1');
			expect(requestTerritory({ headers: { ...forgeHeaders, ...LB_STAMP_US } })).toBe(want);
		}
		vi.doUnmock('../../api/_lib/region-edit-job.js');
	});

	it('a tool with no request behind it is an unknown location, never our own', () => {
		const headers = creatorForgeAuth({ userId: 'acct-1' }, { headers: {} });
		expect(requestTerritory({ headers: { ...headers, ...LB_STAMP_US } })).toBeNull();
	});

	it('no MCP module sends the platform credential without the relay beside it', () => {
		for (const dir of ['_mcp', '_mcp3d', '_mcpall', '_mcp-studio']) {
			const root = new URL(`../../api/${dir}/`, import.meta.url);
			for (const file of readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.js'))) {
				const src = readFileSync(new URL(String(file), root), 'utf8');
				if (/\bplatformAuthHeaders\(\{/.test(src)) expect(src, `${dir}/${file}`).toMatch(/territoryRelayHeaders\(req\)|pickTerritoryRelay\(/);
			}
		}
	});
});

describe('every entry point, restricted visitor', () => {
	describe.each(RESTRICTED_VISITORS)('%s', (_label, visitor) => {
		it('POST /api/forge with a Tencent engine named is refused with the engines that serve them', async () => {
			for (const id of TENCENT_LANES) {
				const res = makeRes();
				await forgeHandler(postReq('/api/forge', photoBody(id), visitor), res);
				expectRefusalWithAlternatives(res, id);
			}
			expect(hfSubmit).not.toHaveBeenCalled();
			expect(gcpSubmit).not.toHaveBeenCalled();
		});

		it('POST /api/gpt-forge (the ChatGPT clone) refuses the same way', async () => {
			for (const id of TENCENT_LANES) {
				const res = makeRes();
				await gptForgeHandler(postReq('/api/gpt-forge', photoBody(id), visitor), res);
				expectRefusalWithAlternatives(res, id);
			}
			expect(hfSubmit).not.toHaveBeenCalled();
		});

		it('POST /api/forge with no engine named serves them on a lane their region allows', async () => {
			const res = makeRes();
			await forgeHandler(postReq('/api/forge', photoBody(), visitor), res);
			expect(res.statusCode).toBeLessThan(300);
			expect(res.body.job_id).toBeTruthy();
			expect(tencent(res.body.backend)).toBe(false);
			expect(hfSubmit).not.toHaveBeenCalled();
		});

		it('POST /api/forge-batch: an item naming a Tencent engine is refused at /api/forge even though the self-call came back in as a US request', async () => {
			const captured = [];
			vi.stubGlobal(
				'fetch',
				vi.fn(async (url, init) => {
					captured.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
					return jsonResponse(200, { job_id: 'job-1', status: 'queued', backend: 'trellis2' });
				}),
			);
			const res = makeRes();
			await batchHandler(postReq('/api/forge-batch', { items: [{ ...photoBody('hunyuan3d') }] }, visitor), res);
			expect(res.statusCode).toBe(200);
			expect(captured).toHaveLength(1);
			vi.unstubAllGlobals();
			const inner = await replayIntoForge(captured[0].headers, captured[0].body);
			expectRefusalWithAlternatives(inner, 'hunyuan3d');
		});

		it('POST /api/forge-iterate: the new version is routed for the visitor, not for our server', async () => {
			const captured = [];
			vi.stubGlobal(
				'fetch',
				vi.fn(async (url, init) => {
					captured.push({ url: String(url), headers: init.headers });
					return jsonResponse(200, { status: 'done', glb_url: 'https://cdn.example/v2.glb', job_id: 'job-2' });
				}),
			);
			const res = makeRes();
			await iterateHandler(
				postReq('/api/forge-iterate', { glb_url: 'https://cdn.example/v1.glb', parent_prompt: 'a clay pot', instruction: 'make it taller' }, visitor),
				res,
			);
			const submit = captured.find((c) => c.url.endsWith('/api/forge'));
			expect(submit).toBeTruthy();
			const inner = { headers: { ...submit.headers, ...LB_STAMP_US } };
			expect(requestTerritory(inner)).toBe(requestTerritory({ headers: visitor }));
			for (const id of TENCENT_LANES) expect(laneAllowedInTerritory(id, requestTerritory(inner))).toBe(false);
		});

		it('the developer API and wrapper surfaces (forwardCreatorAuth) and the MCP servers (creatorForgeAuth) relay the visitor', () => {
			for (const auth of [forwardCreatorAuth({ headers: visitor }), creatorForgeAuth({ userId: 'acct-1' }, { headers: visitor })]) {
				const country = requestTerritory({ headers: { ...auth, ...LB_STAMP_US } });
				expect(resolveBackendId({ path: 'image', tier: 'standard', userImages: true, country })).not.toSatisfy(tencent);
				for (const id of TENCENT_LANES) expect(laneAllowedInTerritory(id, country)).toBe(false);
			}
		});

		it('the MCP clients poll with the relay, so poll-time redispatch never hands the job to a Tencent lane', async () => {
			for (const client of [forgeClient, gptForgeClient]) {
				const seen = [];
				vi.stubGlobal(
					'fetch',
					vi.fn(async (url, init = {}) => {
						seen.push({ url: String(url), headers: init.headers || {} });
						if ((init.method || 'GET') === 'POST') return jsonResponse(200, { job_id: 'job-9', status: 'queued' });
						return jsonResponse(200, { status: 'done', glb_url: 'https://cdn.example/m.glb' });
					}),
				);
				const auth = creatorForgeAuth({ userId: 'acct-1' }, { headers: visitor });
				await client.generate('https://three.ws', { prompt: 'a clay pot', imageUrls: [PHOTO], auth }, {});
				const polls = seen.filter((s) => s.url.includes('?job='));
				expect(polls.length).toBeGreaterThan(0);
				for (const poll of polls) {
					const country = requestTerritory({ headers: { ...poll.headers, ...LB_STAMP_US } });
					expect(country).toBe(requestTerritory({ headers: visitor }));
					const next = await pickRedispatchLane({ attempted: ['trellis2', 'trellis_selfhost'], country });
					if (next) expect(tencent(next)).toBe(false);
				}
				vi.unstubAllGlobals();
			}
		});

		it('fallback chains and retry suggestions never land on a Tencent lane', async () => {
			const country = requestTerritory({ headers: visitor });
			for (const tier of ['draft', 'standard', 'high']) {
				expect(tencent(resolveBackendId({ path: 'image', tier, userImages: true, country }))).toBe(false);
			}
			const next = await pickRedispatchLane({ attempted: ['trellis2', 'trellis_selfhost', 'trellis'], country });
			if (next) expect(tencent(next)).toBe(false);
			const suggestions = retryBackendSuggestions({ attempted: ['trellis2'], hasImage: true, country });
			expect(suggestions.length).toBeGreaterThan(0);
			expect(suggestions.some(tencent)).toBe(false);
		});
	});
});

describe('the restricted list is one decision record', () => {
	const FAMILY = /hunyuan|tencent|hy3d/i;

	it('every lane from the Tencent model family has a recorded licence decision', () => {
		const undecided = Object.values(BACKENDS)
			.filter((b) => FAMILY.test([b.id, b.label, b.vendor, b.blurb].join(' ')))
			.map((b) => b.id)
			.filter((id) => !territory.TERRITORY_DECISIONS[id]);
		expect(undecided).toEqual([]);
	});

	it('each decision names its licence, and TENCENT_LANES is exactly the restricted decisions', () => {
		for (const [id, d] of Object.entries(territory.TERRITORY_DECISIONS)) {
			expect(BACKENDS[id], `${id} is not a Forge lane`).toBeTruthy();
			expect(typeof d.restricted).toBe('boolean');
			expect(d.licence.length).toBeGreaterThan(10);
		}
		const restricted = Object.entries(territory.TERRITORY_DECISIONS)
			.filter(([, d]) => d.restricted)
			.map(([id]) => id);
		expect([...TENCENT_LANES].sort()).toEqual(restricted.sort());
	});
});
