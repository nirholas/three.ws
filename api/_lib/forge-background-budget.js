// Background Forge work yields to people.
//
// Why it exists. The showcase seed cron fires every minute and each submit costs
// one reference image from the text-to-image ladder and one 3D job on the one
// self-hosted L4. On 2026-12-08 the ladder's serving rung paced the whole
// service at about one image per 45 seconds (80 an hour) and the GPU finished a
// job in a p50 of 168 seconds (about 21 an hour). A cron that may try 60 submits
// an hour could take three quarters of the image rung and more than the whole
// GPU, and when the rung refused it with a stated wait it ignored the wait,
// counted the refusal as a lane failure and submitted again inside the same
// tick. Nothing capped what background work took from the people it was meant
// to showcase the product to.
//
// What it does. Every background job asks admitBackgroundJob() before it starts
// work, naming the shared resources it is about to use:
//   reference  one image from the text-to-image ladder
//   gpu        one 3D generation on the platform's own lanes
//   llm        one model call (the seed vision judge makes two per asset)
// and the answer is no when any of these hold:
//   off        FORGE_BACKGROUND=off: every background job stops
//   waiting    a provider stated a wait to a background request and it has not
//              passed (noteBackgroundWait); never retried before it ends
//   people     someone holds a place in the reference line, someone was refused
//              at the reference or submit step in the last 10 to 15 minutes, or
//              (gpu) a person's own generation is running right now
//   last_rung  one healthy image rung or fewer: every image goes to people
//   budget     background jobs together already used their share of the hour
// A yes reserves the units atomically (two workers can never both take the last
// one) and the caller hands back what it did not spend (releaseBackgroundUse).
//
// The share. FORGE_BACKGROUND_SHARE (default 0.2, at most 0.5) of each
// resource's hourly capacity:
//   reference  3600 s / the line's current interval between serves (measured,
//              else the provider's stated wait, else the keyless rung's 45 s)
//   gpu        FORGE_GPU_JOBS_PER_HOUR (default 21: 3600 / the 168 s p50 of the
//              self-hosted TRELLIS lane measured 2026-12-08)
//   llm        FORGE_LLM_CALLS_PER_HOUR (default 600, ten a minute)
//
// Storage. Counters and waits live in Upstash Redis so every instance shares one
// budget; without Redis (local dev, tests) they live in this instance's memory.
// When Redis is configured but erroring the answer is no: background work can
// always wait a tick, and an instance-local count would let every instance take
// the whole share.

import { getRedis } from './redis.js';
import { sql } from './db.js';
import { lineRate, REFERENCE_LINE, LINE_LIMITS } from './forge-line.js';
import { describeImageLadder } from './image-rung-breaker.js';
import { readRecentPressure } from './forge-events.js';

export const BACKGROUND_RESOURCES = Object.freeze(['reference', 'gpu', 'llm']);

const PREFIX = 'fc:bg:';
const USE_TTL_S = 2 * 3600;
// The longest stated wait honoured. A provider that says "come back tomorrow"
// is re-asked after an hour rather than silencing background work for a day.
export const MAX_WAIT_SECONDS = 3600;
export const DEFAULT_SHARE = 0.2;
export const MAX_SHARE = 0.5;
export const DEFAULT_GPU_JOBS_PER_HOUR = 21;
export const DEFAULT_LLM_CALLS_PER_HOUR = 600;
// A person's generation still marked generating after this long is past every
// warm lane's run time; counting it would hold background work off for good on
// one stuck row.
const USER_RUN_WINDOW_MINUTES = 15;

function envValue(name) {
	return typeof process !== 'undefined' ? process.env?.[name] : undefined;
}

