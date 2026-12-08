// Coverage for api/forge-iterate.js — the ownership-preserving REST twin of
// the free studio's `refine_model` MCP tool, wired into the Forge Studio
// browser UI. Verifies:
//   - input validation happens before any network call,
//   - x-forge-client is forwarded to /api/forge (the piece that makes the
//     result an owned, gallery-listed, remix-publishable creation),
//   - a synchronous-done /api/forge response is shaped into the REST contract
//     (glbUrl, viewerUrl, prompt, creationId, lineage, activeIndex),
//   - a queued job is polled to completion,
//   - lineage extension and branch (parent_index) match the pure core in
//     mcp-server/src/tools/_lineage.js,
//   - upstream failure states (503/429/timeout) surface as clean JSON errors.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Iterating makes a new model, so it needs an account like every creation
// surface. `signedIn` is the caller the auth layer resolves; null is anonymous.
let signedIn = { id: 'user-iter' };
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => signedIn,
}));

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { forgeIterate: vi.fn(async () => ({ success: true })) },
	clientIp: vi.fn(() => '127.0.0.1'),
}));

const { default: handler } = await import('../api/forge-iterate.js');
const { limits } = await import('../api/_lib/rate-limit.js');

function mockReq({ body, headers = {} } = {}) {
	return {
		method: 'POST',
		url: '/api/forge-iterate',
		headers: { host: 'three.ws', 'x-forwarded-proto': 'https', 'content-type': 'application/json', ...headers },
		body,
	};
}

function mockRes() {
	return {
		statusCode: 200,
		headers: {},
		body: undefined,
		ended: false,
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		end(b) {
			this.body = b;
			this.ended = true;
		},
	};
}

function parsed(res) {
	return JSON.parse(res.body || '{}');
}

function forgeResponse(status, body) {
	return { status, ok: status >= 200 && status < 300, json: async () => body };
}

describe('api/forge-iterate — validation', () => {
	let fetchMock;
	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('rejects a missing glb_url without calling the network', async () => {
		const res = mockRes();
		await handler(mockReq({ body: { instruction: 'make it metallic' } }), res);
		expect(res.statusCode).toBe(400);
		expect(parsed(res).error).toBe('invalid_glb_url');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects a missing instruction without calling the network', async () => {
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/x.glb' } }), res);
		expect(res.statusCode).toBe(400);
		expect(parsed(res).error).toBe('missing_instruction');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects an instruction over 500 characters', async () => {
		const res = mockRes();
		await handler(
			mockReq({ body: { glb_url: 'https://three.ws/cdn/x.glb', instruction: 'x'.repeat(501) } }),
			res,
		);
		expect(res.statusCode).toBe(400);
		expect(parsed(res).error).toBe('instruction_too_long');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects a non-http glb_url', async () => {
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'not-a-url', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(400);
		expect(parsed(res).error).toBe('invalid_glb_url');
	});
});

