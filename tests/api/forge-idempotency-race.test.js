/**
 * Two copies of one generation request that arrive together make one job and
 * one allowance charge, never two.
 *
 * A double-click, a phone that lost signal and retried, an SDK retry policy and
 * a proxy that timed out all send the same POST /api/forge twice under the same
 * Idempotency-Key. On a service with one GPU behind its main lane and one
 * reference image every 45 seconds, each duplicate that starts a second
 * generation wastes minutes of capacity and spends the person's allowance
 * twice. This pins, at the real handler with only the network boundary stubbed:
 *
 *   - two same-key requests issued at the same instant: one worker call, one
 *     allowance charge, and the loser collects the winner's job;
 *   - the same race while the first is still painting its reference image;
 *   - a key belongs to one account: another account's identical key and body is
 *     its own job, and never returns the first account's job;
 *   - the same key with a different body is refused while the first runs;
 *   - a first attempt that failed before a job existed frees the key;
 *   - the store that remembers keys being unreadable or throwing never fails
 *     the request (fail open) and never lets the duplicate through.
 *
 * The lane is TRELLIS.2: a plain GCP lane with no failover or health gate in
 * front of it, so only the idempotency layer can collapse two submits into one.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// A duplicate that is wrongly let through waits on a worker hand-off nobody
// releases; fail it in seconds rather than at the suite's two-minute default.
vi.setConfig({ testTimeout: 20_000 });
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

// The account is whatever the request names, so two accounts can race.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async (req) => ({ id: req.headers['x-test-user'] || 'forge-race-user' }),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		MODEL_TRELLIS2_URL: 'https://trellis2.example.run.app',
		GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

// Worker hand-off (network boundary). Each call is held open until the test
// releases it, so a duplicate genuinely arrives while the first is running.
const held = [];
let reached = [];
let failNextSubmit = false;
const gcpSubmit = vi.fn(async ({ params }) => {
	if (failNextSubmit) {
		failNextSubmit = false;
		throw new Error('worker unreachable');
	}
	const n = gcpSubmit.mock.calls.length;
	await new Promise((resolve) => {
		held.push(resolve);
		reached.shift()?.();
	});
	return { extJobId: `gcpjob-race-${n}`, viewsUsed: params.images.length, multiview: false };
});
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ submit: gcpSubmit }),
}));

// Text-to-image boundary: optionally held open, to race inside the reference step.
let holdReference = null;
const textToImage = vi.fn(async () => {
	if (holdReference) await holdReference.promise;
	return { imageUrl: 'https://cdn.example/ref.png', model: 'flux' };
});
vi.mock('../../api/_mcp3d/text-to-image.js', () => ({
	textToImage: (...a) => textToImage(...a),
	synthesizeTurnaroundViews: vi.fn(async () => []),
}));

// The prompt director is not under test and is fail-soft: its chain refuses at
// once and the prompt goes on unchanged, with no call to a real LLM.
vi.mock('../../api/_lib/llm.js', async (orig) => ({
	...(await orig()),
	llmComplete: vi.fn(async () => {
		throw new Error('llm chain offline in this test');
	}),
}));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => `creation-${randomUUID()}`),
	materializeCreation: vi.fn(async () => null),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

vi.mock('../../api/_lib/forge-lane-health.js', () => ({
	laneHealthSnapshot: vi.fn(async () => ({ statusMap: {}, byId: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
	laneCooldownKey: (id) => `forge-lane:${id}`,
}));

vi.mock('../../api/_lib/forge-image-validate.js', () => ({
	validateForgeImage: vi.fn(async () => ({ ok: true })),
}));

// The allowance: every charge and every refund is counted.
const charge = vi.fn(async () => ({ success: true, remaining: 10, reset: Date.now() + 1000 }));
const refund = vi.fn(async () => {});
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			// TRELLIS.2 is a free lane (mcp3dGenerateFreeTiered); both limiters count.
			mcp3dGenerate: (...a) => charge(...a),
			mcp3dGenerateRefund: (...a) => refund(...a),
			mcp3dGenerateFreeTiered: (...a) => charge(...a),
			mcp3dGenerateFreeRefund: (...a) => refund(...a),
		},
		clientIp: () => '203.0.113.21',
	};
});

// The key store's own boundary. Only the forge's idempotency records are
// affected, so the rest of the handler keeps its normal cache.
let storeMode = 'ok'; // 'ok' | 'reads-miss' | 'throws'
vi.mock('../../api/_lib/cache.js', async (importActual) => {
	const actual = await importActual();
	const isIdem = (key) => String(key).startsWith('forge:idem:');
	return {
		...actual,
		cacheGetFresh: async (key) => {
			if (isIdem(key) && storeMode === 'reads-miss') return null;
			if (isIdem(key) && storeMode === 'throws') throw new Error('store unreachable');
			return actual.cacheGetFresh(key);
		},
		cacheSetIfAbsent: async (key, ...rest) => {
			if (isIdem(key) && storeMode === 'throws') throw new Error('store unreachable');
			return actual.cacheSetIfAbsent(key, ...rest);
		},
		cacheSet: async (key, ...rest) => {
			if (isIdem(key) && storeMode === 'throws') throw new Error('store unreachable');
			return actual.cacheSet(key, ...rest);
		},
		cacheDel: async (key) => {
			if (isIdem(key) && storeMode === 'throws') throw new Error('store unreachable');
			return actual.cacheDel(key);
		},
	};
});

const { default: handler } = await import('../../api/forge.js');

function makeReq(body, key, user) {
	return {
		method: 'POST',
		url: '/api/forge',
		headers: {
			'content-type': 'application/json',
			'x-forge-client': 'race-tester',
			'idempotency-key': key,
			...(user ? { 'x-test-user': user } : {}),
		},
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

// A response that emits 'finish' when it ends, like a real ServerResponse, so
// the allowance hand-back that listens for it (refundUnlessServed) runs.
function makeRes() {
	const res = new EventEmitter();
	Object.assign(res, {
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
			this.emit('finish');
		},
	});
	return res;
}

async function post(body, key, user) {
	const res = makeRes();
	await handler(makeReq(body, key, user), res);
	return res;
}

// Resolves once `n` worker submits are being held.
function untilHeld(n) {
	if (held.length >= n) return Promise.resolve();
	return new Promise((resolve) => {
		const check = () => (held.length >= n ? resolve() : reached.push(check));
		reached.push(check);
	});
}

function releaseAll() {
	while (held.length) held.shift()();
}

const IMAGE_BODY = {
	image_urls: ['https://cdn.example/front.png'],
	path: 'image',
	tier: 'standard',
	backend: 'trellis2',
	seed: 515151,
	progress_id: 'progress-race-1',
	skip_validation: true,
};

const TEXT_BODY = {
	prompt: 'a brass teapot with a curled spout',
	path: 'image',
	tier: 'standard',
	backend: 'trellis2',
	seed: 616161,
	progress_id: 'progress-race-2',
};

beforeEach(() => {
	gcpSubmit.mockClear();
	textToImage.mockClear();
	charge.mockClear();
	refund.mockClear();
	held.length = 0;
	reached = [];
	holdReference = null;
	failNextSubmit = false;
	storeMode = 'ok';
});

describe('POST /api/forge: two same-key requests at the same instant', () => {
	it('start one job and charge the allowance once; the second collects the first job', async () => {
		const key = randomUUID();
		// Both leave before either has been answered: a true double submit.
		const a = post(IMAGE_BODY, key);
		const b = post(IMAGE_BODY, key);
		await untilHeld(1);
		const loser = await Promise.race([a, b]);
		expect(loser.statusCode).toBe(409);
		expect(loser.body.error).toBe('idempotency_in_progress');

		releaseAll();
		const [ra, rb] = await Promise.all([a, b]);
		const winner = ra === loser ? rb : ra;
		expect(winner.statusCode).toBe(200);
		expect(winner.body.job_id).toBeTruthy();

		// The page's retry of the 409 (same key, same body) gets the first job.
		const again = await post(IMAGE_BODY, key);
		expect(again.statusCode).toBe(200);
		expect(again.body.job_id).toBe(winner.body.job_id);
		expect(again.headers['idempotent-replayed']).toBe('true');

		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
		expect(refund).not.toHaveBeenCalled();
	});

	it('collapse to one job while the first is still painting its reference image', async () => {
		let release;
		holdReference = { promise: new Promise((r) => (release = r)) };
		const key = randomUUID();
		const a = post(TEXT_BODY, key);
		// Wait until the first is inside the reference step.
		await vi.waitFor(() => expect(textToImage).toHaveBeenCalledTimes(1));
		const dup = await post(TEXT_BODY, key);
		expect(dup.statusCode).toBe(409);
		expect(dup.body.error).toBe('idempotency_in_progress');
		expect(textToImage).toHaveBeenCalledTimes(1);

		release();
		await untilHeld(1);
		releaseAll();
		const first = await a;
		expect(first.statusCode).toBe(200);

		const again = await post(TEXT_BODY, key);
		expect(again.body.job_id).toBe(first.body.job_id);
		expect(textToImage).toHaveBeenCalledTimes(1);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
	});
});

describe('POST /api/forge: a key is scoped to its account and its body', () => {
	it('the same key and body from another account is that account’s own job, never the first one', async () => {
		const key = randomUUID();
		const alice = post(IMAGE_BODY, key, 'alice');
		await untilHeld(1);
		releaseAll();
		const a = await alice;
		expect(a.statusCode).toBe(200);

		const bob = post(IMAGE_BODY, key, 'bob');
		await untilHeld(1);
		releaseAll();
		const b = await bob;
		expect(b.statusCode).toBe(200);
		expect(b.headers['idempotent-replayed']).toBeUndefined();
		expect(b.body.job_id).toBeTruthy();
		expect(b.body.job_id).not.toBe(a.body.job_id);
		expect(gcpSubmit).toHaveBeenCalledTimes(2);
	});

	it('the same key with a different body is refused while the first is still running', async () => {
		const key = randomUUID();
		const first = post(IMAGE_BODY, key);
		await untilHeld(1);
		const other = await post({ ...IMAGE_BODY, image_urls: ['https://cdn.example/other.png'] }, key);
		expect(other.statusCode).toBe(422);
		expect(other.body.error).toBe('idempotency_key_reused');
		releaseAll();
		expect((await first).statusCode).toBe(200);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
	});
});

describe('POST /api/forge: failures and an unavailable key store', () => {
	it('a first attempt that failed before a job existed lets the retry try again', async () => {
		const key = randomUUID();
		failNextSubmit = true;
		const failed = await post(IMAGE_BODY, key);
		expect(failed.statusCode).toBeGreaterThanOrEqual(400);
		expect(failed.body.job_id).toBeFalsy();

		const retry = post(IMAGE_BODY, key);
		await untilHeld(1);
		releaseAll();
		const ok = await retry;
		expect(ok.statusCode).toBe(200);
		expect(ok.body.job_id).toBeTruthy();
		expect(ok.headers['idempotent-replayed']).toBeUndefined();
		// The failed attempt's charge was handed back; the retry's stands.
		expect(charge).toHaveBeenCalledTimes(2);
		expect(refund).toHaveBeenCalledTimes(1);
	});

	it('a duplicate that cannot read the claim it lost is told to wait, not run a second job', async () => {
		// The store answers the claim (the first request holds the key) but its
		// reads miss: a GET that failed over to an empty local fallback.
		storeMode = 'reads-miss';
		const key = randomUUID();
		const first = post(IMAGE_BODY, key);
		await untilHeld(1);
		const dup = await Promise.race([post(IMAGE_BODY, key), untilHeld(2).then(() => 'a second job reached the worker')]);
		expect(dup).not.toBe('a second job reached the worker');
		expect(dup.statusCode).toBe(409);
		expect(dup.body.error).toBe('idempotency_in_progress');
		releaseAll();
		expect((await first).statusCode).toBe(200);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
	});

	it('a key store that throws never fails the request, and still holds back a same-instance duplicate', async () => {
		storeMode = 'throws';
		const key = randomUUID();
		const first = post(IMAGE_BODY, key);
		const startedOrAnswered = await Promise.race([untilHeld(1).then(() => 'started'), first]);
		expect(startedOrAnswered === 'started' ? 'started' : `answered ${startedOrAnswered.statusCode}`).toBe('started');
		const dup = await Promise.race([post(IMAGE_BODY, key), untilHeld(2).then(() => 'a second job reached the worker')]);
		expect(dup).not.toBe('a second job reached the worker');
		expect(dup.statusCode).toBe(409);
		expect(dup.body.error).toBe('idempotency_in_progress');
		releaseAll();
		const ok = await first;
		expect(ok.statusCode).toBe(200);
		expect(ok.body.job_id).toBeTruthy();
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
	});
});
