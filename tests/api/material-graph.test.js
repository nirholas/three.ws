// Materials by prompt: api/_lib/material-graph-llm.js (Grok first, free chain
// without a key, one repair round, honest failure) and the route
// api/material-graph.js (account required, base_graph checked, errors passed
// through). The Grok replies use the documented Responses API body
// (tests/fixtures/xai/responses-create.js); only the output text is ours.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { responsesCreateExample } from '../fixtures/xai/responses-create.js';
import { presetGraph } from '../../src/scene-studio/tsl-presets.js';
import { llmKinds, toJsonSchema, validateGraph } from '../../src/scene-studio/tsl-graph-schema.js';
import { GROK_DEFAULT_MODEL } from '../../api/_lib/chat-models.js';

let currentUser = null;
const buildSpy = vi.fn();
const buildLimit = vi.fn(async () => ({ success: true, limit: 30, remaining: 29, reset: 0 }));

vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: async () => currentUser,
	getRequestUser: async () => currentUser,
}));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { materialGraphBuild: (...a) => buildLimit(...a) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../../api/_lib/sentry.js', () => ({ captureException: vi.fn() }));
vi.mock('../../api/_lib/alerts.js', () => ({ sendOpsAlert: vi.fn() }));
vi.mock('../../api/_lib/material-graph-llm.js', async (importOriginal) => {
	const real = await importOriginal();
	return { ...real, buildMaterialGraph: (...a) => buildSpy(...a) };
});

const llm = await vi.importActual('../../api/_lib/material-graph-llm.js');
const { buildMaterialGraph, MaterialGraphError, XAI_RESPONSES_URL, extractJson, checkBaseGraph, checkModelGraph, buildGrokRequest } = llm;
const { default: handler } = await import('../../api/material-graph.js');

const modelJson = (graph) => JSON.stringify({ nodes: graph.nodes, outputs: graph.outputs });
const GOOD = modelJson(presetGraph('glowing-stripes'));
// A colour wired into roughness: well-formed JSON that fails the type check.
const BAD = (() => {
	const g = presetGraph('brushed-metal');
	g.outputs.roughnessNode = 'dark';
	return modelJson(g);
})();

function xaiFetch(...texts) {
	const calls = [];
	const fn = vi.fn(async (url, init) => {
		calls.push({ url, init, body: JSON.parse(init.body) });
		const text = texts[Math.min(calls.length - 1, texts.length - 1)];
		return new Response(JSON.stringify(responsesCreateExample(text)), { status: 200, headers: { 'content-type': 'application/json' } });
	});
	fn.calls = calls;
	return fn;
}

function chain(...texts) {
	let i = 0;
	return vi.fn(async ({ accept }) => {
		const text = texts[Math.min(i++, texts.length - 1)];
		if (accept && !accept(text)) throw Object.assign(new Error('unusable'), { status: 502, code: 'unusable_completion' });
		return { text, provider: 'kilo', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' };
	});
}

const KEY = { GROK_API_KEY: 'xai-test-key' };
// The Grok-lane tests run as an internal account; the gate has its own test below.
const allowAll = async () => true;
const NO_KEY = {};

describe('system prompt recipes', () => {
	// Without these every model in the 2026-12-19 eval drew blobs for marble
	// veins, skipped brick mortar and wood rings, and let pulsing glows go black.
	it('teaches the pattern recipes, naming only node kinds the model may use', () => {
		const prompt = llm.systemPrompt();
		const recipes = prompt.slice(prompt.indexOf('Recipes'), prompt.indexOf('Example (brushed metal)'));
		for (const topic of ['veins', 'Stripes', 'Checkerboard', 'Bricks', 'Wood', 'Pulse', 'fresnel', 'opacityNode']) expect(recipes).toContain(topic);
		const allowed = new Set(llmKinds());
		const named = ['noise', 'positionLocal', 'positionWorld', 'normalWorld', 'cameraPosition', 'time', 'sin', 'abs', 'smoothstep', 'oneMinus', 'mix', 'channel', 'fract', 'step', 'max', 'mul', 'vec3', 'length', 'sub', 'div', 'dot', 'add'];
		for (const kind of named) {
			expect(recipes).toMatch(new RegExp(`\\b${kind}\\b`));
			expect(allowed.has(kind), kind).toBe(true);
		}
	});
});

describe('one time budget per request', () => {
	// Production sits behind a Cloudflare Tunnel, which drops a response that
	// takes over 100 s (HTTP 524). grok-4.7 at low effort can take a minute, so
	// the rounds share a 90 s budget instead of each having its own timeout.
	function slowFetch(clock, steps) {
		const calls = [];
		const fn = vi.fn(async (url, init, opts) => {
			const [ms, text] = steps[calls.length];
			calls.push({ opts });
			clock.t += ms;
			return new Response(JSON.stringify(responsesCreateExample(text)), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		fn.calls = calls;
		return fn;
	}

	it('gives the first Grok answer at most 70 s, leaving room for the free chain', async () => {
		const clock = { t: 0 };
		const fetchImpl = slowFetch(clock, [[10_000, GOOD]]);
		await llm.buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn(), now: () => clock.t });
		expect(fetchImpl.calls[0].opts.timeoutMs).toBe(70_000);
	});

	it('skips the repair round when the first answer used up the budget, instead of running past the proxy limit', async () => {
		const clock = { t: 0 };
		const fetchImpl = slowFetch(clock, [[75_000, BAD], [5_000, GOOD]]);
		const err = await llm.buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn(), now: () => clock.t }).catch((e) => e);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(err).toMatchObject({ status: 422, code: 'invalid_graph' });
	});

	it('gives the repair round only the time that is left', async () => {
		const clock = { t: 0 };
		const fetchImpl = slowFetch(clock, [[40_000, BAD], [5_000, GOOD]]);
		const out = await llm.buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn(), now: () => clock.t });
		expect(out.repaired).toBe(true);
		expect(fetchImpl.calls[1].opts.timeoutMs).toBe(50_000);
	});

	it('gives the free chain only the time left after Grok fails', async () => {
		const clock = { t: 0 };
		const fetchImpl = vi.fn(async () => {
			clock.t += 70_000;
			throw new Error('timed out');
		});
		const complete = chain(GOOD);
		const out = await llm.buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes', env: KEY, fetchImpl, complete, recordUsage: vi.fn(), now: () => clock.t });
		expect(out.grok_fallback).toBe('network');
		expect(complete.mock.calls[0][0].timeoutMs).toBe(20_000);
	});
});

