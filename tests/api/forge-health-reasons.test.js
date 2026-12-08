// /api/forge?health=1 must say why it is not ok.
//
// The overall status used to be 'ok' or 'degraded' with nothing saying which
// component tipped it, and it could never say 'down' even when no lane could
// make a model. These tests pin the three definitions, prove that every non-ok
// verdict carries at least one reason naming a component and its evidence, and
// check the freshness and lane-id fields the payload now carries.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const events = vi.hoisted(() => ({ metrics: null, preJob: null }));
vi.mock('../../api/_lib/forge-events.js', async (orig) => {
	const actual = await orig();
	return {
		...actual,
		readGenerationMetrics: async () => events.metrics,
		readSubmitOutcomes: async () => events.preJob,
	};
});

const { probeForgeHealth, resetForgeHealthCache, healthVerdict, HEALTH_STATUS_DEFINITIONS } = await import('../../api/_lib/forge-health.js');
const { BACKENDS } = await import('../../api/_lib/forge-tiers.js');

// Every env var a Forge lane, editing lane, limiter or LLM probe reads, so the
// integration test runs with nothing configured whatever the host shell holds.
const ENV_VARS = [
	'NVIDIA_API_KEY', 'HF_TOKEN', 'REPLICATE_API_TOKEN',
	'GCP_HUNYUAN3D_URL', 'GCP_TRIPOSG_URL', 'GCP_RECONSTRUCTION_URL', 'GCP_RECONSTRUCTION_KEY',
	'MODEL_TRELLIS_URL', 'MODEL_TRELLIS2_URL', 'MODEL_MODLY_URL', 'MODEL_PIXAL3D_URL',
	'MODEL_ANIGEN_URL', 'MODEL_PARTCRAFTER_URL',
	'GCP_REMESH_URL', 'GCP_STYLIZE_URL', 'GCP_SEGMENT_URL', 'GCP_REMBG_URL',
	'GCP_TEXT2MOTION_URL', 'GCP_UNIRIG_URL', 'GCP_TEXTURE_URL', 'MODEL_LATO2_URL',
	'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
	'three_KV_REST_API_URL', 'three_KV_REST_API_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN',
	'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'VERCEL_ENV',
];
const savedEnv = {};
let savedFetch;

beforeEach(() => {
	for (const v of ENV_VARS) {
		savedEnv[v] = process.env[v];
		delete process.env[v];
	}
	savedFetch = global.fetch;
	global.fetch = vi.fn(async (url) => {
		if (String(url).includes('world.three.ws')) {
			return new Response(JSON.stringify({ protected: true, blueprints: [] }), { status: 200 });
		}
		throw new Error(`unrouted probe fetch: ${url}`);
	});
	events.metrics = null;
	events.preJob = null;
	resetForgeHealthCache();
});

afterEach(() => {
	for (const v of ENV_VARS) {
		if (savedEnv[v] === undefined) delete process.env[v];
		else process.env[v] = savedEnv[v];
	}
	global.fetch = savedFetch;
	resetForgeHealthCache();
});

// ── Inputs for the pure verdict ──────────────────────────────────────────────
const lane = (id, status, rotation, extra = {}) => ({ id, status, rotation, message: `${id} says ${status}`, ...extra });
const healthy = () => ({
	backends: {
		trellis_selfhost: lane('trellis_selfhost', 'ok', 'in_rotation'),
		nvidia: lane('nvidia', 'ok', 'in_rotation'),
		meshy: lane('meshy', 'byok', 'byok'),
		trellis2: lane('trellis2', 'unconfigured', 'disabled'),
	},
	editing: { remesh: { id: 'remesh', status: 'ok', message: 'ok' }, rig: { id: 'rig', status: 'unconfigured', message: 'not set' } },
	limiter: { id: 'limiter', status: 'ok', message: 'PONG' },
	llm: { overall: 'ok', openai: { status: 'ok' } },
	world: { id: 'world', status: 'ok', message: 'protected' },
	redis: { status: 'ok', percentUsed: 12 },
	metrics: { total: 100, ok: 97, success_rate: 0.97 },
	preJob: { last_24h: { accepted: 120, end_to_end_success_rate: 0.9, by_cause: [] } },
	imageLadder: [
		{ rung: 'pollinations', configured: true, state: 'closed' },
		{ rung: 'vertex', configured: false, state: 'unconfigured' },
	],
});

