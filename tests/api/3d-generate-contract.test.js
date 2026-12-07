// Contract tests for the free developer API: POST /api/3d/generate and
// GET /api/3d/generate?job=<id>. tests/api/3d-generate.test.js pins the lane
// shapes; this file pins the promises an integrator codes against:
//
//   auth        anonymous POST answers 401 with WWW-Authenticate, polling is open
//   errors      every failure is JSON with a stable `error` code and a `message`
//               sentence, and never relays provider internals or env var names
//   validation  wrong types, missing fields, unknown fields, non-JSON bodies and
//               malformed JSON each answer 4xx naming the field
//   throttle    every 429 carries a Retry-After header equal to body.retry_after
//   idempotency a repeated Idempotency-Key returns the first job, including two
//               simultaneous requests, and never starts a second generation
//   polling     queued, running, done and failed are distinct; unknown or forged
//               job ids answer 404 without saying why
//   CORS        any origin may call it with a bearer key, cookies never cross
//
// Only the network boundary (global fetch to /api/forge) and the limiter are
// stubbed. The handler, the idempotency store (in-memory without Redis), the
// shape helpers and the CORS helper are the real code.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';

const limiter = { free: null };
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		mcp3dGenerateFree: async () =>
			limiter.free || { success: true, limit: 60, remaining: 59, reset: Date.now() + 3_600_000 },
		mcp3dStatus: async () => ({ success: true, limit: 240, remaining: 239, reset: Date.now() + 60_000 }),
	},
	clientIp: () => '203.0.113.7',
}));

const auth = { user: { id: 'user-contract' } };
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => auth.user,
	getSessionUser: async () => auth.user,
}));

const ORIGINAL_FETCH = globalThis.fetch;

beforeEach(() => {
	limiter.free = null;
	auth.user = { id: `user-${randomUUID()}` };
});
afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	vi.restoreAllMocks();
});

function makeReq({ method = 'POST', url = '/api/3d/generate', body, raw, headers = {} } = {}) {
	const payload = raw !== undefined ? raw : body === undefined ? '' : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload)] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = {
		'content-type': 'application/json',
		host: 'three.ws',
		authorization: 'Bearer tw_contract_key',
		...headers,
	};
	for (const [k, v] of Object.entries(stream.headers)) if (v === undefined) delete stream.headers[k];
	return stream;
}

function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) {
			this._h[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this._h[k.toLowerCase()];
		},
		removeHeader(k) {
			delete this._h[k.toLowerCase()];
		},
		end(chunk) {
			this._body = chunk;
			this.writableEnded = true;
		},
	};
}

async function call(reqOpts) {
	const mod = await import('../../api/3d/generate.js');
	const res = makeRes();
	await mod.default(makeReq(reqOpts), res);
	const text = res._body == null ? '' : String(res._body);
	return { res, text, body: text ? JSON.parse(text) : null };
}

function forgeAnswer(obj, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: () => 'application/json' },
		json: async () => obj,
		text: async () => JSON.stringify(obj),
	};
}

const PROMPT = 'a small ceramic robot figurine';
// A correctly shaped forge job token (f1.<payload>.<sig>). The signature is not
// valid for this deployment, which is exactly what a forged or foreign id is.
const F1_JOB = 'f1.eyJwIjoibnZpZGlhIiwiayI6InRleHQiLCJ0IjoibmltLXRhc2stMTIzIn0.c2lnbmF0dXJl';
const QUEUED = { job_id: F1_JOB, creation_id: 'c-1', status: 'queued', eta_seconds: 20 };

function expectErrorEnvelope(res, body, status, code) {
	expect(res.statusCode).toBe(status);
	expect(String(res.getHeader('content-type'))).toMatch(/application\/json/);
	expect(body.error).toBe(code);
	expect(typeof body.message).toBe('string');
	expect(body.message.length).toBeGreaterThan(10);
}

