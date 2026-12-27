// Background Forge work yields to people (work order 182, 2026-12-08).
//
// The showcase seed cron fired every minute, and each submit spends one image
// from the text-to-image ladder (paced at about one per 45 s, 80 an hour) and
// one 3D job on the single self-hosted L4 (p50 168 s, about 21 an hour). When
// the reference rung refused a seed with a stated wait, the cron ignored the
// wait, counted the refusal as a lane failure toward its circuit breaker, and
// submitted again on the very next tick (and again inside the same tick at a
// batch above one). Nothing capped what background work took from people, and
// nothing could switch it off without a deploy.
//
// These cases drive the real module and the real cron handlers. The database is
// a recording stub, fetch is stubbed per case, and the line, the budget and the
// circuit breaker run on their per-instance memory stores (no Redis here).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queries = [];
let pendingCount = 0;
let peopleRunning = 0;
vi.mock('../../api/_lib/db.js', () => ({
	sql: (strings, ...values) => {
		const text = strings.join('?');
		queries.push({ text, values });
		if (/count\(\*\)::int as count from forge_seed_jobs where status = 'pending'/.test(text)) return Promise.resolve([{ count: pendingCount }]);
		if (/from forge_creations[\s\S]*status = 'generating'[\s\S]*internal is not true/.test(text)) return Promise.resolve([{ n: peopleRunning }]);
		if (/insert into users/.test(text)) return Promise.resolve([{ id: `user-${queries.length}` }]);
		return Promise.resolve([]);
	},
	isDbUnavailableError: () => false,
}));
vi.mock('../../api/_lib/cron-auth.js', () => ({ requireCron: () => true }));
const renderBatch = vi.fn(async () => ({ results: [], claimed: 0, rendered: 0, failed: 0, aborted: null }));
vi.mock('../../api/_lib/forge-thumbs.js', () => ({
	coverage: async () => ({ total: 10, covered: 2, missing: 8, exhausted: 0 }),
	renderBatch: (...a) => renderBatch(...a),
	upgradeLegacyBatch: async () => null,
}));
vi.mock('../../api/_lib/forge-store.js', async (importOriginal) => ({ ...(await importOriginal()), forgeStoreEnabled: () => true }));
vi.mock('../../api/_lib/r2.js', async (importOriginal) => ({ ...(await importOriginal()), objectStorageConfigured: () => true }));

const budget = await import('../../api/_lib/forge-background-budget.js');
const { admitBackgroundJob, releaseBackgroundUse, noteBackgroundWait, describeBackground, resetBackgroundBudget } = budget;
const { resetMemoryLine, backgroundThrottled, admitToLine, lineThrottled, REFERENCE_LINE } = await import('../../api/_lib/forge-line.js');
const { circuitState, circuitRecordSuccess } = await import('../../api/_lib/forge-scale.js');
const seedCron = (await import('../../api/cron/forge-seed-cron.js')).default;
const visionCron = (await import('../../api/cron/forge-seed-vision-cron.js')).default;
const thumbCron = (await import('../../api/cron/forge-thumbnail-backfill.js')).default;
const variantsCron = (await import('../../api/cron/forge-web-variants.js')).default;

const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);
const closed = (rung) => ({ rung, configured: true, state: 'closed' });
const quiet = {
	lineRate: async () => ({ depth: 0, saturatedUntil: 0, active: false, intervalMs: 45_000 }),
	imageLadder: async () => [closed('vertex'), { rung: 'nim', configured: true, state: 'half_open' }, closed('pollinations')],
	recentPressure: async () => ({ window_minutes: 15, by_stage: {} }),
	peopleGenerating: async () => 0,
};

function makeRes() {
	return {
		statusCode: 0,
		body: null,
		headersSent: false,
		writableEnded: false,
		setHeader() {},
		getHeader() {},
		status(code) { this.statusCode = code; return this; },
		end(payload) {
			this.writableEnded = true;
			if (payload && this.body === null) {
				try { this.body = JSON.parse(payload); } catch { this.body = payload; }
			}
			return this;
		},
		json(payload) { this.body = payload; return this; },
	};
}