function positiveNumber(name, fallback) {
	const raw = envValue(name);
	const n = raw == null || raw === '' ? NaN : Number(raw);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** True when FORGE_BACKGROUND turns all background generation off. */
export function backgroundOff() {
	return /^(0|off|false|no|disabled?)$/i.test(String(envValue('FORGE_BACKGROUND') ?? '').trim());
}

/** The fraction of each resource background jobs may use per hour. */
export function backgroundShare() {
	const raw = envValue('FORGE_BACKGROUND_SHARE');
	const n = raw == null || raw === '' ? NaN : Number(raw);
	if (!Number.isFinite(n)) return DEFAULT_SHARE;
	return Math.min(MAX_SHARE, Math.max(0, n));
}

function hourBucket(now) {
	return Math.floor(now / 3_600_000);
}

// ── Store ───────────────────────────────────────────────────────────────────

let memory = { uses: new Map(), waits: new Map() };

function memoryStore() {
	return {
		async used(res, bucket) {
			return memory.uses.get(`${res}:${bucket}`) || 0;
		},
		async reserve(res, bucket, limit, n) {
			const key = `${res}:${bucket}`;
			const next = (memory.uses.get(key) || 0) + n;
			if (next > limit) return false;
			memory.uses.set(key, next);
			return true;
		},
		async release(res, bucket, n) {
			const key = `${res}:${bucket}`;
			memory.uses.set(key, Math.max(0, (memory.uses.get(key) || 0) - n));
		},
		async waitUntil(res) {
			return memory.waits.get(res) || 0;
		},
		async raiseWait(res, until) {
			if (until > (memory.waits.get(res) || 0)) memory.waits.set(res, until);
		},
	};
}

function redisStore(r) {
	return {
		async used(res, bucket) {
			return Number(await r.get(`${PREFIX}use:${res}:${bucket}`)) || 0;
		},
		async reserve(res, bucket, limit, n) {
			const key = `${PREFIX}use:${res}:${bucket}`;
			const next = Number(await r.incrby(key, n));
			if (next === n) await r.expire(key, USE_TTL_S);
			if (next > limit) {
				await r.decrby(key, n);
				return false;
			}
			return true;
		},
		async release(res, bucket, n) {
			const key = `${PREFIX}use:${res}:${bucket}`;
			const next = Number(await r.decrby(key, n));
			if (next < 0) await r.set(key, '0', { ex: USE_TTL_S });
		},
		async waitUntil(res) {
			return Number(await r.get(`${PREFIX}wait:${res}`)) || 0;
		},
		async raiseWait(res, until, now) {
			const key = `${PREFIX}wait:${res}`;
			const current = Number(await r.get(key)) || 0;
			if (until > current) await r.set(key, String(until), { ex: Math.max(1, Math.ceil((until - now) / 1000)) });
		},
	};
}

function store() {
	const r = getRedis();
	return r ? { shared: true, s: redisStore(r) } : { shared: false, s: memoryStore() };
}

/** Empty the per-instance budget. Suites call this between cases. */
export function resetBackgroundBudget() {
	memory = { uses: new Map(), waits: new Map() };
}

// ── Readers ─────────────────────────────────────────────────────────────────

/**
 * Healthy image rungs: configured and with a closed breaker. A half-open rung is
 * being re-probed after failing and serves nobody reliably.
 * @param {Array<{configured?: boolean, state?: string}>|null} ladder
 */
export function healthyRungs(ladder) {
	if (!Array.isArray(ladder)) return null;
	return ladder.filter((r) => r?.configured && r.state === 'closed').length;
}

/** Hourly capacity per resource, from the measured pace where one exists. */
export function hourlyCapacity({ referenceIntervalMs } = {}) {
	const interval = Number(referenceIntervalMs) > 0 ? Number(referenceIntervalMs) : LINE_LIMITS.fallbackIntervalMs;
	return {
		reference: Math.floor(3_600_000 / interval),
		gpu: Math.floor(positiveNumber('FORGE_GPU_JOBS_PER_HOUR', DEFAULT_GPU_JOBS_PER_HOUR)),
		llm: Math.floor(positiveNumber('FORGE_LLM_CALLS_PER_HOUR', DEFAULT_LLM_CALLS_PER_HOUR)),
	};
}

/** Background units allowed per resource this hour. Zero reference images on the last rung. */
export function hourlyLimits({ capacity, share = backgroundShare(), lastRung = false }) {
	const limits = {};
	for (const res of BACKGROUND_RESOURCES) limits[res] = Math.floor((capacity[res] || 0) * share);
	if (lastRung) limits.reference = 0;
	return limits;
}

async function peopleGenerating() {
	const [row] = await sql`
		select count(*)::int as n from forge_creations
		where status = 'generating'
		  and internal is not true
		  and source is distinct from 'smoke'
		  and created_at > now() - make_interval(mins => ${USER_RUN_WINDOW_MINUTES})
	`;
	return Number(row?.n) || 0;
}

const DEFAULT_PROBES = {
	lineRate: () => lineRate(REFERENCE_LINE),
	imageLadder: () => describeImageLadder(),
	recentPressure: () => readRecentPressure(),
	peopleGenerating,
};

// ── Decisions ───────────────────────────────────────────────────────────────

/**
 * Why background work using `uses` must not start now, from what was read.
 * Pure. Returns the reasons in the order a person would want them: off first,
 * then a stated wait, then people, then capacity.
 */
export function yieldReasons({ uses, off, now, waits = {}, line = null, pressure = null, generating = 0, healthy = null, limits, used = {} }) {
	const reasons = [];
	if (off) return [{ code: 'background_off', detail: 'FORGE_BACKGROUND is off: background generation is switched off' }];
	for (const res of uses) {
		if ((waits[res] || 0) > now) {
			reasons.push({ code: 'stated_wait', resource: res, retry_at: new Date(waits[res]).toISOString(), detail: `a provider asked background ${res} work to wait until ${new Date(waits[res]).toISOString()}` });
		}
	}
	if (uses.includes('reference')) {
		if (line?.active) {
			reasons.push({ code: 'people_waiting', resource: 'reference', depth: line.depth || 0, detail: line.depth ? `${line.depth} ${line.depth === 1 ? 'person holds' : 'people hold'} a place in the reference line` : 'the reference rung stated a wait people are queued behind' });
		}
		const refused = Number(pressure?.by_stage?.reference) || 0;
		if (refused > 0) reasons.push({ code: 'people_throttled', resource: 'reference', count: refused, detail: `${refused} ${refused === 1 ? 'request was' : 'requests were'} refused at the reference image in the last ${pressure.window_minutes ?? 15} minutes` });
		if (healthy != null && healthy <= 1) reasons.push({ code: 'last_rung', resource: 'reference', healthy_rungs: healthy, detail: `${healthy} healthy image ${healthy === 1 ? 'rung' : 'rungs'}: every image goes to people` });
	}
	if (uses.includes('gpu')) {
		const refused = Number(pressure?.by_stage?.submit) || 0;
		if (refused > 0) reasons.push({ code: 'people_throttled', resource: 'gpu', count: refused, detail: `${refused} ${refused === 1 ? 'request was' : 'requests were'} refused at the 3D lane in the last ${pressure.window_minutes ?? 15} minutes` });
		if (generating > 0) reasons.push({ code: 'people_generating', resource: 'gpu', count: generating, detail: `${generating} ${generating === 1 ? 'person is' : 'people are'} generating right now` });
	}
	for (const res of uses) {
		const limit = limits?.[res] ?? 0;
		if (limit <= 0 && !reasons.some((r) => r.code === 'last_rung' && r.resource === res)) {
			reasons.push({ code: 'budget_zero', resource: res, detail: `the background share of ${res} is zero this hour` });
		} else if (limit > 0 && (used[res] || 0) >= limit) {
			reasons.push({ code: 'budget_spent', resource: res, used: used[res], limit, detail: `background jobs used ${used[res]} of their ${limit} ${res} units this hour` });
		}
	}
	return reasons;
}

/**
 * Units per resource from either form callers use: a list (one unit each, a
 * repeat adds one) or an object of counts ({ llm: 4 }).
 * @param {string[] | Record<string, number>} uses
 * @returns {Record<string, number>}
 */
export function normalizeUses(uses) {
	const out = {};
	const add = (res, n) => {
		const k = Math.floor(Number(n));
		if (BACKGROUND_RESOURCES.includes(res) && k > 0) out[res] = (out[res] || 0) + k;
	};
	if (Array.isArray(uses)) for (const res of uses) add(res, 1);
	else if (uses && typeof uses === 'object') for (const [res, n] of Object.entries(uses)) add(res, n);
	return out;
}

/**
 * Ask before any background job starts work.
 * @param {{ job: string, uses?: string[] | Record<string, number>, now?: number, probes?: Partial<typeof DEFAULT_PROBES> }} args
 * @returns {Promise<{ ok: true, ticket: { units: Record<string, number>, bucket: number, shared: boolean } } | { ok: false, state: 'off'|'yielding', code: string, reason: string, reasons: any[], retryAt: string|null }>}
 */
export async function admitBackgroundJob({ job, uses = [], now = Date.now(), probes = {} } = {}) {
	const units = normalizeUses(uses);
	const want = Object.keys(units);
	if (backgroundOff()) return refusal(job, [{ code: 'background_off', detail: 'FORGE_BACKGROUND is off: background generation is switched off' }], 'off');
	if (!want.length) return { ok: true, ticket: { units: {}, bucket: hourBucket(now), shared: false } };

	const p = { ...DEFAULT_PROBES, ...probes };
	const { shared, s } = store();
	const bucket = hourBucket(now);
	let waits;
	let used;
	try {
		const w = await Promise.all(want.map((res) => s.waitUntil(res)));
		const u = await Promise.all(want.map((res) => s.used(res, bucket)));
		waits = Object.fromEntries(want.map((res, i) => [res, w[i]]));
		used = Object.fromEntries(want.map((res, i) => [res, u[i]]));
	} catch (err) {
		return refusal(job, [{ code: 'budget_store_unavailable', detail: `the shared budget could not be read (${String(err?.message || err).slice(0, 120)}): waiting rather than guessing` }]);
	}
	// A stated wait answers on its own: nothing else needs reading.
	const statedWaits = yieldReasons({ uses: want, off: false, now, waits, limits: Object.fromEntries(want.map((r) => [r, 1])), used: {} });
	if (statedWaits.length) return refusal(job, statedWaits);

	const needsRef = want.includes('reference');
	const needsGpu = want.includes('gpu');
	const [line, ladder, pressure, generating] = await Promise.all([
		needsRef ? p.lineRate().catch(() => null) : null,
		needsRef ? p.imageLadder().catch(() => null) : null,
		needsRef || needsGpu ? p.recentPressure().catch(() => null) : null,
		// Unknown counts as busy: a database that cannot answer is no reason to
		// put a background job on the GPU ahead of people.
		needsGpu ? p.peopleGenerating().catch(() => 1) : 0,
	]);
	const healthy = healthyRungs(ladder);
	const limits = hourlyLimits({ capacity: hourlyCapacity({ referenceIntervalMs: line?.intervalMs }), lastRung: healthy != null && healthy <= 1 });
	const reasons = yieldReasons({ uses: want, off: false, now, waits, line, pressure, generating, healthy, limits, used });
	if (reasons.length) return refusal(job, reasons);

	// Reserve every unit or none.
	const taken = {};
	const giveBack = async () => {
		for (const [res, n] of Object.entries(taken)) await s.release(res, bucket, n).catch(() => {});
	};
	try {
		for (const res of want) {
			if (!(await s.reserve(res, bucket, limits[res], units[res]))) {
				await giveBack();
				return refusal(job, [{ code: 'budget_spent', resource: res, limit: limits[res], detail: `background jobs used their ${limits[res]} ${res} units this hour` }]);
			}
			taken[res] = units[res];
		}
	} catch (err) {
		await giveBack();
		return refusal(job, [{ code: 'budget_store_unavailable', detail: `the shared budget could not be written (${String(err?.message || err).slice(0, 120)}): waiting rather than guessing` }]);
	}
	return { ok: true, ticket: { units: taken, bucket, shared } };
}

function refusal(job, reasons, state = 'yielding') {
	const first = reasons[0];
	const retryAt = reasons.map((r) => r.retry_at).filter(Boolean).sort().pop() || null;
	return {
		ok: false,
		state,
		code: first.code,
		reason: `${job}: ${first.detail}`,
		reasons,
		retryAt,
	};
}

/**
 * Hand back units a job reserved but did not spend (a refused submit, a lane
 * that never needed the reference rung, a row the tick had no time for).
 * `uses` takes the same forms as admitBackgroundJob; omitted, everything still
 * held goes back. Releasing into the bucket the units came from keeps an hour
 * boundary from crediting the next hour, and a ticket never gives back more
 * than it holds.
 */
export async function releaseBackgroundUse(ticket, uses = null) {
	if (!ticket?.units) return;
	const back = uses == null ? { ...ticket.units } : normalizeUses(uses);
	const { s } = store();
	for (const [res, n] of Object.entries(back)) {
		const k = Math.min(n, ticket.units[res] || 0);
		if (k <= 0) continue;
		ticket.units[res] -= k;
		if (!ticket.units[res]) delete ticket.units[res];
		try {
			await s.release(res, ticket.bucket, k);
		} catch {
			/* the counter expires with its hour */
		}
	}
}

/**
 * A provider told a background request to wait. No background job using
 * `resource` starts again until the wait has passed. Returns the time it ends.
 */
export async function noteBackgroundWait(resource, seconds, { now = Date.now() } = {}) {
	const s = Math.min(MAX_WAIT_SECONDS, Math.max(1, Math.ceil(Number(seconds) || 0)));
	const until = now + s * 1000;
	try {
		await store().s.raiseWait(resource, until, now);
	} catch {
		// The shared store is down: admitBackgroundJob refuses on the same
		// failure, so the wait is still honoured.
	}
	return until;
}

/**
 * The background block for the Forge health endpoint: on, off or yielding, why,
 * and how much of this hour's share is spent. Reuses the image ladder the
 * health probe already read and never queries the database (a person's running
 * generation is checked at admission only), so the endpoint stays cheap.
 */
export async function describeBackground({ imageLadder = null, now = Date.now(), probes = {} } = {}) {
	const p = { ...DEFAULT_PROBES, ...probes };
	const share = backgroundShare();
	const { shared, s } = store();
	const bucket = hourBucket(now);
	const [line, pressure] = await Promise.all([p.lineRate().catch(() => null), p.recentPressure().catch(() => null)]);
	const healthy = healthyRungs(imageLadder);
	const capacity = hourlyCapacity({ referenceIntervalMs: line?.intervalMs });
	const limits = hourlyLimits({ capacity, share, lastRung: healthy != null && healthy <= 1 });
	let waits = {};
	let used = {};
	let storeError = null;
	try {
		const w = await Promise.all(BACKGROUND_RESOURCES.map((res) => s.waitUntil(res)));
		const u = await Promise.all(BACKGROUND_RESOURCES.map((res) => s.used(res, bucket)));
		waits = Object.fromEntries(BACKGROUND_RESOURCES.map((res, i) => [res, w[i]]));
		used = Object.fromEntries(BACKGROUND_RESOURCES.map((res, i) => [res, u[i]]));
	} catch (err) {
		storeError = String(err?.message || err).slice(0, 120);
	}
	const off = backgroundOff();
	const reasons = storeError
		? [{ code: 'budget_store_unavailable', detail: `the shared budget could not be read (${storeError})` }]
		: yieldReasons({ uses: ['reference', 'gpu'], off, now, waits, line, pressure, healthy, limits, used });
	const budget = {};
	for (const res of BACKGROUND_RESOURCES) budget[res] = { used: used[res] ?? null, limit: limits[res], capacity_per_hour: capacity[res] };
	const waitingUntil = Object.values(waits).filter((t) => t > now).sort((a, b) => b - a)[0];
	return {
		state: off ? 'off' : reasons.length ? 'yielding' : 'on',
		reasons,
		share,
		budget,
		reference_interval_ms: line?.intervalMs ?? null,
		healthy_image_rungs: healthy,
		waiting_until: waitingUntil ? new Date(waitingUntil).toISOString() : null,
		shared_store: shared,
	};
}
