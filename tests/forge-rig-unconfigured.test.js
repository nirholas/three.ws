/**
 * POST /api/forge?action=rig (and its ChatGPT clone /api/gpt-forge?action=rig)
 * on a deployment with no rig worker: no GCP_UNIRIG_URL, so the GCP provider
 * does not support `rerig`, and no REPLICATE_API_TOKEN, so building the
 * Replicate provider throws.
 *
 * Production answered exactly that state on 2026-12-08 with
 * `503 unconfigured` "Text-to-3D generation is not configured on this
 * deployment. Set any one of NVIDIA_API_KEY or HF_TOKEN ...", while text to 3D
 * was serving, and the page read the 503 as a retryable worker failure. A rig
 * call with no rig worker is `501 rig_unconfigured`: it says auto-rig is off,
 * names no environment variable, offers no retry, touches no network and
 * hands the hourly allowance back.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'forge-test-user' }),
}));

vi.mock('node:dns', async (importActual) => {
	const actual = await importActual();
	const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
	return { ...actual, default: { ...actual, promises: { ...actual.promises, lookup } }, promises: { ...actual.promises, lookup } };
});

vi.mock('../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(),
	markFailed: vi.fn(),
	findByJob: vi.fn(async () => null),
}));

const hourlyRefund = vi.fn(async () => {});
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateRefund: (...a) => hourlyRefund(...a),
		},
		clientIp: () => '203.0.113.9',
	};
});

const ENV_KEYS = ['APP_ORIGIN', 'GCP_RECONSTRUCTION_URL', 'GCP_RECONSTRUCTION_KEY', 'GCP_UNIRIG_URL', 'REPLICATE_API_TOKEN', 'REPLICATE_RERIG_MODEL'];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

beforeAll(() => {
	process.env.APP_ORIGIN = 'https://three.ws';
	// The reconstruction worker is configured (text and image to 3D serve), the
	// rig worker is not, and there is no Replicate token.
	process.env.GCP_RECONSTRUCTION_URL = 'https://reconstruct.example.run.app';
	process.env.GCP_RECONSTRUCTION_KEY = 'test-key';
	delete process.env.GCP_UNIRIG_URL;
	delete process.env.REPLICATE_API_TOKEN;
	delete process.env.REPLICATE_RERIG_MODEL;
});

afterAll(() => {
	for (const [k, v] of Object.entries(savedEnv)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

const fetchSpy = vi.fn(async () => {
	throw new Error('no network call is expected when no rig worker is configured');
});

beforeEach(() => {
	hourlyRefund.mockClear();
	fetchSpy.mockClear();
	vi.stubGlobal('fetch', fetchSpy);
});

function makeRes() {
	const res = Object.assign(new EventEmitter(), {
		statusCode: 200,
		headers: {},
		body: null,
		headersSent: false,
		setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
		getHeader(name) { return this.headers[String(name).toLowerCase()]; },
		end(body) { this.body = body ?? null; this.headersSent = true; this.emit('finish'); },
	});
	return res;
}

function makeReq(path) {
	const buf = Buffer.from(JSON.stringify({ glb_url: 'https://cdn.example/model.glb', prompt: 'a knight in plate armour' }));
	const req = Readable.from([buf]);
	req.method = 'POST';
	req.url = `${path}?action=rig`;
	req.headers = { 'content-type': 'application/json', 'content-length': String(buf.length), 'x-forge-client': 'tester' };
	return req;
}

describe.each([
	['/api/forge', '../api/forge.js'],
	['/api/gpt-forge', '../api/gpt-forge.js'],
])('%s?action=rig with no rig worker configured', (path, modulePath) => {
	it('answers 501 rig_unconfigured, not the text-to-3D unconfigured 503', async () => {
		const { default: handler } = await import(modulePath);
		const res = makeRes();
		await handler(makeReq(path), res);
		const body = JSON.parse(res.body);

		expect(res.statusCode).toBe(501);
		expect(body.error).toBe('rig_unconfigured');
		expect(body.retryable).toBe(false);
		expect(body.message).toMatch(/auto-rig/i);
		expect(body.message).not.toMatch(/text-to-3d/i);
		// A visitor or API caller cannot set the server's environment.
		expect(body.message).not.toMatch(/[A-Z][A-Z0-9]+_[A-Z0-9_]+/);
	});

	it('calls no worker and gives the hourly allowance back', async () => {
		const { default: handler } = await import(modulePath);
		const res = makeRes();
		await handler(makeReq(path), res);
		await new Promise((r) => setImmediate(r));

		expect(res.statusCode).toBe(501);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(hourlyRefund).toHaveBeenCalledTimes(1);
	});
});
