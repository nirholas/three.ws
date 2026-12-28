// Paid-lane circuit breaking and automatic fallback to the free lanes.
//
// Production, 2026-12-27 (GET /api/forge?health=1 and 24 h of app logs): the
// platform Replicate account answered 402 about 200 times in a day. The breaker
// that should have stopped that held the paid lane for five minutes under a key
// (forge-replicate-paid) that neither the health report nor the lane-health
// router reads, so health listed `trellis` as `in_rotation` beside its own probe
// saying "out of credit", the health-aware router fell back to it whenever the
// free lanes were cooling, and every five minutes a real request paid the 402
// again. The hosted NVIDIA TRELLIS lane answered 504 on all 199 calls that day
// and was cooled for 30 s at a time, so text prompts kept paying its ~32 s
// gateway timeout before reaching the free Hugging Face lane that served them.
//
// Runs against the in-memory cache fallback (no Redis), so no network.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.REDIS_URL;

const {
	notePaidLaneFailure,
	notePaidLaneProbe,
	paidLaneDown,
	paidLaneSkippedError,
	isPaidAccountRefusal,
	REPLICATE_PAID_COOLDOWN_KEY,
	PAID_ACCOUNT_COOLDOWN_SECONDS,
} = await import('../../api/_lib/forge-capacity.js');
const { laneCooldownKey, laneCooling, laneHealthSnapshot, resetLaneHealthCache } = await import('../../api/_lib/forge-lane-health.js');
const { providerCooldownEntry, clearProviderCooldown, markProviderCooldown } = await import('../../api/_lib/provider-health.js');
const { defaultBackendForHealthAware } = await import('../../api/_lib/forge-tiers.js');
const {
	NIM_TRELLIS_COOLDOWN_KEY,
	NIM_FORGE_MAX_STREAK_COOLDOWN_SECONDS,
	noteNimLaneFailure,
	noteNimLaneSuccess,
	nimStreakCooldownSeconds,
} = await import('../../api/_lib/nvcf-lane-health.js');

const LANE_ENV = ['HF_TOKEN', 'NVIDIA_API_KEY', 'REPLICATE_API_TOKEN', 'FORGE_HOSTED_FIRST', 'FORGE_SELFHOST_PRIMARY', 'MODEL_TRELLIS2_URL', 'GCP_HUNYUAN3D_URL', 'GCP_RECONSTRUCTION_KEY'];
const saved = {};

async function clearAll() {
	await Promise.all(
		[REPLICATE_PAID_COOLDOWN_KEY, NIM_TRELLIS_COOLDOWN_KEY, laneCooldownKey('trellis'), laneCooldownKey('nvidia'), laneCooldownKey('huggingface')].map((k) =>
			clearProviderCooldown(k),
		),
	);
	await noteNimLaneSuccess();
	resetLaneHealthCache();
}

beforeEach(async () => {
	for (const v of LANE_ENV) {
		saved[v] = process.env[v];
		delete process.env[v];
	}
	// The production lane set on 2026-12-27: free HF Spaces, free NVIDIA NIM
	// (text only), and the paid Replicate account. No self-host worker.
	process.env.HF_TOKEN = 'hf_test';
	process.env.NVIDIA_API_KEY = 'nvapi-test';
	process.env.REPLICATE_API_TOKEN = 'r8_test';
	await clearAll();
});

afterEach(async () => {
	for (const v of LANE_ENV) {
		if (saved[v] === undefined) delete process.env[v];
		else process.env[v] = saved[v];
	}
	await clearAll();
});

// The free Spaces lane runs a Tencent model, so the territory rule
// (forge-territory.js) only routes it for a known, unrestricted country.
const US = 'US';

const secondsLeft = (entry) => Math.round((entry.until - Date.now()) / 1000);