describe('auth', () => {
	it('anonymous POST answers 401 sign_in_required with WWW-Authenticate and never calls the lane', async () => {
		auth.user = null;
		globalThis.fetch = vi.fn();
		const { res, body } = await call({ body: { prompt: PROMPT }, headers: { authorization: undefined } });
		expectErrorEnvelope(res, body, 401, 'sign_in_required');
		expect(res.getHeader('www-authenticate')).toMatch(/^Bearer /);
		expect(body.api_keys_url).toBe('/dashboard/api-keys');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('polling needs no key', async () => {
		auth.user = null;
		globalThis.fetch = vi.fn(async () => forgeAnswer({ job_id: F1_JOB, status: 'running' }));
		const { res, body } = await call({ method: 'GET', url: `/api/3d/generate?job=${F1_JOB}`, headers: { authorization: undefined } });
		expect(res.statusCode).toBe(200);
		expect(body.status).toBe('pending');
	});
});

describe('validation names the field', () => {
	it('a missing prompt answers 400 invalid_prompt with field "prompt"', async () => {
		const { res, body } = await call({ body: {} });
		expectErrorEnvelope(res, body, 400, 'invalid_prompt');
		expect(body.field).toBe('prompt');
	});

	it('a non-string prompt says it must be a string, not that it is missing', async () => {
		const { res, body } = await call({ body: { prompt: 12345 } });
		expectErrorEnvelope(res, body, 400, 'invalid_prompt');
		expect(body.field).toBe('prompt');
		expect(body.message).toMatch(/string/i);
	});

	it('an oversized prompt answers 400 with field "prompt" and the limit', async () => {
		const { res, body } = await call({ body: { prompt: 'x'.repeat(1001) } });
		expectErrorEnvelope(res, body, 400, 'invalid_prompt');
		expect(body.field).toBe('prompt');
		expect(body.message).toContain('1000');
	});

	it('a non-string format answers 400 unsupported_format with field "format"', async () => {
		const { res, body } = await call({ body: { prompt: PROMPT, format: 7 } });
		expectErrorEnvelope(res, body, 400, 'unsupported_format');
		expect(body.field).toBe('format');
	});

	it('an unknown option answers 400 unknown_field naming it, instead of being silently ignored', async () => {
		globalThis.fetch = vi.fn();
		const { res, body } = await call({ body: { prompt: PROMPT, tier: 'high' } });
		expectErrorEnvelope(res, body, 400, 'unknown_field');
		expect(body.field).toBe('tier');
		expect(body.message).toContain('prompt');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('a JSON array body answers 400 invalid_body with field "body"', async () => {
		const { res, body } = await call({ raw: '["a chair"]' });
		expectErrorEnvelope(res, body, 400, 'invalid_body');
		expect(body.field).toBe('body');
	});

	it('malformed JSON answers 400 bad_request with field "body"', async () => {
		const { res, body } = await call({ raw: '{"prompt": "a chair",' });
		expectErrorEnvelope(res, body, 400, 'bad_request');
		expect(body.field).toBe('body');
	});

	it('a non-JSON content type answers 415, not a generic 400', async () => {
		const { res, body } = await call({ raw: 'prompt=a chair', headers: { 'content-type': 'text/plain' } });
		expectErrorEnvelope(res, body, 415, 'unsupported_media_type');
	});

	it('a missing job param answers 400 missing_job with a message field', async () => {
		const { res, body } = await call({ method: 'GET', url: '/api/3d/generate' });
		expectErrorEnvelope(res, body, 400, 'missing_job');
		expect(body.field).toBe('job');
	});

	it('an unsupported method answers 405 JSON with Allow and a message field', async () => {
		const { res, body } = await call({ method: 'DELETE' });
		expectErrorEnvelope(res, body, 405, 'method_not_allowed');
		expect(String(res.getHeader('allow'))).toContain('POST');
	});
});

describe('errors never leak internals', () => {
	it('an unconfigured lane answers 503 without naming env vars or providers', async () => {
		globalThis.fetch = vi.fn(async () =>
			forgeAnswer(
				{
					error: 'unconfigured',
					message: 'Text-to-3D generation is not configured on this deployment. Set any one of NVIDIA_API_KEY or HF_TOKEN (free lanes) or REPLICATE_API_TOKEN.',
				},
				503,
			),
		);
		const { res, body, text } = await call({ body: { prompt: PROMPT } });
		expectErrorEnvelope(res, body, 503, 'not_configured');
		expect(text).not.toMatch(/NVIDIA_API_KEY|HF_TOKEN|REPLICATE|_TOKEN/);
	});

	it('an unreachable lane answers 502 without relaying the socket error', async () => {
		globalThis.fetch = vi.fn(async () => {
			throw Object.assign(new Error('connect ECONNREFUSED 10.8.0.4:443'), { name: 'TypeError' });
		});
		const { res, body, text } = await call({ body: { prompt: PROMPT } });
		expectErrorEnvelope(res, body, 502, 'generation_failed');
		expect(text).not.toMatch(/ECONNREFUSED|10\.8\.0\.4|stack/i);
	});
});

describe('throttles: Retry-After header equals body.retry_after', () => {
	it('the free-lane quota', async () => {
		limiter.free = { success: false, limit: 60, remaining: 0, reset: Date.now() + 42_000 };
		const { res, body } = await call({ body: { prompt: PROMPT } });
		expectErrorEnvelope(res, body, 429, 'rate_limited');
		expect(res.getHeader('retry-after')).toBe(String(body.retry_after));
		expect(body.retry_after).toBeGreaterThan(0);
	});

	it('a saturated GPU lane that gives no wait still sends a matching header', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer({ error: 'busy', message: 'The lane is busy.' }, 429));
		const { res, body } = await call({ body: { prompt: PROMPT } });
		expectErrorEnvelope(res, body, 429, 'rate_limited');
		expect(res.getHeader('retry-after')).toBe(String(body.retry_after));
	});

	it('a throttled poll', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer({ error: 'rate_limited', retry_after: 9 }, 429));
		const { res, body } = await call({ method: 'GET', url: `/api/3d/generate?job=${F1_JOB}` });
		expectErrorEnvelope(res, body, 429, 'rate_limited');
		expect(res.getHeader('retry-after')).toBe('9');
		expect(body.retry_after).toBe(9);
	});

	it('a successful submit reports the remaining free-lane budget in RateLimit headers', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer(QUEUED));
		const { res } = await call({ body: { prompt: PROMPT } });
		expect(res.statusCode).toBe(200);
		expect(res.getHeader('ratelimit-limit')).toBe('60');
		expect(res.getHeader('ratelimit-remaining')).toBe('59');
	});
});