async function run(handler, url) {
	const res = makeRes();
	await handler({ method: 'GET', url, headers: {} }, res);
	return res.body;
}

const ENV_KEYS = ['FORGE_BACKGROUND', 'FORGE_BACKGROUND_SHARE', 'FORGE_GPU_JOBS_PER_HOUR', 'SEED_CRON_BATCH', 'GOOGLE_CLOUD_PROJECT', 'GCP_SERVICE_ACCOUNT_JSON', 'CRON_SECRET'];
let savedEnv;

beforeEach(async () => {
	savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	for (const k of ENV_KEYS) delete process.env[k];
	// Two healthy rungs (Vertex and the keyless one) so the seed path is not on
	// its last rung unless a case says so.
	process.env.GOOGLE_CLOUD_PROJECT = 'test-project';
	process.env.GCP_SERVICE_ACCOUNT_JSON = '{"client_email":"t@test","private_key":"k"}';
	process.env.CRON_SECRET = 'seed-secret';
	queries.length = 0;
	pendingCount = 0;
	peopleRunning = 0;
	renderBatch.mockClear();
	resetBackgroundBudget();
	resetMemoryLine();
	await circuitRecordSuccess('forge-seed');
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (savedEnv[k] === undefined) delete process.env[k];
		else process.env[k] = savedEnv[k];
	}
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

// Every POST the seed cron makes to /api/forge, answered with `reply`.
function stubForge(reply) {
	const posts = [];
	vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
		if ((init.method || 'GET') === 'POST' && String(url).endsWith('/api/forge')) {
			posts.push(JSON.parse(init.body));
			const { status, body } = typeof reply === 'function' ? reply(posts.length) : reply;
			return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		}
		return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
	}));
	return posts;
}

const yieldReply = { status: 503, body: { error: 'forge_yielding', error_description: 'People are waiting for the reference image.', retry_after: 90 } };
const rungReply = { status: 429, body: { error: 'rate_limited', error_description: 'The image provider asked us to wait.', retry_after: 45 } };
const jobReply = { status: 200, body: { status: 'queued', job_id: 'job-1', creation_id: 'c-1', backend: 'trellis_selfhost' } };

describe('the seed cron honours a stated wait', () => {
	it('does not count a yield as a lane failure, stops the tick, and does not submit again until the wait ends', async () => {
		vi.useFakeTimers({ now: T0, toFake: ['Date'] });
		process.env.SEED_CRON_BATCH = '4';
		const posts = stubForge(yieldReply);

		const first = await run(seedCron, '/api/cron/forge-seed-cron');
		// The two paced submit slots go out together; after the refusal no slot
		// submits again in this tick (it used to keep going until the batch of
		// four was spent, every one into the same refusal).
		expect(posts).toHaveLength(2);
		expect((await circuitState('forge-seed')).failures).toBe(0);
		expect(first.new_jobs[0]).toMatchObject({ skipped: true });
		// The seed account minted for the refused submit is removed.
		expect(queries.some((q) => /delete from users/.test(q.text))).toBe(true);

		// The next minute's tick is inside the 90 s wait: nothing is sent.
		vi.setSystemTime(T0 + 60_000);
		const second = await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(2);
		expect(second.new_jobs[0]).toMatchObject({ skipped: true });
		expect(second.new_jobs[0].reason).toMatch(/wait/);

		// Once the wait has passed the cron tries again.
		vi.setSystemTime(T0 + 91_000);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts.length).toBeGreaterThan(2);
	});

	it('honours the retry_after of a rung 429 the same way', async () => {
		vi.useFakeTimers({ now: T0, toFake: ['Date'] });
		const posts = stubForge(rungReply);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(1);
		expect((await circuitState('forge-seed')).failures).toBe(0);
		vi.setSystemTime(T0 + 30_000);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(1);
		vi.setSystemTime(T0 + 46_000);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(2);
	});

	it('still counts a real lane failure toward the circuit breaker', async () => {
		const posts = stubForge({ status: 502, body: { error: 'upstream_failed' } });
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(1);
		expect((await circuitState('forge-seed')).failures).toBe(1);
	});
});

