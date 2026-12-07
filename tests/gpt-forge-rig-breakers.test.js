/**
 * POST /api/gpt-forge?action=rig (the ChatGPT surface's copy of the rig tool)
 * drives the same platform-paid GCP/Replicate rigging as /api/forge?action=rig,
 * so it honours the same breakers: the global hourly ceiling and the per-account
 * daily paid ceiling, both checked before the model is downloaded, and both
 * handed back when the preflight refuses the model or the rig job fails.
 *
 * Ported 2026-12-07 from deba79614c, 24cf34c3ab and 17b6ea279a, which fixed
 * api/forge.js only. Before the port a ChatGPT caller could rig without limit
 * (only the per-account hourly cap applied) and a failed rig kept its slot.
 */
import { EventEmitter } from 'node:events';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { boxGlb as glbOf, FIGURE } from './helpers/rig-box-glb.js';

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'gpt-rig-user' }),
	getSessionUser: async () => ({ id: 'gpt-rig-user' }),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		REPLICATE_API_TOKEN: 'test-token',
		REPLICATE_RERIG_MODEL: 'example/rigger',
	});
	delete process.env.GCP_RECONSTRUCTION_KEY;
});

vi.mock('node:dns', async (importActual) => {
	const actual = await importActual();
	const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
	return { ...actual, default: { ...actual, promises: { ...actual.promises, lookup } }, promises: { ...actual.promises, lookup } };
});

const submit = vi.fn(async () => ({ extJobId: 'abcdef0123456789' }));
const upstream = vi.hoisted(() => ({ answer: { status: 'failed', error: 'CUDA error: device-side assert triggered' } }));
vi.mock('../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({
		supportsMode: () => true,
		submit,
		status: vi.fn(async () => upstream.answer),
	}),
}));

const row = vi.hoisted(() => ({ value: null }));
vi.mock('../api/_lib/forge-store.js', async (importActual) => ({
	...(await importActual()),
	forgeStoreEnabled: () => true,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => row.value),
	runWithCreationContext: (_facts, fn) => fn(),
}));

const served = new Map();
const fetchCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('../api/_lib/fetch-model.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		fetchModel: vi.fn(async (url) => {
			fetchCalls.count += 1;
			const entry = served.get(url);
			if (!entry) throw new actual.FetchModelError('upstream returned 404', 'upstream_error');
			return { bytes: entry, contentType: 'model/gltf-binary', finalUrl: url };
		}),
	};
});

const globalLimit = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
const globalRefund = vi.fn(async () => {});
const hourlyRefund = vi.fn(async () => {});
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateRefund: (...a) => hourlyRefund(...a),
			mcp3dGenerateGlobal: (...a) => globalLimit(...a),
			mcp3dGenerateGlobalRefund: (...a) => globalRefund(...a),
		},
		clientIp: () => '203.0.113.9',
	};
});

const daily = vi.hoisted(() => ({ ok: true }));
const dailyRefund = vi.fn(async () => {});
vi.mock('../api/_lib/forge-scale.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		dailyPaidAllowed: vi.fn(async () => ({ ok: daily.ok, used: daily.ok ? 1 : 31, limit: 30, resetAt: Date.now() + 3_600_000 })),
		dailyPaidRefund: (...a) => dailyRefund(...a),
	};
});

const { default: handler } = await import('../api/gpt-forge.js');

function makeRes() {
	// Emits 'finish' like a real response: the refunds for a refused call run on it.
	return Object.assign(new EventEmitter(), {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
		getHeader(k) { return this.headers[String(k).toLowerCase()]; },
		end(b) { this.body = b ?? null; this.emit('finish'); },
	});
}

async function rig(glbUrl) {
	const buf = Buffer.from(JSON.stringify({ glb_url: glbUrl }));
	const req = Readable.from([buf]);
	req.method = 'POST';
	req.url = '/api/gpt-forge?action=rig';
	req.headers = { origin: 'http://localhost:3000', 'content-type': 'application/json', 'content-length': String(buf.length) };
	const res = makeRes();
	await handler(req, res);
	await new Promise((r) => setTimeout(r, 0));
	return { status: res.statusCode, body: JSON.parse(res.body) };
}