describe('Idempotency-Key makes retries safe', () => {
	// The idempotency layer reads the body to fingerprint it. A body it cannot
	// parse must still reach the validator, not a drained stream that never ends.
	it('malformed JSON with an Idempotency-Key still answers 400 naming the body', async () => {
		globalThis.fetch = vi.fn();
		const pending = call({ raw: '{"prompt": "a chair",', headers: { 'idempotency-key': `contract-${randomUUID()}` } });
		const outcome = await Promise.race([pending, new Promise((r) => setTimeout(() => r('hung'), 2000))]);
		expect(outcome).not.toBe('hung');
		expectErrorEnvelope(outcome.res, outcome.body, 400, 'bad_request');
		expect(outcome.body.field).toBe('body');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('an oversized body with an Idempotency-Key answers 413 naming the body', async () => {
		globalThis.fetch = vi.fn();
		const pending = call({
			body: { prompt: PROMPT, pad: 'x'.repeat(9000) },
			headers: { 'idempotency-key': `contract-${randomUUID()}` },
		});
		const outcome = await Promise.race([pending, new Promise((r) => setTimeout(() => r('hung'), 2000))]);
		expect(outcome).not.toBe('hung');
		expectErrorEnvelope(outcome.res, outcome.body, 413, 'payload_too_large');
		expect(outcome.body.field).toBe('body');
	});

	it('a JSON array body with an Idempotency-Key answers 400 invalid_body', async () => {
		globalThis.fetch = vi.fn();
		const pending = call({ raw: '["a chair"]', headers: { 'idempotency-key': `contract-${randomUUID()}` } });
		const outcome = await Promise.race([pending, new Promise((r) => setTimeout(() => r('hung'), 2000))]);
		expect(outcome).not.toBe('hung');
		expectErrorEnvelope(outcome.res, outcome.body, 400, 'invalid_body');
	});

	it('a repeat returns the first job and starts no second generation', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer(QUEUED));
		const key = `contract-${randomUUID()}`;
		const first = await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		const second = await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		expect(first.res.statusCode).toBe(200);
		expect(second.res.statusCode).toBe(200);
		expect(second.body.job).toBe(first.body.job);
		expect(second.res.getHeader('idempotent-replayed')).toBe('true');
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
	});

	it('two simultaneous requests with the same key start one generation', async () => {
		let release;
		const gate = new Promise((r) => (release = r));
		globalThis.fetch = vi.fn(async () => {
			await gate;
			return forgeAnswer(QUEUED);
		});
		const key = `contract-${randomUUID()}`;
		const a = call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		const b = call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		await new Promise((r) => setImmediate(r));
		release();
		const results = await Promise.all([a, b]);
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
		const statuses = results.map((r) => r.res.statusCode).sort();
		expect(statuses).toEqual([200, 409]);
		const busy = results.find((r) => r.res.statusCode === 409);
		expect(busy.body.error).toBe('idempotency_in_progress');
		expect(busy.res.getHeader('retry-after')).toBe(String(busy.body.retry_after));
	});

	it('the same key with a different body answers 422 idempotency_key_reused', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer(QUEUED));
		const key = `contract-${randomUUID()}`;
		await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		const { res, body } = await call({ body: { prompt: 'a brass owl' }, headers: { 'idempotency-key': key } });
		expectErrorEnvelope(res, body, 422, 'idempotency_key_reused');
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
	});

	it('a key is scoped to its account: another account with the same key gets its own job', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer(QUEUED));
		const key = `contract-${randomUUID()}`;
		await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		auth.user = { id: `user-${randomUUID()}` };
		const other = await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		expect(other.res.statusCode).toBe(200);
		expect(other.res.getHeader('idempotent-replayed')).toBeUndefined();
		expect(globalThis.fetch).toHaveBeenCalledTimes(2);
	});

	it('a failed first call releases the key so the retry runs', async () => {
		globalThis.fetch = vi
			.fn()
			.mockResolvedValueOnce(forgeAnswer({ error: 'busy' }, 429))
			.mockResolvedValueOnce(forgeAnswer(QUEUED));
		const key = `contract-${randomUUID()}`;
		const first = await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		const retry = await call({ body: { prompt: PROMPT }, headers: { 'idempotency-key': key } });
		expect(first.res.statusCode).toBe(429);
		expect(retry.res.statusCode).toBe(200);
		expect(retry.body.job).toBe(F1_JOB);
	});
});

