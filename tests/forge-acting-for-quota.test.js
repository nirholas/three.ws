/**
 * The per-X-user daily bucket through the real POST /api/forge handler. Rigging
 * is the shortest real path to a GPU submit, and it charges the subject through
 * the same chargeActingFor step a generation does, right after the account's
 * own hourly charge. The subject limiter is the real one on its in-memory
 * fallback; the provider, the store and the account-level breakers are
 * replaced so the test watches only what the subject bucket decides.
 */
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const SERVICE = '0f8c2b6e-4a1d-4c3e-9b7a-1d2e3f4a5b6c';
const HUMAN = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

const who = vi.hoisted(() => ({ user: null }));
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => who.user,
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		REPLICATE_API_TOKEN: 'test-token',
		REPLICATE_RERIG_MODEL: 'example/rigger',
		FORGE_SERVICE_ACCOUNT_IDS: SERVICE,
		FORGE_X_SUBJECT_DAILY: '2',
	});
	delete process.env.GCP_RECONSTRUCTION_KEY;
	delete process.env.UPSTASH_REDIS_REST_URL;
	delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

vi.mock('node:dns', async (importActual) => {
	const actual = await importActual();
	const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
	return { ...actual, default: { ...actual, promises: { ...actual.promises, lookup } }, promises: { ...actual.promises, lookup } };
});

const provider = vi.hoisted(() => ({ busy: false, n: 0 }));
const submit = vi.fn(async () => {
	if (provider.busy) throw Object.assign(new Error('busy'), { code: 'rate_limited' });
	provider.n += 1;
	return { extJobId: `abcdef${String(provider.n).padStart(10, '0')}` };
});
vi.mock('../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({ supportsMode: (m) => m === 'rerig', submit }),
}));

const createCreation = vi.fn(async () => 'creation-1');
vi.mock('../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: (...a) => createCreation(...a),
	materializeCreation: vi.fn(),
	markFailed: vi.fn(),
	findByJob: vi.fn(async () => null),
}));

const hourlyRefund = vi.fn(async () => true);
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateRefund: (...a) => hourlyRefund(...a),
			mcp3dGenerateGlobal: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateGlobalRefund: vi.fn(async () => true),
		},
		clientIp: () => '203.0.113.9',
	};
});

vi.mock('../api/_lib/fetch-model.js', async (importActual) => {
	const actual = await importActual();
	const { figureFetchResult } = await import('./helpers/rig-box-glb.js');
	return {
		...actual,
		fetchModel: async (url, opts) => (url === 'https://cdn.example/model.glb' ? figureFetchResult(url) : actual.fetchModel(url, opts)),
	};
});

vi.mock('../api/_lib/forge-scale.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		dailyPaidAllowed: vi.fn(async () => ({ ok: true, used: 1, limit: 30, resetAt: Date.now() + 3_600_000 })),
		dailyPaidRefund: vi.fn(async () => true),
	};
});

const { default: handler } = await import('../api/forge.js');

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
		removeHeader(name) {
			delete this.headers[String(name).toLowerCase()];
		},
		end(body) {
			this.body = body ? JSON.parse(String(body)) : null;
			this.headersSent = true;
			this.writableEnded = true;
			this.emit('finish');
		},
	});
	return res;
}

function makeReq(headers = {}) {
	const buf = Buffer.from(JSON.stringify({ glb_url: 'https://cdn.example/model.glb' }));
	const req = Readable.from([buf]);
	req.method = 'POST';
	req.url = '/api/forge?action=rig';
	req.headers = { 'content-type': 'application/json', 'content-length': String(buf.length), authorization: 'Bearer sk_live_bot', ...headers };
	return req;
}

async function rig(subject, headers = {}) {
	const res = makeRes();
	await handler(makeReq(subject ? { 'x-three-acting-for': subject, ...headers } : headers), res);
	await new Promise((r) => setTimeout(r, 0));
	return res;
}

let seq = 0;
const freshSubject = () => `x:${Date.now()}${(seq += 1)}`;

beforeEach(() => {
	who.user = { id: SERVICE, source: 'bearer', scope: '' };
	provider.busy = false;
	submit.mockClear();
	createCreation.mockClear();
	hourlyRefund.mockClear();
});

describe('per-X-user daily allowance on POST /api/forge', () => {
	it('records the subject on the creation it writes', async () => {
		const subject = freshSubject();
		const res = await rig(subject);
		expect(res.statusCode).toBe(200);
		expect(createCreation).toHaveBeenCalledWith(expect.objectContaining({ userId: SERVICE, actingFor: subject }));
	});

	it('answers 429 subject_quota_exceeded with Retry-After once the subject used its allowance, and hands the hourly charge back', async () => {
		const subject = freshSubject();
		expect((await rig(subject)).statusCode).toBe(200);
		expect((await rig(subject)).statusCode).toBe(200);
		const over = await rig(subject);
		expect(over.statusCode).toBe(429);
		expect(over.body).toMatchObject({ error: 'subject_quota_exceeded', subject, limit: 2 });
		expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
		expect(Number(over.headers['retry-after'])).toBeLessThanOrEqual(86_400);
		expect(submit).toHaveBeenCalledTimes(2);
		expect(hourlyRefund).toHaveBeenCalledTimes(1);

		// Another X user behind the same key still has their own allowance.
		expect((await rig(freshSubject())).statusCode).toBe(200);
	});

	it('refunds the subject when the request delivers nothing', async () => {
		const subject = freshSubject();
		provider.busy = true;
		const busy = await rig(subject);
		expect(busy.statusCode).toBe(429);
		expect(busy.body.error).not.toBe('subject_quota_exceeded');
		provider.busy = false;
		// Both of today's generations are still there.
		expect((await rig(subject)).statusCode).toBe(200);
		expect((await rig(subject)).statusCode).toBe(200);
		expect((await rig(subject)).body.error).toBe('subject_quota_exceeded');
	});

	it('does not count requests without the header against any subject', async () => {
		for (let i = 0; i < 3; i++) expect((await rig(null)).statusCode).toBe(200);
		expect(createCreation).toHaveBeenLastCalledWith(expect.objectContaining({ actingFor: null }));
	});

	it('refuses the header from an account that is not allowlisted before any charge', async () => {
		who.user = { id: HUMAN, source: 'bearer', scope: '' };
		const res = await rig(freshSubject());
		expect(res.statusCode).toBe(403);
		expect(res.body.error).toBe('acting_for_not_allowed');
		expect(submit).not.toHaveBeenCalled();
	});

	it('refuses a malformed subject with 400', async () => {
		const res = await rig('x:12a');
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('invalid_acting_for');
		expect(submit).not.toHaveBeenCalled();
	});

	it('scopes Idempotency-Key to the subject: one key, two X users, two jobs', async () => {
		const k = `key-${Date.now()}`;
		const a = await rig(freshSubject(), { 'idempotency-key': k });
		const b = await rig(freshSubject(), { 'idempotency-key': k });
		expect(a.statusCode).toBe(200);
		expect(b.statusCode).toBe(200);
		expect(b.headers['idempotent-replayed']).toBeUndefined();
		expect(submit).toHaveBeenCalledTimes(2);
	});
});