describe('paid lane: 402 / 401 / 403 trip it out of rotation', () => {
	it('a 402 holds the paid account down for at least 30 minutes, not five', async () => {
		expect(await notePaidLaneFailure({ providerStatus: 402, message: 'replicate 402' })).toBe(true);
		expect(await paidLaneDown()).toBe(true);
		const entry = await providerCooldownEntry(REPLICATE_PAID_COOLDOWN_KEY);
		expect(entry.reason).toBe('auth');
		expect(secondsLeft(entry)).toBeGreaterThanOrEqual(1800 - 2);
		expect(PAID_ACCOUNT_COOLDOWN_SECONDS).toBeGreaterThanOrEqual(1800);
		expect(PAID_ACCOUNT_COOLDOWN_SECONDS).toBeLessThanOrEqual(3600);
	});

	it('trips the lane key the health report and the router read, with reason auth', async () => {
		await notePaidLaneFailure({ providerStatus: 402 });
		expect(await laneCooling('trellis')).toBe(true);
		const entry = await providerCooldownEntry(laneCooldownKey('trellis'));
		expect(entry.reason).toBe('auth');
		expect(secondsLeft(entry)).toBeGreaterThanOrEqual(1800 - 2);
	});

	it('a rejected platform key (401 / 403) trips the lane the same way: it does not heal by itself', async () => {
		for (const status of [401, 403]) {
			await clearAll();
			expect(isPaidAccountRefusal({ providerStatus: status })).toBe(true);
			expect(await notePaidLaneFailure({ providerStatus: status })).toBe(true);
			expect(await paidLaneDown()).toBe(true);
			expect(await laneCooling('trellis')).toBe(true);
		}
		expect(isPaidAccountRefusal({ code: 'invalid_key' })).toBe(true);
	});

	it('a throttle or a 5xx is not an account failure and leaves the lane alone', async () => {
		for (const err of [{ providerStatus: 429 }, { providerStatus: 503 }, { code: 'provider_unreachable' }]) {
			expect(await notePaidLaneFailure(err)).toBe(false);
		}
		expect(await paidLaneDown()).toBe(false);
		expect(await laneCooling('trellis')).toBe(false);
	});

	it('the health probe trips the lane on 402 and clears it the moment the account works again', async () => {
		await notePaidLaneProbe(402);
		expect(await paidLaneDown()).toBe(true);
		expect(await laneCooling('trellis')).toBe(true);

		await notePaidLaneProbe(422); // schema rejection after auth + billing: the account can run jobs
		expect(await paidLaneDown()).toBe(false);
		expect(await laneCooling('trellis')).toBe(false);
	});

	it('a healthy probe never clears a cooldown that was not an account failure', async () => {
		await markProviderCooldown(laneCooldownKey('trellis'), 90, 'health');
		await notePaidLaneProbe(422);
		expect(await laneCooling('trellis')).toBe(true);
	});

	it('a later short failure never shortens the 30 minute trip', async () => {
		await notePaidLaneFailure({ providerStatus: 402 });
		const { markLaneUnhealthy } = await import('../../api/_lib/forge-lane-health.js');
		await markLaneUnhealthy('trellis'); // the generic 90 s submit-failure cooldown
		const entry = await providerCooldownEntry(laneCooldownKey('trellis'));
		expect(entry.reason).toBe('auth');
		expect(secondsLeft(entry)).toBeGreaterThanOrEqual(1800 - 2);
	});
});

describe('router: automatic fallback to the free lanes, never into a tripped paid lane', () => {
	it('the lane-health snapshot reports a tripped paid lane down', async () => {
		await notePaidLaneFailure({ providerStatus: 402 });
		const snap = await laneHealthSnapshot(['trellis', 'huggingface']);
		expect(snap.statusMap.trellis).toBe('down');
		expect(snap.statusMap.huggingface).toBe('unknown');
	});

	it('with every free lane cooling and the paid lane tripped, a photo goes to the free lane, not the 402', () => {
		const pick = defaultBackendForHealthAware('image', 'standard', true, { huggingface: 'down', trellis: 'down' }, null, US);
		expect(pick).toBe('huggingface');
	});

	it('with every free lane cooling and the paid lane tripped, a text prompt goes to a free lane, not the 402', () => {
		const pick = defaultBackendForHealthAware('image', 'standard', false, { huggingface: 'down', nvidia: 'down', trellis: 'down' }, null, US);
		expect(['huggingface', 'nvidia']).toContain(pick);
	});

	it('keeps the documented paid last resort while the paid account is healthy', () => {
		const pick = defaultBackendForHealthAware('image', 'standard', true, { huggingface: 'down' }, null, US);
		expect(pick).toBe('trellis');
	});
});