describe('the seed cron yields to people', () => {
	it('submits nothing while a person holds a place in the reference line', async () => {
		await lineThrottled(REFERENCE_LINE, 'person-1', { retryAfterSeconds: 30 });
		await admitToLine(REFERENCE_LINE, 'person-2');
		const posts = stubForge(jobReply);
		const body = await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(0);
		expect(body.new_jobs[0]).toMatchObject({ skipped: true });
		// No seed account is minted for a submit that never happens.
		expect(queries.some((q) => /insert into users/.test(q.text))).toBe(false);
	});

	it('submits nothing while a person is generating', async () => {
		peopleRunning = 1;
		const posts = stubForge(jobReply);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(0);
	});

	it('submits when nobody is waiting and records the job', async () => {
		const posts = stubForge(jobReply);
		const body = await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(1);
		expect(body.new_jobs[0]).toMatchObject({ ok: true, job_id: 'job-1' });
	});
});

describe('admitBackgroundJob', () => {
	it('admits a job when nobody is waiting and capacity is free', async () => {
		const d = await admitBackgroundJob({ job: 'seed', uses: ['reference', 'gpu'], now: T0, probes: quiet });
		expect(d.ok).toBe(true);
		expect(d.ticket.units).toEqual({ reference: 1, gpu: 1 });
	});

	it('yields while someone holds a place in the reference line', async () => {
		const d = await admitBackgroundJob({
			job: 'seed',
			uses: ['reference'],
			now: T0,
			probes: { ...quiet, lineRate: async () => ({ depth: 2, saturatedUntil: T0 + 30_000, active: true, intervalMs: 45_000 }) },
		});
		expect(d).toMatchObject({ ok: false, state: 'yielding', code: 'people_waiting' });
	});

	it('yields while people were refused at the reference image in the last minutes', async () => {
		const d = await admitBackgroundJob({
			job: 'seed',
			uses: ['reference'],
			now: T0,
			probes: { ...quiet, recentPressure: async () => ({ window_minutes: 12, by_stage: { reference: 3 } }) },
		});
		expect(d).toMatchObject({ ok: false, code: 'people_throttled' });
		expect(d.reason).toMatch(/3 requests were refused at the reference image in the last 12 minutes/);
	});

	it('keeps the GPU for a person who is generating, and for anyone refused at the lane', async () => {
		const busy = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0, probes: { ...quiet, peopleGenerating: async () => 2 } });
		expect(busy).toMatchObject({ ok: false, code: 'people_generating' });
		const refused = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0, probes: { ...quiet, recentPressure: async () => ({ by_stage: { submit: 1 } }) } });
		expect(refused).toMatchObject({ ok: false, code: 'people_throttled', reasons: [expect.objectContaining({ resource: 'gpu' })] });
		const unknown = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0, probes: { ...quiet, peopleGenerating: async () => { throw new Error('db down'); } } });
		expect(unknown).toMatchObject({ ok: false, code: 'people_generating' });
	});

	it('stops at the stated hourly fraction of each resource and hands back what was not spent', async () => {
		process.env.FORGE_BACKGROUND_SHARE = '0.2';
		// 21 GPU jobs an hour by default: 20% is 4.
		const tickets = [];
		for (let i = 0; i < 4; i++) {
			const d = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + i, probes: quiet });
			expect(d.ok).toBe(true);
			tickets.push(d.ticket);
		}
		const fifth = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + 5, probes: quiet });
		expect(fifth).toMatchObject({ ok: false, code: 'budget_spent' });
		expect(fifth.reason).toMatch(/used 4 of their 4 gpu units this hour/);

		// A submit that was refused hands its unit back, and the next one fits.
		await releaseBackgroundUse(tickets[0]);
		expect((await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + 6, probes: quiet })).ok).toBe(true);

		// A new hour is a new budget.
		expect((await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + 3_600_000, probes: quiet })).ok).toBe(true);
	});

	it('sizes the reference budget from the line\'s measured pace', async () => {
		// 45 s between serves is 80 images an hour; 20% is 16.
		let ok = 0;
		for (let i = 0; i < 20; i++) {
			if ((await admitBackgroundJob({ job: 'seed', uses: ['reference'], now: T0, probes: quiet })).ok) ok++;
		}
		expect(ok).toBe(16);
		resetBackgroundBudget();
		// A measured 9 s pace is 400 an hour; 20% is 80.
		const fast = { ...quiet, lineRate: async () => ({ depth: 0, saturatedUntil: 0, active: false, intervalMs: 9_000 }) };
		ok = 0;
		for (let i = 0; i < 100; i++) if ((await admitBackgroundJob({ job: 'seed', uses: ['reference'], now: T0, probes: fast })).ok) ok++;
		expect(ok).toBe(80);
	});

	it('reserves all units or none', async () => {
		process.env.FORGE_GPU_JOBS_PER_HOUR = '5'; // 20% of 5 is 1
		expect((await admitBackgroundJob({ job: 'a', uses: ['reference', 'gpu'], now: T0, probes: quiet })).ok).toBe(true);
		const second = await admitBackgroundJob({ job: 'b', uses: ['reference', 'gpu'], now: T0, probes: quiet });
		expect(second).toMatchObject({ ok: false, code: 'budget_spent' });
		const d = await describeBackground({ imageLadder: await quiet.imageLadder(), now: T0, probes: quiet });
		// The refused job's reference unit was handed back.
		expect(d.budget.reference.used).toBe(1);
		expect(d.budget.gpu.used).toBe(1);
	});

	it('gives background jobs no reference image while the ladder is down to its last rung', async () => {
		const lastRung = { ...quiet, imageLadder: async () => [{ rung: 'vertex', configured: true, state: 'open' }, { rung: 'nim', configured: true, state: 'half_open' }, closed('pollinations')] };
		const ref = await admitBackgroundJob({ job: 'seed', uses: ['reference', 'gpu'], now: T0, probes: lastRung });
		expect(ref).toMatchObject({ ok: false, code: 'last_rung' });
		// A job that needs no image (a rig, a judge) is not held by the ladder.
		expect((await admitBackgroundJob({ job: 'rig', uses: ['gpu'], now: T0, probes: lastRung })).ok).toBe(true);
	});

	it('honours a stated wait until it has passed, and caps it at an hour', async () => {
		const until = await noteBackgroundWait('reference', 120, { now: T0 });
		expect(until).toBe(T0 + 120_000);
		const during = await admitBackgroundJob({ job: 'seed', uses: ['reference'], now: T0 + 60_000, probes: quiet });
		expect(during).toMatchObject({ ok: false, code: 'stated_wait', retryAt: new Date(T0 + 120_000).toISOString() });
		// The wait is the reference rung's: GPU-only work is not held by it.
		expect((await admitBackgroundJob({ job: 'rig', uses: ['gpu'], now: T0 + 60_000, probes: quiet })).ok).toBe(true);
		expect((await admitBackgroundJob({ job: 'seed', uses: ['reference'], now: T0 + 121_000, probes: quiet })).ok).toBe(true);

		await noteBackgroundWait('gpu', 86_400, { now: T0 });
		const capped = await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + 3_599_000, probes: quiet });
		expect(capped.code).toBe('stated_wait');
		expect((await admitBackgroundJob({ job: 'seed', uses: ['gpu'], now: T0 + 3_601_000, probes: quiet })).ok).toBe(true);
	});

	it('a shorter stated wait never shortens a longer one', async () => {
		await noteBackgroundWait('reference', 300, { now: T0 });
		await noteBackgroundWait('reference', 10, { now: T0 + 1000 });
		expect((await admitBackgroundJob({ job: 'seed', uses: ['reference'], now: T0 + 60_000, probes: quiet })).code).toBe('stated_wait');
	});

	it('counts units for a job that spends several (two judge calls per asset)', async () => {
		process.env.FORGE_BACKGROUND_SHARE = '0.01'; // 1% of 600 LLM calls is 6
		const a = await admitBackgroundJob({ job: 'vision', uses: { llm: 4 }, now: T0, probes: quiet });
		expect(a.ok).toBe(true);
		expect((await admitBackgroundJob({ job: 'vision', uses: { llm: 4 }, now: T0, probes: quiet })).code).toBe('budget_spent');
		await releaseBackgroundUse(a.ticket, { llm: 2 });
		expect((await admitBackgroundJob({ job: 'vision', uses: { llm: 4 }, now: T0, probes: quiet })).ok).toBe(true);
	});

	it('a zero share stops every resource', async () => {
		process.env.FORGE_BACKGROUND_SHARE = '0';
		const d = await admitBackgroundJob({ job: 'vision', uses: { llm: 2 }, now: T0, probes: quiet });
		expect(d).toMatchObject({ ok: false, code: 'budget_zero' });
	});
});