async function poll(jobId) {
	const res = makeRes();
	await handler({ method: 'GET', url: `/api/gpt-forge?job=${jobId}`, headers: { 'x-forge-client': 'tester' } }, res);
	await new Promise((r) => setTimeout(r, 0));
	return { status: res.statusCode, body: JSON.parse(res.body) };
}

const FIGURE_URL = 'https://cdn.example/figure.glb';
const BLADE_URL = 'https://cdn.example/katana.glb';

beforeAll(async () => {
	served.set(FIGURE_URL, await glbOf(FIGURE));
	served.set(BLADE_URL, await glbOf([{ size: [0.03, 1, 0.005] }]));
});

beforeEach(() => {
	submit.mockClear();
	globalLimit.mockClear();
	globalLimit.mockImplementation(async () => ({ success: true, reset: Date.now() + 1000 }));
	globalRefund.mockClear();
	hourlyRefund.mockClear();
	dailyRefund.mockClear();
	fetchCalls.count = 0;
	daily.ok = true;
	upstream.answer = { status: 'failed', error: 'CUDA error: device-side assert triggered' };
});

describe('gpt-forge rig breakers', () => {
	it('submits a rig job when both breakers are open', async () => {
		const { status } = await rig(FIGURE_URL);
		expect(status).toBe(200);
		expect(submit).toHaveBeenCalledTimes(1);
	});

	it('refuses with 429 before downloading anything when the global paid ceiling is hit', async () => {
		globalLimit.mockImplementation(async () => ({ success: false, reset: Date.now() + 1000 }));
		const { status, body } = await rig(FIGURE_URL);
		expect(status).toBe(429);
		expect(body.limit).toBe('paid_capacity');
		expect(submit).not.toHaveBeenCalled();
		expect(fetchCalls.count).toBe(0);
	});

	it('refuses with 429 daily_limit_reached before downloading anything when the daily ceiling is hit', async () => {
		daily.ok = false;
		const { status, body } = await rig(FIGURE_URL);
		expect(status).toBe(429);
		expect(body.error).toBe('daily_limit_reached');
		expect(submit).not.toHaveBeenCalled();
		expect(fetchCalls.count).toBe(0);
		// The global hit taken before the daily check is handed back.
		expect(globalRefund).toHaveBeenCalledTimes(1);
	});

	it('gives the hourly, daily and global slots back when the preflight refuses the model', async () => {
		const { status, body } = await rig(BLADE_URL);
		expect(status).toBe(422);
		expect(body.error).toBe('rig_not_riggable');
		expect(submit).not.toHaveBeenCalled();
		expect(hourlyRefund).toHaveBeenCalledWith('user:gpt-rig-user');
		expect(dailyRefund).toHaveBeenCalledWith('user:gpt-rig-user');
		expect(globalRefund).toHaveBeenCalledTimes(1);
	});
});

describe('a failed gpt-forge rig job gives the allowance back', () => {
	const rigRow = (over = {}) => ({
		id: 'creation-1',
		status: 'generating',
		prompt: 'auto-rig',
		user_id: 'acct-9',
		created_at: new Date().toISOString(),
		...over,
	});

	it('refunds the hourly and daily slot of the account that started it', async () => {
		row.value = rigRow();
		const { body } = await poll('gptrigjob000000000001');
		expect(body.status).toBe('failed');
		expect(hourlyRefund).toHaveBeenCalledWith('user:acct-9');
		expect(dailyRefund).toHaveBeenCalledWith('user:acct-9');
	});

	it('does not refund a generation job through the rig path', async () => {
		row.value = rigRow({ prompt: 'a knight in plate armour' });
		await poll('gptgenjob000000000002');
		expect(hourlyRefund).not.toHaveBeenCalled();
		expect(dailyRefund).not.toHaveBeenCalled();
	});

	it('does not refund a rig job that is still running', async () => {
		upstream.answer = { status: 'running' };
		row.value = rigRow();
		await poll('gptrigjob000000000003');
		expect(hourlyRefund).not.toHaveBeenCalled();
	});
});