describe('api/forge-iterate — handler', () => {
	let fetchMock;
	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('forwards x-forge-client to /api/forge and shapes a synchronous-done response', async () => {
		fetchMock.mockResolvedValueOnce(
			forgeResponse(200, {
				status: 'done',
				glb_url: 'https://three.ws/cdn/creations/def456/mesh.glb',
				creation_id: 'def456',
				durable: true,
			}),
		);
		const res = mockRes();
		await handler(
			mockReq({
				body: { glb_url: 'https://three.ws/cdn/creations/abc123/mesh.glb', instruction: 'add a cape', parent_prompt: 'a round robot mascot' },
				headers: { 'x-forge-client': 'client-42', cookie: '__Host-sid=abc' },
			}),
			res,
		);
		expect(res.statusCode).toBe(200);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://three.ws/api/forge');
		expect(init.headers['x-forge-client']).toBe('client-42');
		// The caller's own credential rides along so /api/forge's account gate
		// sees the same person (and attributes the model to them).
		expect(init.headers.cookie).toBe('__Host-sid=abc');
		const payload = JSON.parse(init.body);
		expect(payload.prompt).toBe('a round robot mascot, add a cape');

		const out = parsed(res);
		expect(out.ok).toBe(true);
		expect(out.glbUrl).toBe('https://three.ws/cdn/creations/def456/mesh.glb');
		expect(out.creationId).toBe('def456');
		expect(out.prompt).toBe('a round robot mascot, add a cape');
		expect(out.durable).toBe(true);
		// Fresh lineage: origin (the parent model) + this one refinement.
		expect(out.lineage).toHaveLength(2);
		expect(out.lineage[0]).toMatchObject({ index: 0, parentIndex: null, refKind: 'origin' });
		expect(out.lineage[1]).toMatchObject({ index: 1, parentIndex: 0, instruction: 'add a cape', refKind: 'text' });
		expect(out.activeIndex).toBe(1);
	});

	it('polls a queued job to completion', async () => {
		fetchMock
			.mockResolvedValueOnce(forgeResponse(200, { job_id: 'job-1', status: 'queued' }))
			.mockResolvedValueOnce(forgeResponse(200, { job_id: 'job-1', status: 'running' }))
			.mockResolvedValueOnce(
				forgeResponse(200, { job_id: 'job-1', status: 'done', glb_url: 'https://three.ws/cdn/x/y.glb', creation_id: 'y' }),
			);
		process.env.FORGE_ITERATE_POLL_MS = '1';
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a/b.glb', instruction: 'add wings' } }), res);
		delete process.env.FORGE_ITERATE_POLL_MS;
		expect(res.statusCode).toBe(200);
		expect(parsed(res).glbUrl).toBe('https://three.ws/cdn/x/y.glb');
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('extends a client-supplied lineage and branches off an earlier version with parent_index', async () => {
		fetchMock.mockResolvedValueOnce(
			forgeResponse(200, { status: 'done', glb_url: 'https://three.ws/cdn/z/branch.glb', creation_id: 'z' }),
		);
		const parentLineage = [
			{ index: 0, parentIndex: null, glbUrl: 'https://three.ws/cdn/a.glb', prompt: 'a robot', refKind: 'origin' },
			{ index: 1, parentIndex: 0, glbUrl: 'https://three.ws/cdn/b.glb', prompt: 'a robot, metallic', instruction: 'make it metallic', refKind: 'text' },
		];
		const res = mockRes();
		await handler(
			mockReq({
				body: {
					glb_url: 'https://three.ws/cdn/a.glb',
					instruction: 'add wings',
					parent_prompt: 'a robot',
					parent_lineage: parentLineage,
					parent_index: 0,
				},
			}),
			res,
		);
		const out = parsed(res);
		expect(out.ok).toBe(true);
		expect(out.lineage).toHaveLength(3);
		// Branched off index 0, not the leaf (index 1).
		expect(out.lineage[2]).toMatchObject({ index: 2, parentIndex: 0, instruction: 'add wings' });
		expect(out.activeIndex).toBe(2);
	});

	it('a malformed parent_lineage falls back to a fresh lineage instead of corrupting history', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(200, { status: 'done', glb_url: 'https://three.ws/cdn/c.glb', creation_id: 'c' }));
		const res = mockRes();
		await handler(
			mockReq({
				body: {
					glb_url: 'https://three.ws/cdn/a.glb',
					instruction: 'bigger',
					parent_lineage: [{ index: 5, parentIndex: 99, glbUrl: 'https://x/a.glb' }], // broken: dangling parent ref
				},
			}),
			res,
		);
		const out = parsed(res);
		expect(out.ok).toBe(true);
		expect(out.lineage).toHaveLength(2); // fresh seed + this refinement, not the broken array extended
		expect(out.lineage[0].parentIndex).toBeNull();
	});

	it('surfaces a 503 when /api/forge is not configured', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(503, { message: '3D generation is not configured.' }));
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(503);
		expect(parsed(res).error).toBe('not_configured');
	});

	it('surfaces a 429 with retry_after when /api/forge is busy', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(429, { message: 'busy', retry_after: 5 }));
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(429);
		const out = parsed(res);
		expect(out.error).toBe('busy');
		expect(out.retry_after).toBe(5);
	});

	it('reports a submit that times out as busy with a back-off, not a bare gateway timeout', async () => {
		// /api/forge holds the connection open while a saturated generator queues the
		// job (a live three.ws submit held for 157s before answering its own busy
		// 429), so the submit timeout fires on exactly the busy condition. Answering
		// 504 sent both iterate UIs down the generic "rephrase your instruction"
		// branch, blaming a wording the user had got right.
		fetchMock.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }));
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(429);
		const out = parsed(res);
		expect(out.error).toBe('busy');
		expect(out.retry_after).toBeGreaterThan(0);
	});

	it('surfaces an unreachable generator as a 502 rather than a busy signal', async () => {
		fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(502);
		expect(parsed(res).error).toBe('provider_error');
	});

	it('is rate-limited per forgeIterate', async () => {
		limits.forgeIterate.mockResolvedValueOnce({ success: false, limit: 60, remaining: 0, reset: Date.now() + 1000 });
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(res.statusCode).toBe(429);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('answers an anonymous caller 401 sign_in_required without calling /api/forge', async () => {
		signedIn = null;
		try {
			const res = mockRes();
			await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
			expect(res.statusCode).toBe(401);
			expect(parsed(res)).toMatchObject({ error: 'sign_in_required', sign_in_url: '/login' });
			expect(fetchMock).not.toHaveBeenCalled();
		} finally {
			signedIn = { id: 'user-iter' };
		}
	});

	it('keys the rate limit on the account, not the shared IP', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(200, { status: 'done', glb_url: 'https://three.ws/cdn/z.glb' }));
		const res = mockRes();
		await handler(mockReq({ body: { glb_url: 'https://three.ws/cdn/a.glb', instruction: 'bigger' } }), res);
		expect(limits.forgeIterate).toHaveBeenLastCalledWith('user:user-iter');
	});

	it('rejects non-POST methods', async () => {
		const res = mockRes();
		await handler({ ...mockReq({ body: {} }), method: 'GET' }, res);
		expect(res.statusCode).toBe(405);
	});
});

