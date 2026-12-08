/**
 * The scene kit's fairness gate (api/forge-batch.js kind 'kit', docs/scene-kit.md).
 *
 * A kit is background work on the shared image rung. These drive the real
 * batch handler and the real waiting line (api/_lib/forge-line.js, on its
 * per-instance store) and replace only the network boundaries: the self-call
 * to /api/forge (global fetch), Redis for the batch record (an in-memory store
 * that honours SET NX), the account lookup and the NemoGuard text screen.
 *
 * What they pin:
 *   - an interactive visitor who is waiting on the image rung mid-kit is served
 *     before the kit's next object is submitted;
 *   - a visitor who races in after the kit's own check still wins: /api/forge
 *     answers the kit `forge_yielding`, which is a yield, never a refusal;
 *   - a kit never takes a place in the line and says it is background work;
 *   - one object at a time, at most 12 objects, one running kit per account;
 *   - the kit lives server-side on the account: it comes back after a reload,
 *     only for its owner, and it can be cancelled.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

// The batch record's store. It refuses the waiting line's keys and has no
// sorted-set commands, so the whole line runs on its own per-instance store (the
// fallback it uses when Redis fails) instead of half in each.
const store = new Map();
const lineKey = (key) => {
	if (String(key).startsWith('fc:line:')) throw new Error('line keys are not stored here');
};
vi.mock('../api/_lib/redis.js', () => ({
	getRedis: () => ({
		async set(key, value, opts = {}) {
			lineKey(key);
			if (opts.nx && store.has(key)) return null;
			store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
			return 'OK';
		},
		async get(key) {
			lineKey(key);
			return store.has(key) ? store.get(key) : null;
		},
		async del(key) {
			return store.delete(key) ? 1 : 0;
		},
	}),
}));

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		forgeBatchSubmit: vi.fn(async () => ({ success: true })),
		forgeBatchStatus: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '203.0.113.9',
}));

let currentUser = { id: 'acct-kit' };
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => currentUser,
}));

vi.mock('../api/_lib/comp-access.js', () => ({
	resolveCompAccess: async () => ({ comped: false }),
	COMP_TIER: { rateMultiplier: 4 },
}));

vi.mock('../api/_lib/content-safety.js', () => ({
	screenText: vi.fn(async () => ({ checked: true, flagged: false, categories: [] })),
}));

const { default: handler, MAX_KIT_ITEMS, MAX_REFUSALS } = await import('../api/forge-batch.js');
const { REFERENCE_LINE, admitToLine, lineThrottled, lineServed, lineRate, backgroundThrottled, resetMemoryLine } = await import('../api/_lib/forge-line.js');

function req(method, url, body) {
	return {
		method,
		url,
		headers: { host: 'three.ws', 'x-forwarded-proto': 'https', 'content-type': 'application/json', cookie: '__Host-sid=s' },
		on(event, cb) {
			if (event === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function res() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b ? JSON.parse(b) : null;
		},
	};
}

async function call(method, url, body) {
	const r = res();
	await handler(req(method, url, body), r);
	return r;
}

const reply = (status, data, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Map(Object.entries(headers)), json: async () => data });

// What reached the image rung, in order: 'kit:<prompt>' for a kit object,
// 'visitor' for the interactive request.
let events;
let submits;
let jobs;
let onSubmit;
function installForge() {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			const u = String(url);
			if (init.method === 'POST' && u.endsWith('/api/forge')) {
				const body = JSON.parse(init.body);
				submits.push({ body, headers: init.headers });
				const answer = await onSubmit(body, submits.length);
				if (answer.ok) events.push(`kit:${body.prompt}`);
				return answer;
			}
			const jobId = decodeURIComponent(u.split('job=')[1] || '');
			return reply(200, jobs.get(jobId) || { status: 'queued' });
		}),
	);
}

let now;
beforeEach(() => {
	store.clear();
	resetMemoryLine();
	currentUser = { id: 'acct-kit' };
	events = [];
	submits = [];
	jobs = new Map();
	onSubmit = (body, n) => reply(200, { job_id: `job-${n}`, status: 'queued' });
	now = 1_800_000_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	installForge();
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function kitBody(names) {
	return {
		items: names.map((n) => ({ prompt: `a ${n.toLowerCase()}. Style: weathered pirate cove, warm lantern light.` })),
		kit: {
			idea: 'a pirate cove',
			style: 'weathered pirate cove, warm lantern light',
			objects: names.map((name, i) => ({ name, size_m: 0.5 + i * 0.25 })),
		},
	};
}
const cove = kitBody(['Treasure Chest', 'Rowboat', 'Lantern Post']);
const poll = (id) => call('GET', `/api/forge-batch?batch=${id}`);
const later = (ms) => {
	now += ms;
};

describe('an interactive visitor beats the kit to the image rung', () => {
	it('serves a visitor who arrives mid-kit before the kit submits its next object', async () => {
		const start = await call('POST', '/api/forge-batch', cove);
		expect(start.statusCode).toBe(200);
		expect(start.body.kind).toBe('kit');
		expect(events).toEqual([`kit:${cove.items[0].prompt}`]);

		// Mid-kit, a visitor's request is refused by the image rung with a stated
		// wait (what api/forge.js does through referenceThrottled): they now hold
		// the first place in line.
		later(5_000);
		const visitor = await lineThrottled(REFERENCE_LINE, 'acct:visitor', { retryAfterSeconds: 20 });
		expect(visitor).toMatchObject({ action: 'queued', position: 1 });

		// The kit's first object finishes. The next poll would start object 2, but
		// someone is waiting: the kit yields and nothing is submitted.
		jobs.set('job-1', { status: 'done', glb_url: 'https://cdn.example/chest.glb' });
		later(5_000);
		const paused = await poll(start.body.batch_id);
		expect(submits).toHaveLength(1);
		expect(paused.body.items.map((i) => i.status)).toEqual(['done', 'waiting', 'pending']);
		expect(paused.body.items[1]).toMatchObject({ yielding: true });
		expect(paused.body.items[1].message).toMatch(/1 person is in line/);

		// The stated wait has passed but the visitor has not come back yet: the
		// kit still does not jump in front of them.
		later(25_000);
		await poll(start.body.batch_id);
		expect(submits).toHaveLength(1);

		// The visitor checks back, takes the rung and is served.
		later(1_000);
		const turn = await admitToLine(REFERENCE_LINE, 'acct:visitor');
		expect(turn).toEqual({ action: 'proceed', inLine: true });
		events.push('visitor');
		await lineServed(REFERENCE_LINE, 'acct:visitor');

		// Only now does the kit submit its next object.
		later(20_000);
		const resumed = await poll(start.body.batch_id);
		expect(submits).toHaveLength(2);
		expect(events).toEqual([`kit:${cove.items[0].prompt}`, 'visitor', `kit:${cove.items[1].prompt}`]);
		expect(resumed.body.items.map((i) => i.status)).toEqual(['done', 'queued', 'pending']);
		expect(resumed.body.items[1].yielding).toBeUndefined();
	});

	it('treats a visitor who races in after the kit checked as a yield, never a refusal', async () => {
		// The line was empty when the kit looked, but /api/forge's own gate saw a
		// visitor and answered the background request with forge_yielding.
		onSubmit = (body, n) =>
			n === 1
				? reply(503, { error: 'forge_yielding', retry_after: 30, message: 'People are waiting for the image step.' }, { 'retry-after': '30' })
				: reply(200, { job_id: `job-${n}`, status: 'queued' });
		const start = await call('POST', '/api/forge-batch', cove);
		expect(submits).toHaveLength(1);
		expect(submits[0].headers['x-forge-background']).toBe('kit');
		const item = start.body.items[0];
		expect(item).toMatchObject({ status: 'waiting', yielding: true });
		expect(item.refusals).toBeUndefined();
		expect(item.attempts).toBe(0);

		later(31_000);
		const next = await poll(start.body.batch_id);
		expect(submits).toHaveLength(2);
		expect(next.body.items[0].status).toBe('queued');
	});

	it('waits out a busy image provider instead of failing the object', async () => {
		onSubmit = (body, n) =>
			n <= MAX_REFUSALS + 2
				? reply(429, { error: 'rate_limited', limit: 'provider_busy', retry_after: 20, message: 'The 3D generator is busy.' })
				: reply(200, { job_id: `job-${n}`, status: 'queued' });
		const start = await call('POST', '/api/forge-batch', cove);
		for (let i = 0; i < MAX_REFUSALS + 1; i++) {
			later(21_000);
			await poll(start.body.batch_id);
		}
		expect(submits).toHaveLength(MAX_REFUSALS + 2);
		const waiting = await poll(start.body.batch_id);
		expect(waiting.body.items[0]).toMatchObject({ status: 'waiting', yielding: true });
		later(21_000);
		const running = await poll(start.body.batch_id);
		expect(running.body.items[0].status).toBe('queued');
		expect(running.body.summary.failed).toBe(0);
	});

	it('never takes a place in the line', async () => {
		await call('POST', '/api/forge-batch', cove);
		// A visitor arriving now walks straight to the rung: nobody is ahead.
		expect(await admitToLine(REFERENCE_LINE, 'acct:visitor')).toEqual({ action: 'proceed', inLine: false });
		// And a plain batch is not background work.
		currentUser = { id: 'acct-batch' };
		await call('POST', '/api/forge-batch', { items: [{ prompt: 'a clay pot' }] });
		expect(submits.at(-1).headers['x-forge-background']).toBeUndefined();
	});
});

describe('kit limits', () => {
	const names = (n) => Array.from({ length: n }, (_, i) => `Crate ${i + 1}`);

	it(`holds at most ${MAX_KIT_ITEMS} objects`, async () => {
		const over = await call('POST', '/api/forge-batch', kitBody(names(MAX_KIT_ITEMS + 1)));
		expect(over.statusCode).toBe(400);
		expect(over.body).toMatchObject({ error: 'too_many_items', max_items: MAX_KIT_ITEMS });
		expect(submits).toHaveLength(0);

		const full = await call('POST', '/api/forge-batch', kitBody(names(MAX_KIT_ITEMS)));
		expect(full.statusCode).toBe(200);
		expect(full.body.items).toHaveLength(MAX_KIT_ITEMS);
		expect(submits).toHaveLength(1);
	});

	it('keeps a plain batch at its own cap of 8', async () => {
		const batch = await call('POST', '/api/forge-batch', { items: names(9).map((n) => ({ prompt: n })) });
		expect(batch.statusCode).toBe(400);
		expect(batch.body.max_items).toBe(8);
	});

	it('runs one kit per account at a time', async () => {
		const first = await call('POST', '/api/forge-batch', cove);
		const second = await call('POST', '/api/forge-batch', kitBody(['Anchor', 'Barrel', 'Cannon', 'Flag']));
		expect(second.statusCode).toBe(409);
		expect(second.body).toMatchObject({ error: 'batch_in_progress', batch_id: first.body.batch_id });
		expect(submits).toHaveLength(1);
		// Another account is not held behind it.
		currentUser = { id: 'acct-other' };
		const other = await call('POST', '/api/forge-batch', kitBody(['Anchor', 'Barrel', 'Cannon', 'Flag']));
		expect(other.statusCode).toBe(200);
	});

	it('refuses a kit whose objects do not match its items', async () => {
		const bad = kitBody(['Chest', 'Rowboat']);
		bad.kit.objects.pop();
		const r1 = await call('POST', '/api/forge-batch', bad);
		expect(r1).toMatchObject({ statusCode: 400, body: { error: 'invalid_kit' } });
		const tiny = kitBody(['Chest', 'Rowboat']);
		tiny.kit.objects[1].size_m = 0;
		const r2 = await call('POST', '/api/forge-batch', tiny);
		expect(r2.body.message).toMatch(/Object 2 needs a size/);
		expect(submits).toHaveLength(0);
	});
});

describe('kit state lives on the account', () => {
	it('comes back after a reload with every object, only for its owner', async () => {
		const start = await call('POST', '/api/forge-batch', cove);
		const back = await call('GET', '/api/forge-batch?latest=1&kind=kit');
		expect(back.statusCode).toBe(200);
		expect(back.body).toMatchObject({ batch_id: start.body.batch_id, kind: 'kit', kit: { idea: 'a pirate cove' } });
		expect(back.body.items.map((i) => [i.name, i.size_m])).toEqual([
			['Treasure Chest', 0.5],
			['Rowboat', 0.75],
			['Lantern Post', 1],
		]);
		// Internal bookkeeping stays server-side.
		expect(back.body.items[0].body).toBeUndefined();

		// The plain-batch resume does not pick up a kit.
		const batches = await call('GET', '/api/forge-batch?latest=1');
		expect(batches.body.batch_id).toBeNull();

		currentUser = { id: 'acct-stranger' };
		const stranger = await call('GET', '/api/forge-batch?latest=1&kind=kit');
		expect(stranger.body.batch_id).toBeNull();
		const peek = await poll(start.body.batch_id);
		expect(peek.statusCode).toBe(404);
	});

	it('cancels every object that has not started, including one that is yielding, and frees the slot', async () => {
		const start = await call('POST', '/api/forge-batch', cove);
		await lineThrottled(REFERENCE_LINE, 'acct:visitor', { retryAfterSeconds: 20 });
		jobs.set('job-1', { status: 'done', glb_url: 'https://cdn.example/chest.glb' });
		later(2_000);
		const paused = await poll(start.body.batch_id);
		expect(paused.body.items[1].yielding).toBe(true);

		const cancelled = await call('POST', `/api/forge-batch?batch=${start.body.batch_id}&action=cancel`);
		expect(cancelled.statusCode).toBe(200);
		expect(cancelled.body.items.map((i) => i.status)).toEqual(['done', 'cancelled', 'cancelled']);
		expect(cancelled.body.items[1].yielding).toBeUndefined();
		expect(cancelled.body.status).toBe('partial');

		const again = await call('POST', '/api/forge-batch', kitBody(['Anchor', 'Barrel', 'Cannon', 'Flag']));
		expect(again.statusCode).toBe(200);
	});
});

describe('the line pace a kit reads and the wait it leaves behind', () => {
	it('reads the line without joining it: published, then stated, then measured', async () => {
		expect(await lineRate(REFERENCE_LINE, { now })).toMatchObject({ depth: 0, active: false, intervalMs: 45_000, basis: 'published', waitAheadMs: 0 });

		await backgroundThrottled(120, { now });
		const stated = await lineRate(REFERENCE_LINE, { now });
		expect(stated).toMatchObject({ depth: 0, active: true, intervalMs: 120_000, basis: 'stated', waitAheadMs: 120_000 });

		resetMemoryLine();
		for (const [i, t] of [0, 60_000, 120_000].entries()) {
			const who = `visitor-${i}`;
			await admitToLine(REFERENCE_LINE, who, { now: now + t });
			await lineServed(REFERENCE_LINE, who, { now: now + t });
		}
		const measured = await lineRate(REFERENCE_LINE, { now: now + 120_000 });
		expect(measured).toMatchObject({ basis: 'measured', intervalMs: 60_000, depth: 0 });
	});

	it('a background refusal makes the next visitor wait in line instead of racing the rung', async () => {
		await backgroundThrottled(90, { now });
		const decision = await admitToLine(REFERENCE_LINE, 'visitor', { now });
		expect(decision.action).toBe('queued');
		expect(decision.etaSeconds).toBeGreaterThanOrEqual(90);
	});
});