// Every way a component can fail, applied one at a time and in combinations.
const FAULTS = {
	laneDown: (s) => { s.backends.nvidia = lane('nvidia', 'down', 'in_rotation'); },
	laneDegraded: (s) => { s.backends.nvidia = lane('nvidia', 'degraded', 'in_rotation'); },
	laneCooling: (s) => { s.backends.trellis_selfhost = lane('trellis_selfhost', 'ok', 'cooling', { cooling_reason: 'health', cooling_until: '2026-12-07T05:00:00.000Z' }); },
	allLanesDown: (s) => {
		s.backends.trellis_selfhost = lane('trellis_selfhost', 'down', 'in_rotation');
		s.backends.nvidia = lane('nvidia', 'down', 'cooling', { cooling_reason: 'auth' });
	},
	noLaneConfigured: (s) => {
		s.backends.trellis_selfhost = lane('trellis_selfhost', 'unconfigured', 'disabled');
		s.backends.nvidia = lane('nvidia', 'unconfigured', 'disabled');
	},
	editingDown: (s) => { s.editing.remesh = { id: 'remesh', status: 'down', message: 'worker unreachable' }; },
	limiterDown: (s) => { s.limiter = { id: 'limiter', status: 'down', message: 'store unreachable' }; },
	llmDown: (s) => { s.llm = { overall: 'down', openrouter: { status: 'error', error: '402 Payment Required' }, openai: { status: 'error', error: '429' } }; },
	llmDegraded: (s) => { s.llm = { overall: 'degraded', openrouter: { status: 'error', error: '402' }, openai: { status: 'ok' } }; },
	worldDown: (s) => { s.world = { id: 'world', status: 'down', message: 'unreachable' }; },
	redisCritical: (s) => { s.redis = { status: 'critical', percentUsed: 96.2 }; },
	jobsUnder: (s) => { s.metrics = { total: 40, ok: 20, success_rate: 0.5 }; },
	endToEndUnder: (s) => {
		s.preJob = { last_24h: { accepted: 300, end_to_end_success_rate: 0.64, failed_before_job: 105, by_cause: [{ stage: 'submit', cause: 'provider_busy', count: 54 }] } };
	},
	rungOpen: (s) => { s.imageLadder = [{ rung: 'pollinations', configured: true, state: 'open', last_failure_class: 'throttled', last_failure_status: 429, retry_at: '2026-12-07T05:10:00.000Z' }, { rung: 'vertex', configured: true, state: 'closed' }]; },
	ladderClosed: (s) => { s.imageLadder = [{ rung: 'pollinations', configured: true, state: 'open', last_failure_class: 'throttled', last_failure_status: 429 }, { rung: 'vertex', configured: true, state: 'open', last_failure_class: 'auth', last_failure_status: 403 }]; },
};

// The down definition, read off the final state: no non-byok lane is in
// rotation with an ok or degraded probe.
const noUsableLane = (s) => !Object.values(s.backends).some((b) => b.rotation === 'in_rotation' && (b.status === 'ok' || b.status === 'degraded'));

// Deterministic subsets: every single fault, every pair, and a seeded sample
// of larger combinations.
function* combinations() {
	const names = Object.keys(FAULTS);
	yield [];
	for (const a of names) yield [a];
	for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) yield [names[i], names[j]];
	let seed = 170;
	const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
	for (let n = 0; n < 200; n++) yield names.filter(() => rand() < 0.35);
}