describe('Grok lane (xAI Responses API, strict structured output)', () => {
	it('sends the schema as strict json_schema to grok-4.7 at low reasoning effort and returns a valid graph', async () => {
		const fetchImpl = xaiFetch(GOOD);
		const recordUsage = vi.fn();
		const complete = chain(GOOD);
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes on dark metal', env: KEY, fetchImpl, complete, recordUsage });

		expect(out).toMatchObject({ provider: 'xai', model: GROK_DEFAULT_MODEL, repaired: false });
		expect(validateGraph(out.graph).ok).toBe(true);
		expect(complete).not.toHaveBeenCalled();

		const [{ url, init, body }] = fetchImpl.calls;
		expect(url).toBe('https://api.x.ai/v1/responses');
		expect(url).toBe(XAI_RESPONSES_URL);
		expect(init.method).toBe('POST');
		expect(init.headers.authorization).toBe('Bearer xai-test-key');
		expect(body.model).toBe(GROK_DEFAULT_MODEL);
		// Chosen by the 24-prompt eval (scripts/material-graph-eval.mjs): the
		// flagship at low effort draws the best materials in about 20 s; its
		// default effort takes minutes.
		expect(body.model).toBe('grok-4.7');
		expect(body.reasoning).toEqual({ effort: 'low' });
		expect(body.store).toBe(false);
		expect(body.text.format).toEqual({ type: 'json_schema', name: 'tsl_material_graph', schema: toJsonSchema(), strict: true });
		expect(body.input.map((m) => m.role)).toEqual(['system', 'user']);
		expect(body.input[1].content).toBe('Build a material: neon stripes on dark metal');

		expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ lane: 'other', model: GROK_DEFAULT_MODEL, meta: { tool: 'material_graph' } }));
		expect(recordUsage.mock.calls[0][0].response.usage.input_tokens).toBe(32);
	});

	it("uses the caller's own saved Grok key first, and does not book it as platform spend", async () => {
		// Owner policy 2026-12-19: a user's own key (BYOK) may serve them; the
		// platform key serves only the owner's internal tests for now.
		const fetchImpl = xaiFetch(GOOD);
		const recordUsage = vi.fn();
		const loadUserKey = vi.fn(async () => 'xai-user-own-key');
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'u-7', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage, loadUserKey });
		expect(loadUserKey).toHaveBeenCalledWith('u-7');
		expect(fetchImpl.calls[0].init.headers.authorization).toBe('Bearer xai-user-own-key');
		expect(out).toMatchObject({ provider: 'xai', key_source: 'user' });
		expect(recordUsage).not.toHaveBeenCalled();
	});

	it('keeps the platform key for internal accounts: anyone else gets the free chain', async () => {
		// Owner rule 2026-12-19 (api/_lib/xai-access.js): the platform xAI key
		// serves only internal accounts until every Grok feature is tested.
		const fetchImpl = xaiFetch(GOOD);
		const hostAllowed = vi.fn(async (id) => id === 'admin-1');
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'u-7', env: KEY, fetchImpl, complete: chain(GOOD), loadUserKey: async () => null, hostAllowed });
		expect(hostAllowed).toHaveBeenCalledWith('u-7');
		expect(fetchImpl.calls).toHaveLength(0);
		expect(out.provider).not.toBe('xai');
		const internal = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'admin-1', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn(), loadUserKey: async () => null, hostAllowed });
		expect(internal).toMatchObject({ provider: 'xai', key_source: 'platform' });
		const anonymous = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: KEY, fetchImpl: xaiFetch(GOOD), complete: chain(GOOD), hostAllowed });
		expect(anonymous.provider).not.toBe('xai');
	});

	it('books the platform spend to the internal account that asked', async () => {
		// The ledger is how the team reads who spent the platform key during
		// internal testing; a row without its account cannot answer that.
		const recordUsage = vi.fn();
		await buildMaterialGraph({ prompt: 'brushed steel', userId: 'admin-1', env: KEY, fetchImpl: xaiFetch(GOOD), complete: chain(GOOD), recordUsage, loadUserKey: async () => null, hostAllowed: async () => true });
		expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ lane: 'other', accountId: 'admin-1' }));
	});

	it("says when xAI refused the caller's own key, and builds with the free chain", async () => {
		const fetchImpl = async () => new Response(JSON.stringify({ code: 'invalid-argument', error: 'Incorrect API key provided.' }), { status: 400 });
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'u-7', env: NO_KEY, fetchImpl, complete: chain(GOOD), loadUserKey: async () => 'xai-stale' });
		expect(out).toMatchObject({ grok_fallback: 'auth_failed', grok_fallback_key: 'user' });
		expect(out.provider).not.toBe('xai');
	});

	it('serves a caller with no saved key from the free chain when the server has no key', async () => {
		const fetchImpl = xaiFetch(GOOD);
		const loadUserKey = vi.fn(async () => null);
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'u-7', env: NO_KEY, fetchImpl, complete: chain(GOOD), loadUserKey });
		expect(fetchImpl.calls).toHaveLength(0);
		expect(out.provider).not.toBe('xai');
		expect(out.key_source).toBeUndefined();
	});

	it('a stored key that cannot be read counts as no key, never an error', async () => {
		const fetchImpl = xaiFetch(GOOD);
		const loadUserKey = vi.fn(async () => {
			throw new Error('db down');
		});
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', userId: 'u-7', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn(), loadUserKey });
		expect(fetchImpl.calls[0].init.headers.authorization).toBe('Bearer xai-test-key');
		expect(out).toMatchObject({ provider: 'xai', key_source: 'platform' });
	});

	it('repairs once with the validation errors fed back', async () => {
		const fetchImpl = xaiFetch(BAD, GOOD);
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: KEY, fetchImpl, complete: chain(), recordUsage: vi.fn() });
		expect(out).toMatchObject({ provider: 'xai', repaired: true });
		const repair = fetchImpl.calls[1].body.input;
		expect(repair.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
		expect(repair[2].content).toBe(BAD);
		expect(repair[3].content).toMatch(/Roughness takes number, but "dark" gives a colour/);
	});

	it('rejects a graph that is still invalid after the repair, without a preset in its place', async () => {
		const fetchImpl = xaiFetch(BAD, BAD);
		const complete = chain(GOOD);
		const err = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: KEY, fetchImpl, complete, recordUsage: vi.fn() }).catch((e) => e);
		expect(err).toBeInstanceOf(MaterialGraphError);
		expect(err).toMatchObject({ status: 422, code: 'invalid_graph' });
		expect(err.errors[0].code).toBe('type_mismatch');
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(complete).not.toHaveBeenCalled();
	});

	it('falls back to the free chain when xAI refuses the key, and says so', async () => {
		const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'Incorrect API key provided' }), { status: 401 }));
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'mossy stone', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn() });
		expect(out).toMatchObject({ provider: 'kilo', grok_fallback: 'auth_failed', repaired: false });
	});

	it('treats the live bad-key answer (HTTP 400 invalid-argument) as a refused key', async () => {
		// Recorded from api.x.ai on 2026-12-19 with an invalid bearer (docs/scene-studio.md).
		const live = '{"code":"invalid-argument","error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}';
		const fetchImpl = vi.fn(async () => new Response(live, { status: 400 }));
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'mossy stone', env: KEY, fetchImpl, complete: chain(GOOD), recordUsage: vi.fn() });
		expect(out.grok_fallback).toBe('auth_failed');
	});

	it('falls back when xAI cannot be reached or answers incomplete', async () => {
		const offline = vi.fn(async () => {
			throw new Error('fetch failed');
		});
		expect((await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'mossy stone', env: KEY, fetchImpl: offline, complete: chain(GOOD), recordUsage: vi.fn() })).grok_fallback).toBe('network');
		const incomplete = vi.fn(async () => new Response(JSON.stringify({ ...responsesCreateExample(''), status: 'incomplete' }), { status: 200 }));
		expect((await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'mossy stone', env: KEY, fetchImpl: incomplete, complete: chain(GOOD), recordUsage: vi.fn() })).grok_fallback).toBe('incomplete');
	});
});