// A repeated iterate (a double press, the retry button after a network drop or
// a busy answer) must not build a second model. The endpoint runs once per
// Idempotency-Key, and forwards a key derived from it to /api/forge with a seed
// derived from it, so a resend sends /api/forge the identical request and
// collects the same job instead of starting another.
describe('api/forge-iterate: one model per Idempotency-Key', () => {
	let fetchMock;
	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const variation = { glb_url: 'https://three.ws/cdn/a/b.glb', mode: 'variation', parent_prompt: 'a brass lantern' };
	const done = () => forgeResponse(200, { status: 'done', glb_url: 'https://three.ws/cdn/v/v.glb', creation_id: 'v1' });

	it('forwards a key derived from its own to /api/forge, and none when it was sent none', async () => {
		fetchMock.mockResolvedValueOnce(done()).mockResolvedValueOnce(done());
		await handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0001' } }), mockRes());
		expect(fetchMock.mock.calls[0][1].headers['idempotency-key']).toBe('iterate:iter-key-0001');
		await handler(mockReq({ body: variation }), mockRes());
		expect(fetchMock.mock.calls[1][1].headers['idempotency-key']).toBeUndefined();
	});

	it('a resend after a busy answer sends /api/forge the identical request, seed included', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(429, { message: 'busy', retry_after: 5 })).mockResolvedValueOnce(done());
		const first = mockRes();
		await handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0002' } }), first);
		expect(first.statusCode).toBe(429);
		const second = mockRes();
		await handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0002' } }), second);
		expect(second.statusCode).toBe(200);
		const [a, b] = fetchMock.mock.calls.map((c) => c[1]);
		expect(b.headers['idempotency-key']).toBe(a.headers['idempotency-key']);
		expect(JSON.parse(b.body)).toEqual(JSON.parse(a.body));
		expect(parsed(second).seed).toBe(JSON.parse(a.body).seed);
	});

	it('a duplicate while the first is still running waits instead of building a second model', async () => {
		let release;
		fetchMock.mockImplementationOnce(() => new Promise((r) => { release = () => r(done()); }));
		const firstRes = mockRes();
		const first = handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0003' } }), firstRes);
		for (let i = 0; i < 50 && !release; i++) await new Promise((r) => setTimeout(r, 0));
		const dup = mockRes();
		await handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0003' } }), dup);
		expect(dup.statusCode).toBe(409);
		expect(parsed(dup).error).toBe('idempotency_in_progress');
		release();
		await first;
		expect(firstRes.statusCode).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('answers busy with a back-off when /api/forge is still starting the same request', async () => {
		fetchMock.mockResolvedValueOnce(forgeResponse(409, { error: 'idempotency_in_progress', retry_after: 2 }));
		const res = mockRes();
		await handler(mockReq({ body: variation, headers: { 'idempotency-key': 'iter-key-0004' } }), res);
		expect(res.statusCode).toBe(429);
		expect(parsed(res)).toMatchObject({ error: 'busy', retry_after: 2 });
	});
});