describe('polling reports distinct states', () => {
	async function pollWith(upstream, status = 200) {
		globalThis.fetch = vi.fn(async () => forgeAnswer(upstream, status));
		return call({ method: 'GET', url: `/api/3d/generate?job=${F1_JOB}` });
	}

	it('queued, with the cold-start and timing facts forge reports', async () => {
		const { body } = await pollWith({
			job_id: F1_JOB,
			status: 'queued',
			elapsed_seconds: 12,
			eta_seconds: 150,
			eta_remaining_seconds: 138,
			cold_start: true,
		});
		expect(body.status).toBe('pending');
		expect(body.state).toBe('queued');
		expect(body.elapsedSeconds).toBe(12);
		expect(body.etaRemainingSeconds).toBe(138);
		expect(body.coldStart).toBe(true);
	});

	it('running', async () => {
		const { body } = await pollWith({ job_id: F1_JOB, status: 'running', elapsed_seconds: 40 });
		expect(body.status).toBe('pending');
		expect(body.state).toBe('running');
		expect(body.elapsedSeconds).toBe(40);
	});

	it('done, carrying the model link and its facts', async () => {
		const { body } = await pollWith({
			job_id: F1_JOB,
			status: 'done',
			creation_id: 'c-1',
			glb_url: 'https://three.ws/cdn/forge/abc/c-1.glb',
			backend: 'trellis_selfhost',
			elapsed_seconds: 151,
		});
		expect(body.status).toBe('done');
		expect(body.state).toBe('done');
		expect(body.glbUrl).toBe('https://three.ws/cdn/forge/abc/c-1.glb');
		expect(body.viewerUrl).toContain('/viewer?src=');
		expect(body.arUrl).toContain('/api/ar?src=');
		expect(body.creationId).toBe('c-1');
		expect(body.format).toBe('glb');
	});

	it('failed', async () => {
		const { body } = await pollWith({ job_id: F1_JOB, status: 'failed', error: 'The model could not be built.' });
		expect(body.status).toBe('error');
		expect(body.state).toBe('failed');
		expect(body.error).toBe('The model could not be built.');
	});
});