describe('health status definitions', () => {
	it('defines ok, degraded and down in words, once', () => {
		expect(Object.keys(HEALTH_STATUS_DEFINITIONS).sort()).toEqual(['degraded', 'down', 'ok']);
		for (const text of Object.values(HEALTH_STATUS_DEFINITIONS)) expect(text.length).toBeGreaterThan(40);
	});
});

describe('healthVerdict: a non-ok status always says why', () => {
	it('is ok with no reasons when every component is healthy', () => {
		expect(healthVerdict(healthy())).toEqual({ status: 'ok', reasons: [] });
	});

	it('holds for every single fault, every pair and 200 seeded combinations', () => {
		let checked = 0;
		for (const faults of combinations()) {
			const s = healthy();
			for (const f of faults) FAULTS[f](s);
			const { status, reasons } = healthVerdict(s);
			expect(['ok', 'degraded', 'down']).toContain(status);
			// Non-ok if and only if there is at least one reason.
			expect(status !== 'ok', `faults ${faults.join(',')}`).toBe(reasons.length > 0);
			// Down if and only if no platform lane can take a job.
			expect(status === 'down', `faults ${faults.join(',')}`).toBe(noUsableLane(s));
			if (faults.includes('allLanesDown') || faults.includes('noLaneConfigured')) expect(status).toBe('down');
			for (const r of reasons) {
				expect(typeof r.component).toBe('string');
				expect(r.component.length).toBeGreaterThan(0);
				expect(['degraded', 'down']).toContain(r.status);
				expect(typeof r.evidence).toBe('string');
				expect(r.evidence.length).toBeGreaterThan(5);
			}
			checked++;
		}
		expect(checked).toBeGreaterThan(300);
	});

	it('names the component and its evidence for each fault', () => {
		const one = (fault) => {
			const s = healthy();
			FAULTS[fault](s);
			return healthVerdict(s);
		};
		expect(one('laneDown').reasons).toContainEqual(expect.objectContaining({ component: 'lane:nvidia', status: 'degraded', evidence: expect.stringContaining('nvidia says down') }));
		expect(one('laneCooling').reasons).toContainEqual(expect.objectContaining({ component: 'lane:trellis_selfhost', evidence: expect.stringMatching(/cooling.*health.*2026-12-07T05:00/) }));
		expect(one('llmDown').reasons).toContainEqual(expect.objectContaining({ component: 'llm', evidence: expect.stringMatching(/openrouter: 402.*openai: 429/) }));
		expect(one('redisCritical').reasons[0]).toMatchObject({ component: 'redis_budget', evidence: expect.stringContaining('96.2') });
		expect(one('jobsUnder').reasons[0]).toMatchObject({ component: 'outcomes:jobs', evidence: expect.stringMatching(/50%.*40 jobs/) });
		expect(one('endToEndUnder').reasons[0]).toMatchObject({ component: 'outcomes:end_to_end', evidence: expect.stringMatching(/64%.*300.*submit\/provider_busy \(54\)/) });
		expect(one('rungOpen').reasons).toEqual([expect.objectContaining({ component: 'image_rung:pollinations', evidence: expect.stringMatching(/throttled.*429/) })]);
		const closed = one('ladderClosed');
		expect(closed.status).toBe('degraded');
		expect(closed.reasons.map((r) => r.component)).toContain('image_ladder');
		const gone = one('noLaneConfigured');
		expect(gone.status).toBe('down');
		expect(gone.reasons).toContainEqual(expect.objectContaining({ component: 'lanes', status: 'down' }));
	});

	it('ignores lanes that are bring-your-own-key or not configured, and a retired world', () => {
		const s = healthy();
		s.backends.meshy = lane('meshy', 'byok', 'byok');
		s.world = { id: 'world', status: 'retired', message: 'retired' };
		s.llm = { overall: 'unconfigured' };
		expect(healthVerdict(s)).toEqual({ status: 'ok', reasons: [] });
	});
});