describe('one switch turns all background generation off', () => {
	beforeEach(() => {
		process.env.FORGE_BACKGROUND = 'off';
	});

	it('the module refuses every job with state off', async () => {
		for (const uses of [['reference', 'gpu'], { llm: 2 }, []]) {
			const d = await admitBackgroundJob({ job: 'any', uses, now: T0, probes: quiet });
			expect(d).toMatchObject({ ok: false, state: 'off', code: 'background_off' });
		}
	});

	it('the seed cron starts nothing and mints no account', async () => {
		const posts = stubForge(jobReply);
		const body = await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(0);
		expect(queries.some((q) => /insert into users/.test(q.text))).toBe(false);
		expect(body.new_jobs[0]).toMatchObject({ skipped: true, reason: expect.stringMatching(/off/) });
	});

	it('the vision cron claims no row and calls no judge', async () => {
		const body = await run(visionCron, '/api/cron/forge-seed-vision-cron');
		expect(queries.some((q) => /vision_lease_until = now\(\)/.test(q.text))).toBe(false);
		expect(body).toMatchObject({ ok: true, claimed: 0, background: 'off' });
	});

	it('the thumbnail backfill renders nothing', async () => {
		const body = await run(thumbCron, '/api/cron/forge-thumbnail-backfill');
		expect(renderBatch).not.toHaveBeenCalled();
		expect(body).toMatchObject({ ok: true, rendered: 0, background: 'off' });
	});

	it('the web variants pass claims nothing', async () => {
		const body = await run(variantsCron, '/api/cron/forge-web-variants');
		expect(queries.some((q) => /web_glb_key/.test(q.text))).toBe(false);
		expect(body).toMatchObject({ ok: true, processed: 0, background: 'off' });
	});

	it('the health block says off', async () => {
		const d = await describeBackground({ imageLadder: await quiet.imageLadder(), now: T0, probes: quiet });
		expect(d.state).toBe('off');
	});
});