describe('unknown or foreign job ids answer 404 without leaking', () => {
	const NOT_FOUND_LEAKS = /signature|expired|replicate|nvidia|_TOKEN|_KEY|configured/i;

	it('a correctly shaped token that this deployment did not sign', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer({ error: 'invalid_job', message: 'Malformed job id.' }, 400));
		const { res, body, text } = await call({ method: 'GET', url: `/api/3d/generate?job=${F1_JOB}` });
		expectErrorEnvelope(res, body, 404, 'job_not_found');
		expect(text).not.toMatch(NOT_FOUND_LEAKS);
	});

	it('a bare id the deployment has no lane for (live 2026-12-07: answered 503 not_configured)', async () => {
		globalThis.fetch = vi.fn(async () =>
			forgeAnswer(
				{ error: 'unconfigured', message: 'Set any one of NVIDIA_API_KEY or HF_TOKEN or REPLICATE_API_TOKEN.' },
				503,
			),
		);
		const { res, body, text } = await call({ method: 'GET', url: '/api/3d/generate?job=abcdefghij0123456789' });
		expectErrorEnvelope(res, body, 404, 'job_not_found');
		expect(text).not.toMatch(NOT_FOUND_LEAKS);
	});

	it('an upstream 404 is terminal, not an endless pending', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer({ error: 'not_found' }, 404));
		const { res, body } = await call({ method: 'GET', url: `/api/3d/generate?job=${F1_JOB}` });
		expectErrorEnvelope(res, body, 404, 'job_not_found');
	});

	it('a structurally malformed id stays a 400 invalid_job naming the field', async () => {
		const { res, body } = await call({ method: 'GET', url: '/api/3d/generate?job=bad*id' });
		expectErrorEnvelope(res, body, 400, 'invalid_job');
		expect(body.field).toBe('job');
	});
});

describe('cross-origin behavior', () => {
	it('a preflight from any origin succeeds for a bearer-key POST with Idempotency-Key', async () => {
		const { res } = await call({
			method: 'OPTIONS',
			headers: {
				origin: 'https://integrator.example',
				'access-control-request-method': 'POST',
				'access-control-request-headers': 'authorization, content-type, idempotency-key',
			},
		});
		expect(res.statusCode).toBe(204);
		expect(res.getHeader('access-control-allow-origin')).toBe('*');
		const allowed = String(res.getHeader('access-control-allow-headers'));
		for (const h of ['authorization', 'content-type', 'idempotency-key']) expect(allowed).toContain(h);
		expect(res.getHeader('access-control-allow-credentials')).toBeUndefined();
	});

	it('a poll from another origin is readable, with Retry-After exposed, and never with credentials', async () => {
		globalThis.fetch = vi.fn(async () => forgeAnswer({ job_id: F1_JOB, status: 'running' }));
		const { res } = await call({
			method: 'GET',
			url: `/api/3d/generate?job=${F1_JOB}`,
			headers: { origin: 'https://integrator.example', authorization: undefined },
		});
		expect(res.getHeader('access-control-allow-origin')).toBe('*');
		expect(res.getHeader('access-control-allow-credentials')).toBeUndefined();
		const exposed = String(res.getHeader('access-control-expose-headers')).toLowerCase();
		for (const h of ['retry-after', 'ratelimit-remaining', 'idempotent-replayed']) expect(exposed).toContain(h);
	});

	it('the free endpoint does not advertise payment headers', async () => {
		const { res } = await call({
			method: 'OPTIONS',
			headers: { origin: 'https://integrator.example', 'access-control-request-method': 'POST' },
		});
		expect(String(res.getHeader('access-control-allow-headers'))).not.toMatch(/x-payment|payment-signature/);
	});
});