describe('no-key lane (free LLM chain)', () => {
	it('never calls xAI and extracts the graph from a fenced reply', async () => {
		const fetchImpl = vi.fn();
		const complete = chain('Here is your material:\n```json\n' + GOOD + '\n```');
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'neon stripes', env: NO_KEY, fetchImpl, complete });
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(out).toMatchObject({ provider: 'kilo', repaired: false });
		expect(validateGraph(out.graph).ok).toBe(true);
		expect(out.grok_fallback).toBeUndefined();
		const args = complete.mock.calls[0][0];
		expect(args.system).toMatch(/JSON Schema the answer must satisfy/);
		expect(args.track).toEqual({ userId: null, tool: 'material-graph' });
	});

	it('repairs once, sending the previous answer and its errors', async () => {
		const complete = chain(BAD, GOOD);
		const out = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: NO_KEY, complete });
		expect(out.repaired).toBe(true);
		expect(complete.mock.calls[1][0].user).toMatch(/fails these checks:\n- Roughness takes number/);
	});

	it('rejects invalid output twice with 422 and the errors', async () => {
		const err = await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: NO_KEY, complete: chain(BAD, BAD) }).catch((e) => e);
		expect(err).toMatchObject({ status: 422, code: 'invalid_graph' });
		expect(err.errors.length).toBeGreaterThan(0);
	});

	it('answers 503 when no model can answer', async () => {
		const complete = vi.fn(async () => {
			throw Object.assign(new Error('chain exhausted'), { status: 502 });
		});
		await expect(buildMaterialGraph({ hostAllowed: allowAll, prompt: 'brushed steel', env: NO_KEY, complete })).rejects.toMatchObject({ status: 503, code: 'llm_unavailable' });
	});

	it('edits a base graph by sending it in the prompt', async () => {
		const complete = chain(GOOD);
		await buildMaterialGraph({ hostAllowed: allowAll, prompt: 'make the stripes orange', baseGraph: presetGraph('glowing-stripes'), env: NO_KEY, complete });
		expect(complete.mock.calls[0][0].user).toMatch(/^Here is the current graph:\n\{"nodes":\[\{"id":"uv"/);
	});

	it('refuses an empty or oversized prompt before any model call', async () => {
		const complete = chain(GOOD);
		await expect(buildMaterialGraph({ hostAllowed: allowAll, prompt: ' x ', env: NO_KEY, complete })).rejects.toMatchObject({ status: 400, code: 'missing_prompt' });
		await expect(buildMaterialGraph({ hostAllowed: allowAll, prompt: 'x'.repeat(601), env: NO_KEY, complete })).rejects.toMatchObject({ status: 400, code: 'prompt_too_long' });
		expect(complete).not.toHaveBeenCalled();
	});
});

describe('parsing helpers', () => {
	it('extractJson takes the object out of prose and rejects non-objects', () => {
		expect(extractJson('sure! {"a":1} done')).toEqual({ a: 1 });
		expect(extractJson('[1,2]')).toBeNull();
		expect(extractJson('no json here')).toBeNull();
		expect(extractJson('{"broken":')).toBeNull();
	});

	it('checkModelGraph refuses a texture node, which only a person can add', () => {
		// Review finding 2026-12-19: a model (or a prompt-injected caller) could
		// return a texture node pointing at any URL, and the browser would fetch it.
		const g = presetGraph('brushed-metal');
		g.nodes.push({ id: 'img', kind: 'texture', inputs: {}, params: { image: 'https://example.com/p.png' } });
		g.outputs.colorNode = 'img';
		const out = checkModelGraph({ nodes: g.nodes, outputs: g.outputs });
		expect(out.graph).toBeNull();
		expect(out.errors.map((e) => e.code)).toContain('not_allowed_kind');
	});

	it('checkBaseGraph refuses texture graphs and hostile kinds with a 400, never a 500', () => {
		const g = presetGraph('brushed-metal');
		g.nodes.push({ id: 'img', kind: 'texture', inputs: {}, params: { image: 'data:image/png;base64,AAAA' } });
		expect(() => checkBaseGraph(g)).toThrow(expect.objectContaining({ status: 400, code: 'unsupported_base_graph' }));
		expect(() => checkBaseGraph({ nodes: [{ id: 'a', kind: 'constructor' }] })).toThrow(expect.objectContaining({ status: 400, code: 'invalid_base_graph' }));
		expect(checkBaseGraph(presetGraph('glowing-stripes')).nodes.length).toBeGreaterThan(0);
	});

	it('checkModelGraph reports what the model wrote, not what migration tidied', () => {
		const g = presetGraph('brushed-metal');
		g.nodes[2].inputs.b = 'ghost';
		expect(checkModelGraph({ nodes: g.nodes, outputs: g.outputs }).errors[0].code).toBe('dangling_input');
		expect(checkModelGraph({ outputs: {} }).errors[0].code).toBe('bad_shape');
	});

	it('the repair request carries the previous answer and the errors', () => {
		const req = buildGrokRequest({ prompt: 'x y z', repair: { previousText: '{"nodes":[]}', errors: [{ message: 'Wire at least one material output' }] } });
		expect(req.input[3].content).toMatch(/- Wire at least one material output/);
	});
});

// ── The route ──
function makeRes() {
	return {
		statusCode: 0,
		body: null,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(b) { this.body = b ?? ''; },
		get headersSent() { return this.body !== null; },
		get writableEnded() { return this.body !== null; },
	};
}
const makeReq = (body, m = 'POST') => ({
	method: m,
	url: '/api/material-graph',
	headers: { host: 'three.ws', 'content-type': 'application/json' },
	socket: { remoteAddress: '127.0.0.1' },
	body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
});
const parse = (res) => JSON.parse(res.body);

describe('POST /api/material-graph', () => {
	beforeEach(() => {
		currentUser = null;
		buildSpy.mockReset();
		buildLimit.mockClear();
	});

	it('asks a signed-out caller to sign in and spends nothing', async () => {
		const res = makeRes();
		await handler(makeReq({ prompt: 'chrome' }), res);
		expect(res.statusCode).toBe(401);
		expect(parse(res)).toMatchObject({ error: 'sign_in_required', message: 'Sign in to build materials by prompt. A three.ws account is free.' });
		expect(buildSpy).not.toHaveBeenCalled();
	});

	it('returns the graph and the lane that built it', async () => {
		currentUser = { id: 'u-1' };
		buildSpy.mockResolvedValue({ graph: presetGraph('brushed-metal'), provider: 'xai', model: GROK_DEFAULT_MODEL, repaired: false });
		const res = makeRes();
		await handler(makeReq({ prompt: 'brushed steel' }), res);
		expect(res.statusCode).toBe(200);
		expect(parse(res)).toMatchObject({ ok: true, provider: 'xai', repaired: false });
		expect(buildSpy).toHaveBeenCalledWith({ prompt: 'brushed steel', baseGraph: null, userId: 'u-1' });
		expect(buildLimit).toHaveBeenCalledWith('user:u-1');
	});

	it('answers a null JSON body with 400, not a server error', async () => {
		currentUser = { id: 'u-1' };
		const res = makeRes();
		await handler(makeReq(null), res);
		expect(res.statusCode).toBe(400);
		expect(buildSpy).not.toHaveBeenCalled();
	});

	it('passes a 422 through with the validation errors', async () => {
		currentUser = { id: 'u-1' };
		buildSpy.mockRejectedValue(new MaterialGraphError('nope', { status: 422, code: 'invalid_graph', errors: [{ code: 'cycle', message: 'loop' }] }));
		const res = makeRes();
		await handler(makeReq({ prompt: 'brushed steel' }), res);
		expect(res.statusCode).toBe(422);
		expect(parse(res)).toEqual({ error: 'invalid_graph', message: 'nope', errors: [{ code: 'cycle', message: 'loop' }] });
	});

	it('refuses an invalid base_graph before calling a model', async () => {
		currentUser = { id: 'u-1' };
		const res = makeRes();
		await handler(makeReq({ prompt: 'make it red', base_graph: { nodes: [{ id: 'a', kind: 'warp' }], outputs: {} } }), res);
		expect(res.statusCode).toBe(400);
		expect(parse(res).error).toBe('invalid_base_graph');
		expect(buildSpy).not.toHaveBeenCalled();
	});

	it('serves a discovery doc on GET', async () => {
		const res = makeRes();
		await handler({ ...makeReq(undefined, 'GET') }, res);
		expect(res.statusCode).toBe(200);
		expect(parse(res)).toMatchObject({ route: '/api/material-graph', mcp_tool: 'build_material_graph' });
	});
});