describe('probeForgeHealth payload', () => {
	it('says down, with a lanes reason, when no platform lane is configured', async () => {
		const health = await probeForgeHealth();
		expect(health.status).toBe('down');
		expect(health.reasons.length).toBeGreaterThan(0);
		expect(health.reasons).toContainEqual(expect.objectContaining({ component: 'lanes', status: 'down' }));
		expect(health.status_definitions).toEqual(HEALTH_STATUS_DEFINITIONS);
		// The router-facing per-lane statuses are unchanged.
		expect(Object.keys(health.backends).sort()).toEqual(Object.keys(BACKENDS).sort());
		expect(health.backends.trellis_selfhost.status).toBe('unconfigured');
	});

	it('carries the image ladder rung health and says which reads were unavailable', async () => {
		const health = await probeForgeHealth();
		expect(Array.isArray(health.image_ladder)).toBe(true);
		for (const r of health.image_ladder) expect(['closed', 'open', 'half_open', 'unconfigured']).toContain(r.state);
		expect(health.unavailable).toEqual(expect.arrayContaining(['metrics', 'pre_job']));
	});

	it('says whether background generation is on, off or yielding, without moving the verdict', async () => {
		const on = await probeForgeHealth({ force: true });
		expect(['on', 'yielding']).toContain(on.background.state);
		expect(on.background.budget.reference).toEqual(expect.objectContaining({ used: expect.any(Number), limit: expect.any(Number) }));
		expect(on.unavailable).not.toContain('background');
		process.env.FORGE_BACKGROUND = 'off';
		try {
			const off = await probeForgeHealth({ force: true });
			expect(off.background.state).toBe('off');
			expect(off.status).toBe(on.status);
		} finally {
			delete process.env.FORGE_BACKGROUND;
		}
	});

	it('says how fresh it is and whether it came from cache', async () => {
		const first = await probeForgeHealth();
		expect(first.cached).toBe(false);
		expect(first.cache_ttl_s).toBe(60);
		expect(first.cache_age_s).toBe(0);
		expect(Date.parse(first.generated_at)).toBeGreaterThan(Date.now() - 10_000);
		const second = await probeForgeHealth();
		expect(second.cached).toBe(true);
		expect(second.generated_at).toBe(first.generated_at);
		expect(second.cache_age_s).toBeGreaterThanOrEqual(0);
		expect(second.cache_age_s).toBeLessThanOrEqual(60);
	});

	it('reports the generic provider labels under their lane ids', async () => {
		events.metrics = {
			total: 50, ok: 48, fail: 2, success_rate: 0.96,
			by_backend: {
				trellis_selfhost: { total: 40, ok: 39, fail: 1 },
				nvidia: { total: 4, ok: 3, fail: 1 },
				gcp: { total: 6, ok: 6, fail: 0 },
			},
		};
		const health = await probeForgeHealth();
		// The stored keys stay as they were.
		expect(Object.keys(health.metrics.by_backend).sort()).toEqual(['gcp', 'nvidia', 'trellis_selfhost']);
		expect(health.metrics.by_lane.trellis_nvcf).toMatchObject({ total: 4, ok: 3, fail: 1, recorded_as: 'nvidia' });
		expect(health.metrics.by_lane.avatar_reconstruction).toMatchObject({ total: 6, recorded_as: 'gcp', successes_only: true });
		expect(health.metrics.by_lane.trellis_selfhost).toMatchObject({ total: 40, recorded_as: 'trellis_selfhost' });
		expect(health.unavailable).not.toContain('metrics');
	});

	it('never exposes an internal address or a key', async () => {
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis-abc123xyz-uc.a.run.app';
		process.env.GCP_RECONSTRUCTION_KEY = 'recon-secret-for-tests';
		global.fetch = vi.fn(async (url) => {
			if (String(url).includes('world.three.ws')) return new Response(JSON.stringify({ protected: true, blueprints: [] }), { status: 200 });
			return new Response('{"status":"ok"}', { status: 200 });
		});
		const text = JSON.stringify(await probeForgeHealth());
		expect(text).not.toMatch(/run\.app|recon-secret|abc123xyz/);
	});
});