// The written contract is checked against the code, both ways: every field and
// error code the handler can produce is in the OpenAPI document and in
// docs/3d-api.md, and the document promises nothing the handler does not do.
describe('the OpenAPI document and the docs match the handler', () => {
	const ROOT = new URL('../../', import.meta.url);

	async function sources() {
		const { readFileSync } = await import('node:fs');
		const handler = readFileSync(new URL('api/3d/generate.js', ROOT), 'utf8');
		const idem = readFileSync(new URL('api/_lib/forge-idempotency.js', ROOT), 'utf8');
		const docs = readFileSync(new URL('docs/3d-api.md', ROOT), 'utf8');
		// Every error code the handler (or the idempotency layer it runs inside)
		// can write, read from the source so a new code cannot ship undocumented.
		const codes = new Set();
		for (const m of handler.matchAll(/fail\(\s*res,\s*(\d{3}),\s*'([a-z_]+)'/g)) codes.add(`${m[1]} ${m[2]}`);
		for (const m of handler.matchAll(/\[\s*(\d{3}),\s*'([a-z_]+)'/g)) codes.add(`${m[1]} ${m[2]}`);
		for (const m of handler.matchAll(/fail\(\s*res,\s*(\d{3}),\s*SIGN_IN_REQUIRED/g)) codes.add(`${m[1]} sign_in_required`);
		for (const m of handler.matchAll(/throttled\(\s*res,\s*'([a-z_]+)'/g)) codes.add(`429 ${m[1]}`);
		codes.add('429 rate_limited');
		codes.add('409 idempotency_in_progress');
		codes.add('422 idempotency_key_reused');
		codes.add('400 invalid_idempotency_key');
		for (const c of ['idempotency_in_progress', 'idempotency_key_reused', 'invalid_idempotency_key']) {
			expect(idem).toContain(`'${c}'`);
		}
		return { codes, docs };
	}

	async function generateOps() {
		const { loadCatalog } = await import('../../api/_lib/3d-catalog/index.js');
		const { buildOpenApiDoc, validateOpenApiDoc } = await import('../../api/_lib/3d-catalog/openapi.js');
		const doc = buildOpenApiDoc(await loadCatalog({ fresh: true }));
		expect(validateOpenApiDoc(doc)).toEqual([]);
		return { doc, item: doc.paths['/api/3d/generate'] };
	}

	function documentedCodes(doc, op) {
		const out = new Set();
		for (const [status, r] of Object.entries(op.responses)) {
			const resolved = r.$ref ? doc.components.responses[r.$ref.split('/').pop()] : r;
			const schema = resolved?.content?.['application/json']?.schema;
			const codes = schema?.properties?.error?.enum || [];
			for (const c of codes) out.add(`${status} ${c}`);
		}
		return out;
	}

	it('the request body lists exactly the fields the handler accepts and refuses others', async () => {
		const { REQUEST_FIELDS } = await import('../../api/3d/generate.js');
		const { item } = await generateOps();
		const schema = item.post.requestBody.content['application/json'].schema;
		expect(Object.keys(schema.properties).sort()).toEqual([...REQUEST_FIELDS].sort());
		expect(schema.additionalProperties).toBe(false);
		expect(schema.required).toEqual(['prompt']);
		expect(schema.properties.prompt).toMatchObject({ type: 'string', minLength: 3, maxLength: 1000 });
	});

	it('documents the Idempotency-Key header on submit', async () => {
		const { item } = await generateOps();
		const h = item.post.parameters.find((p) => p.in === 'header' && /^idempotency-key$/i.test(p.name));
		expect(h).toBeTruthy();
		expect(h.schema.maxLength).toBe(200);
	});

	it('every error code the submit path can write is a documented response of the POST operation', async () => {
		const { codes } = await sources();
		const { doc, item } = await generateOps();
		const documented = documentedCodes(doc, item.post);
		const submitCodes = [...codes].filter(
			(c) => !/missing_job|invalid_job|job_not_found|method_not_allowed/.test(c),
		);
		for (const c of submitCodes) expect(documented, `POST is missing ${c}`).toContain(c);
		for (const c of documented) expect([...codes], `POST documents ${c}, which the code never writes`).toContain(c);
	});

	it('documents the poll as a GET operation with its own responses and states', async () => {
		const { doc, item } = await generateOps();
		expect(item.get.operationId).toBe('generate_poll');
		const job = item.get.parameters.find((p) => p.name === 'job');
		expect(job).toMatchObject({ in: 'query', required: true });
		expect(item.get.security).toBeUndefined();
		const documented = documentedCodes(doc, item.get);
		for (const c of ['400 missing_job', '400 invalid_job', '404 job_not_found', '429 rate_limited', '503 not_configured']) {
			expect(documented, `GET is missing ${c}`).toContain(c);
		}
		const ok = item.get.responses[200].content['application/json'].schema;
		expect(ok.properties.state.enum).toEqual(['queued', 'running', 'done', 'failed']);
		for (const f of ['elapsedSeconds', 'etaRemainingSeconds', 'coldStart', 'coldStartSeconds']) {
			expect(ok.properties[f], `poll 200 is missing ${f}`).toBeTruthy();
		}
	});

	it('every 429 documents Retry-After and every error response uses the error schema', async () => {
		const { doc, item } = await generateOps();
		for (const op of [item.post, item.get]) {
			const r429 = op.responses[429];
			expect(r429.headers?.['Retry-After']).toBeTruthy();
			for (const [status, r] of Object.entries(op.responses)) {
				if (Number(status) < 400) continue;
				const schema = r.content?.['application/json']?.schema;
				expect(schema?.required, `${status} has no error schema`).toEqual(['error', 'message']);
			}
		}
		expect(item.post.responses[200].headers?.['RateLimit-Remaining']).toBeTruthy();
		expect(item.post.responses[200].headers?.['Idempotent-Replayed']).toBeTruthy();
		expect(doc.paths['/api/3d/generate'].post.responses[401].headers?.['WWW-Authenticate']).toBeTruthy();
	});

	it('docs/3d-api.md names every error code, the Idempotency-Key header, the states and the CORS policy', async () => {
		const { codes, docs } = await sources();
		// Only the generate section counts: another endpoint's docs naming the
		// same code must not satisfy this one.
		const start = docs.indexOf('\n## Text → 3D generation');
		expect(start).toBeGreaterThan(0);
		const end = docs.indexOf('\n## ', start + 5);
		const section = docs.slice(start, end > 0 ? end : undefined);
		for (const c of codes) {
			const [status, code] = c.split(' ');
			expect(section, `docs miss ${code}`).toContain(`\`${code}\``);
			expect(section, `docs miss status ${status}`).toContain(status);
		}
		for (const s of ['Idempotency-Key', '`queued`', '`running`', '`done`', '`failed`', 'elapsedSeconds', 'etaRemainingSeconds', 'Access-Control-Allow-Origin']) {
			expect(section, `docs miss ${s}`).toContain(s);
		}
		expect(section).not.toMatch(/per-IP cap|per IP cap/i);
		expect(section).not.toMatch(/[\u2013\u2014]/);
	});
});