describe('hosted NVIDIA TRELLIS lane: repeated gateway failures back off', () => {
	it('escalates 30 s, 60 s, 120 s ... up to the cap, then resets on a success', async () => {
		expect(nimStreakCooldownSeconds(30, 1)).toBe(30);
		expect(nimStreakCooldownSeconds(30, 2)).toBe(60);
		expect(nimStreakCooldownSeconds(30, 3)).toBe(120);
		expect(nimStreakCooldownSeconds(30, 50)).toBe(NIM_FORGE_MAX_STREAK_COOLDOWN_SECONDS);
		expect(NIM_FORGE_MAX_STREAK_COOLDOWN_SECONDS).toBe(1800);
	});

	it('each consecutive 504 cools the lane for longer', async () => {
		const seen = [];
		for (let i = 0; i < 4; i++) {
			await noteNimLaneFailure({ code: 'provider_error', providerStatus: 504 });
			seen.push(secondsLeft(await providerCooldownEntry(NIM_TRELLIS_COOLDOWN_KEY)));
		}
		expect(seen[0]).toBeGreaterThanOrEqual(29);
		expect(seen[0]).toBeLessThanOrEqual(31);
		for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
		expect(seen[3]).toBeGreaterThanOrEqual(239);

		await noteNimLaneSuccess();
		await clearProviderCooldown(NIM_TRELLIS_COOLDOWN_KEY);
		await noteNimLaneFailure({ code: 'provider_error', providerStatus: 504 });
		expect(secondsLeft(await providerCooldownEntry(NIM_TRELLIS_COOLDOWN_KEY))).toBeLessThanOrEqual(31);
	});

	it('a cooling NIM lane reads down to the router, so text prompts skip its 504 and go to the free HF lane', async () => {
		await noteNimLaneFailure({ code: 'provider_error', providerStatus: 504 });
		resetLaneHealthCache();
		const snap = await laneHealthSnapshot(['huggingface', 'nvidia']);
		expect(snap.statusMap.nvidia).toBe('down');
		process.env.FORGE_HOSTED_FIRST = 'true';
		const pick = defaultBackendForHealthAware('image', 'standard', false, snap.statusMap, null, US);
		expect(pick).toBe('huggingface');
	});

	it('a prompt NVIDIA rejects (caller fault) neither cools the lane nor grows the streak', async () => {
		expect(await noteNimLaneFailure({ providerStatus: 422 })).toBe(false);
		expect(await providerCooldownEntry(NIM_TRELLIS_COOLDOWN_KEY)).toBeNull();
	});
});

describe('a skipped submit is not a new refusal', () => {
	// Counted as one, each request that skipped the lane restarted its half hour,
	// so under steady traffic a topped-up account never came back by itself.
	it('leaves the pause where it was, and does not start one', async () => {
		expect(await notePaidLaneFailure(paidLaneSkippedError())).toBe(false);
		expect(await paidLaneDown()).toBe(false);
		await markProviderCooldown(REPLICATE_PAID_COOLDOWN_KEY, 40, 'auth');
		const before = (await providerCooldownEntry(REPLICATE_PAID_COOLDOWN_KEY)).until;
		await notePaidLaneFailure(paidLaneSkippedError());
		expect((await providerCooldownEntry(REPLICATE_PAID_COOLDOWN_KEY)).until).toBe(before);
	});
});