describe('describeBackground', () => {
	it('reads on when nothing holds background work back', async () => {
		const d = await describeBackground({ imageLadder: await quiet.imageLadder(), now: T0, probes: quiet });
		expect(d).toMatchObject({ state: 'on', reasons: [], share: 0.2, healthy_image_rungs: 2 });
		expect(d.budget.reference).toEqual({ used: 0, limit: 16, capacity_per_hour: 80 });
		expect(d.budget.gpu).toEqual({ used: 0, limit: 4, capacity_per_hour: 21 });
	});

	it('reads yielding, with the reason, while a stated wait runs', async () => {
		await noteBackgroundWait('reference', 90, { now: T0 });
		const d = await describeBackground({ imageLadder: await quiet.imageLadder(), now: T0 + 1000, probes: quiet });
		expect(d.state).toBe('yielding');
		expect(d.reasons[0].code).toBe('stated_wait');
		expect(d.waiting_until).toBe(new Date(T0 + 90_000).toISOString());
	});

	it('reads yielding with a zero reference limit on the last rung', async () => {
		const d = await describeBackground({ imageLadder: [closed('pollinations')], now: T0, probes: quiet });
		expect(d.state).toBe('yielding');
		expect(d.budget.reference.limit).toBe(0);
		expect(d.reasons.map((r) => r.code)).toContain('last_rung');
	});
});

describe('a background refusal recorded by /api/forge also holds the cron', () => {
	it('the seed cron does not race a wait the forge handler recorded for a background request', async () => {
		await backgroundThrottled(60);
		const posts = stubForge(jobReply);
		await run(seedCron, '/api/cron/forge-seed-cron');
		expect(posts).toHaveLength(0);
	});
});
