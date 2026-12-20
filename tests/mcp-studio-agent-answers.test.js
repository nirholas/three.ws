// What the free studio's 3D tools hand an agent that has no person watching.
//
// Work order 152 (forge-hardening 52), measured 2026-12-08 against production:
//   * a finished forge_free job came back from check_job/get_job with the GLB,
//     viewer and format but no file size and no engine, although the poll it
//     was built from carried both (backend "trellis_selfhost",
//     quality.metrics.sizeBytes 6806448); the engine goes out under its
//     public catalog name, since studio results carry no internal ids;
//   * a refused call carried a reason under one of three names (failure_code,
//     reason, status) or none at all ("Provide a text prompt...", a safety
//     refusal, a thrown handler error), `retryable` only when it was true, and
//     no link for a person to follow, so an agent could not tell "wait 45 s
//     and call again" from "this will never work" without parsing prose;
//   * no generation tool description said what a call costs or how long it
//     takes, so an agent learned both by calling.
// Each failure now carries a stable `code`, a plain `message`, an explicit
// `retryable` (the same call, unchanged, can succeed), `retry_after` seconds
// whenever retrying makes sense, and a `help_url` for a human.

import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../api/_mcp-studio/gpt-forge-client.js', async (importOriginal) => ({
	...(await importOriginal()),
	directPrompt: vi.fn(async () => null),
}));

const sizeProbe = vi.hoisted(() => ({ calls: [], length: '2048000' }));
vi.mock('../api/_lib/ssrf-guard.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		fetchSafePublicUrlPinned: vi.fn(async (url, init) => {
			sizeProbe.calls.push({ url, method: init?.method });
			return new Response(null, { status: 200, headers: { 'content-length': sizeProbe.length, 'content-type': 'model/gltf-binary' } });
		}),
	};
});

import { dispatch as rawDispatch, toolCatalogFor } from '../api/_mcp-studio/dispatch.js';
import { collectJob } from '../api/_mcp-studio/tools.js';
import { agentFailure, thrownFailure, FAILURE_CODES } from '../api/_mcp-studio/agent-failure.js';
import { signedInDispatch } from './_helpers/studio-account.js';

const dispatch = signedInDispatch(rawDispatch);
const req = { url: '/api/mcp-studio', headers: { host: 'three.ws', 'x-forwarded-proto': 'https' } };
const auth = { userId: null, rateKey: '127.0.0.1', scope: '' };
const callMsg = (name, args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
const DOCS = 'https://three.ws/docs/mcp-studio#errors';
const STATUS = 'https://three.ws/status';

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	sizeProbe.calls.length = 0;
});

// /api/gpt-forge answers the submit with `submit`, and a status poll with `poll`.
function forgeAnswers({ submit, poll }) {
	globalThis.fetch = vi.fn(async (url, init) => {
		const u = String(url);
		const method = init?.method || 'GET';
		if (u.includes('/api/gpt-forge') && method === 'POST' && submit) {
			const [status, body] = submit;
			return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		}
		if (u.includes('/api/gpt-forge') && method === 'GET' && poll) {
			const [status, body] = poll;
			return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		}
		return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
	});
}

async function forgeFree(args, opts = {}) {
	const out = await dispatch(callMsg('forge_free', args), auth, req, { surface: 'full', ...opts });
	return out.result;
}

// Every failure, whatever produced it, has the same five facts.
function expectAgentFailure(result, { code, retryable, retryAfter, help }) {
	expect(result.isError).toBe(true);
	const sc = result.structuredContent;
	expect(sc.error).toBe(true);
	expect(sc.code).toBe(code);
	expect(FAILURE_CODES).toContain(code);
	expect(typeof sc.message).toBe('string');
	expect(sc.message.length).toBeGreaterThan(10);
	expect(sc.retryable).toBe(retryable);
	if (retryAfter === undefined) expect(sc.retry_after).toBeUndefined();
	else expect(sc.retry_after).toBe(retryAfter);
	expect(sc.help_url).toBe(help);
	const text = result.content[0].text;
	expect(text).toMatch(retryable ? /can succeed/ : /will not help/);
	if (retryAfter) expect(text).toMatch(new RegExp(`${retryAfter} ?s\\b`));
	expect(text).toContain(help);
}

describe('a refused submit tells the agent what happened, whether to retry, when, and where to send a person', () => {
	it('no account: sign_in_required, not retryable, the API key page', async () => {
		forgeAnswers({});
		const r = await forgeFree({ prompt: 'a brass telescope' }, { account: null });
		expectAgentFailure(r, { code: 'sign_in_required', retryable: false, help: 'https://three.ws/dashboard/api-keys' });
		expect(r.structuredContent.status).toBe('sign_in_required');
		expect(r.structuredContent.sign_in_url).toBe('https://three.ws/api/mcp-studio?connect');
		expect(r.structuredContent.server_url).toBe('https://three.ws/api/mcp-studio?auth=oauth');
		expect(r._meta['mcp/www_authenticate'][0]).toContain('resource_metadata=');
	});

	it('a read-only OAuth grant: insufficient_scope, not retryable, the reconnect link', async () => {
		forgeAnswers({});
		const r = await forgeFree({ prompt: 'a brass telescope' }, { account: { userId: '9a8b7c6d-0000-4000-8000-00000000c0de', source: 'oauth', scope: 'avatars:read' } });
		expectAgentFailure(r, { code: 'insufficient_scope', retryable: false, help: 'https://three.ws/api/mcp-studio?connect' });
	});

	it('a session that expired past the gate: the generator 401 becomes sign_in_required', async () => {
		forgeAnswers({ submit: [401, { error: 'sign_in_required', message: 'Sign in to make a 3D model.', sign_in_url: '/login', api_keys_url: '/dashboard/api-keys' }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'sign_in_required', retryable: false, help: 'https://three.ws/dashboard/api-keys' });
		expect(r.structuredContent.failure_code).toBe('sign_in_required');
	});

	it('every engine busy: busy, retryable, the stated wait in seconds', async () => {
		forgeAnswers({ submit: [503, { error: 'generation_unavailable', message: 'Every 3D engine that could take this generation is busy or restarting.', retry_after: 45, retryable: true }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'busy', retryable: true, retryAfter: 45, help: STATUS });
		expect(r.structuredContent.failure_code).toBe('busy');
	});

	it('a place in the waiting line: busy, retryable, when to call again to keep it', async () => {
		forgeAnswers({ submit: [429, { error: 'forge_queued', queued: true, position: 3, eta_seconds: 135, retry_after: 15, message: "You're number 3 in line." }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'busy', retryable: true, retryAfter: 15, help: STATUS });
		expect(r.structuredContent).toMatchObject({ queued: true, position: 3 });
	});

	it("the account's daily limit: daily_limit, retryable after the reset, the wait in seconds", async () => {
		const reset = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
		forgeAnswers({ submit: [429, { error: 'rate_limited', limit: 'daily_generations', reset_at: reset, retry_after: 10800, message: 'You have used today\'s generations.' }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'daily_limit', retryable: true, retryAfter: 10800, help: DOCS });
		expect(r.structuredContent.reset_at).toBe(reset);
	});

	it('an engine that is offline: lane_offline, not retryable, the engines to switch to', async () => {
		forgeAnswers({ submit: [503, { error: 'lane_offline', backend: 'pixal3d', message: 'Match my photo (Pixal3D) is offline right now.', retryable: false, retry_backends: ['trellis_selfhost'] }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'lane_offline', retryable: false, help: STATUS });
		expect(r.structuredContent.retry_backends).toEqual(['trellis_selfhost']);
	});

	it('a deployment with no generator: not_configured, not retryable', async () => {
		forgeAnswers({ submit: [503, { error: 'unconfigured', message: 'Text-to-3D generation is not configured on this deployment.' }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'not_configured', retryable: false, help: STATUS });
	});

	it('a generator error: provider_error, retryable, a default wait', async () => {
		forgeAnswers({ submit: [500, { message: 'the 3D generator returned 500' }] });
		const r = await forgeFree({ prompt: 'a brass telescope' });
		expectAgentFailure(r, { code: 'provider_error', retryable: true, retryAfter: 30, help: STATUS });
	});

	it('a prompt too short once trimmed: invalid_input, not retryable', async () => {
		forgeAnswers({});
		const r = await forgeFree({ prompt: '  ab ' });
		expectAgentFailure(r, { code: 'invalid_input', retryable: false, help: DOCS });
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('a prompt the content gate refuses: safety_blocked, not retryable', async () => {
		forgeAnswers({});
		const r = await forgeFree({ prompt: 'a gory zombie' });
		expectAgentFailure(r, { code: 'safety_blocked', retryable: false, help: DOCS });
	});

	it('an object sent to the avatar rigger: invalid_input naming the override', async () => {
		forgeAnswers({});
		const out = await dispatch(callMsg('forge_avatar', { prompt: 'a wooden chair' }), auth, req, { surface: 'full' });
		expectAgentFailure(out.result, { code: 'invalid_input', retryable: false, help: DOCS });
		expect(out.result.structuredContent.message).toMatch(/allow_non_humanoid/);
	});
});

describe('a status check that cannot hand back a model says why, on check_job and get_job alike', () => {
	for (const tool of ['check_job', 'get_job']) {
		it(`${tool}: an unrecognized handle is unknown_job, not retryable`, async () => {
			forgeAnswers({ poll: [404, { error: 'not_found' }] });
			const out = await dispatch(callMsg(tool, { job_id: 'f1.not-a-real-job-handle' }), auth, req, { surface: 'full' });
			expectAgentFailure(out.result, { code: 'unknown_job', retryable: false, help: DOCS });
		});

		it(`${tool}: a check that failed is check_failed, retryable, with the wait`, async () => {
			forgeAnswers({ poll: [502, { message: 'bad gateway' }] });
			const out = await dispatch(callMsg(tool, { job_id: 'f1.abcdefabcdefabcdef' }), auth, req, { surface: 'full' });
			expectAgentFailure(out.result, { code: 'check_failed', retryable: true, retryAfter: 10, help: STATUS });
			expect(out.result.structuredContent.status).toBe('unknown');
		});

		it(`${tool}: a generation that failed is generation_failed, not retryable`, async () => {
			forgeAnswers({ poll: [200, { job_id: 'f1.abcdefabcdefabcdef', status: 'failed', error: 'the mesh came back empty' }] });
			const out = await dispatch(callMsg(tool, { job_id: 'f1.abcdefabcdefabcdef' }), auth, req, { surface: 'full' });
			expectAgentFailure(out.result, { code: 'generation_failed', retryable: false, help: DOCS });
		});
	}

	it('a submit the generator refused as busy is not retryable by checking again, and says when to start anew', async () => {
		forgeAnswers({ poll: [200, { job_id: 't1.abcdefabcdefabcdef', status: 'failed', reason: 'busy', retry_after: 20, error: 'busy' }] });
		const out = await dispatch(callMsg('check_job', { job_id: 't1.abcdefabcdefabcdef' }), auth, req, { surface: 'full' });
		expectAgentFailure(out.result, { code: 'busy', retryable: false, retryAfter: 20, help: STATUS });
	});
});

describe('the failure normalizer, for what no live answer above reaches', () => {
	const base = 'https://three.ws';

	it('maps every failure code to an explicit retry rule and a help link', () => {
		for (const code of FAILURE_CODES) {
			const r = agentFailure({ content: [{ type: 'text', text: 'x happened.' }], structuredContent: { error: true, message: 'x happened.', code }, isError: true }, { base });
			expect(typeof r.structuredContent.retryable, code).toBe('boolean');
			expect(r.structuredContent.help_url, code).toMatch(/^https:\/\/three\.ws\//);
			if (r.structuredContent.retryable) expect(r.structuredContent.retry_after, code).toBeGreaterThan(0);
		}
	});

	it('an inline wait that ended with no handle is timeout, retryable', () => {
		const r = agentFailure({ content: [{ type: 'text', text: 'Generation is taking longer than expected. Please try again.' }], structuredContent: { error: true, message: 'Generation is taking longer than expected. Please try again.', code: 'timeout' }, isError: true }, { base });
		expect(r.structuredContent).toMatchObject({ code: 'timeout', retryable: true, retry_after: 15, help_url: `${base}/status` });
	});

	it('a failure with no code at all still gets a stable one', () => {
		const r = agentFailure({ content: [{ type: 'text', text: 'Something odd.' }], isError: true }, { base });
		expect(r.structuredContent).toMatchObject({ error: true, code: 'tool_error', message: 'Something odd.', retryable: false, help_url: `${base}/docs/mcp-studio#errors` });
	});

	it('an upstream HTTP status decides retry when the code is the tool\'s own', () => {
		const busy = agentFailure({ content: [{ type: 'text', text: 'The capture worker is busy.' }], structuredContent: { error: true, message: 'The capture worker is busy.', reason: 'capture_busy', http_status: 503 }, isError: true }, { base });
		expect(busy.structuredContent).toMatchObject({ code: 'capture_busy', retryable: true, retry_after: 30 });
		const bad = agentFailure({ content: [{ type: 'text', text: 'That file is not a panorama.' }], structuredContent: { error: true, message: 'That file is not a panorama.', reason: 'bad_source', http_status: 400 }, isError: true }, { base });
		expect(bad.structuredContent).toMatchObject({ code: 'bad_source', retryable: false });
	});

	it('a tool\'s own { code, message } error object is kept and its code used', () => {
		const error = { code: 'registration_failed', message: 'The camera path could not be recovered.' };
		const r = agentFailure({ content: [{ type: 'text', text: error.message }], structuredContent: { job_id: 'cap-1', status: 'failed', error, message: error.message }, isError: true }, { base });
		expect(r.structuredContent).toMatchObject({ code: 'registration_failed', retryable: false, error });
	});

	it('leaves a success alone', () => {
		const okResult = { content: [{ type: 'text', text: 'done' }], structuredContent: { glbUrl: 'https://three.ws/cdn/a.glb' } };
		expect(agentFailure(okResult, { base })).toBe(okResult);
	});

	it('is idempotent', () => {
		const once = agentFailure({ content: [{ type: 'text', text: 'Busy.' }], structuredContent: { error: true, message: 'Busy.', failure_code: 'busy', retry_after: 9 }, isError: true }, { base });
		const twice = agentFailure(once, { base });
		expect(twice.content[0].text).toBe(once.content[0].text);
		expect(twice.structuredContent).toEqual(once.structuredContent);
	});

	it('a thrown database outage is service_unavailable, retryable in seconds', () => {
		const r = thrownFailure('database temporarily unavailable, retry shortly (ref abc123)', { base });
		expect(r.structuredContent).toMatchObject({ code: 'service_unavailable', retryable: true, retry_after: 5, help_url: `${base}/status` });
		expect(r.content[0].text).toMatch(/^Error: database temporarily unavailable/);
	});

	it('a thrown internal error is internal_error, retryable once later, with its reference', () => {
		const r = thrownFailure('internal error (ref abc123)', { base });
		expect(r.structuredContent).toMatchObject({ code: 'internal_error', retryable: true, retry_after: 30 });
		expect(r.structuredContent.message).toContain('abc123');
	});

	it('a thrown handler message the caller can fix is invalid_input', () => {
		const r = thrownFailure('That image URL is not allowed.', { base, userMessage: true });
		expect(r.structuredContent).toMatchObject({ code: 'invalid_input', retryable: false });
	});
});

describe('a finished model names its file size and the engine that made it', () => {
	const DONE = {
		job_id: 'f1.abcdefabcdefabcdef',
		status: 'done',
		glb_url: 'https://three.ws/cdn/forge/anon/d4a1d4de.glb',
		backend: 'trellis_selfhost',
		tier: 'standard',
		path: 'image',
		quality: { metrics: { sizeBytes: 6806448, triangleCount: 28678 } },
	};

	it('check_job: size_bytes and engine come from the poll, with no extra request', async () => {
		forgeAnswers({ poll: [200, DONE] });
		const out = await collectJob('https://three.ws', DONE.job_id);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent).toMatchObject({
			glbUrl: DONE.glb_url,
			format: 'glb',
			size_bytes: 6806448,
			engine: 'TRELLIS (self-host)',
		});
		expect(out.structuredContent.viewerUrl).toMatch(/^https:\/\/three\.ws\//);
		expect(out.content[0].text).toMatch(/6\.8 MB/);
		expect(out.content[0].text).toMatch(/made by TRELLIS \(self-host\)/);
		// The public engine name, never the internal lane id.
		expect(JSON.stringify(out)).not.toContain('trellis_selfhost');
		expect(sizeProbe.calls).toEqual([]);
	});

	it('get_job: the same facts through the dispatcher', async () => {
		forgeAnswers({ poll: [200, DONE] });
		const out = await dispatch(callMsg('get_job', { job_id: DONE.job_id }), auth, req, { surface: 'full' });
		expect(out.result.structuredContent).toMatchObject({ size_bytes: 6806448, engine: 'TRELLIS (self-host)', status: 'done' });
	});

	it('a backend the catalog does not name is left out, not echoed', async () => {
		forgeAnswers({ poll: [200, { ...DONE, backend: 'nvidia-internal' }] });
		const out = await collectJob('https://three.ws', DONE.job_id);
		expect(out.structuredContent.engine).toBeUndefined();
		expect(out.structuredContent.size_bytes).toBe(6806448);
		expect(JSON.stringify(out)).not.toContain('nvidia-internal');
	});

	it('a poll without a size reads it from the file itself, through the SSRF guard', async () => {
		const { quality: _q, ...bare } = DONE;
		forgeAnswers({ poll: [200, bare] });
		const out = await collectJob('https://three.ws', DONE.job_id);
		expect(out.structuredContent.size_bytes).toBe(2048000);
		expect(sizeProbe.calls).toEqual([{ url: DONE.glb_url, method: 'HEAD' }]);
	});

	it('forge_free that finishes inside the call carries the same facts', async () => {
		forgeAnswers({ submit: [200, DONE] });
		const r = await forgeFree({ prompt: 'a small three-legged wooden milking stool' });
		expect(r.isError).toBeFalsy();
		expect(r.structuredContent).toMatchObject({ size_bytes: 6806448, engine: 'TRELLIS (self-host)' });
		expect(JSON.stringify(r)).not.toContain('trellis_selfhost');
	});
});

describe('each generation tool says what it costs and how long it takes', () => {
	const GENERATORS = ['forge_free', 'text_to_avatar', 'mesh_forge', 'rig_mesh', 'forge_avatar', 'refine_model'];
	for (const surface of ['full', 'chatgpt', 'grok']) {
		it(`${surface}: cost, account and timing in every generation description`, () => {
			const tools = Object.fromEntries(toolCatalogFor(surface).map((t) => [t.name, t]));
			for (const name of GENERATORS) {
				if (!tools[name]) continue;
				const d = tools[name].description;
				expect(d, name).toMatch(/Cost: free/);
				expect(d, name).toMatch(/three\.ws account/);
				expect(d, name).toMatch(/40 s/);
				expect(d, name).toMatch(/minute/);
				expect(d, name).toMatch(/Use this (when|to)/);
			}
			expect(tools.forge_free).toBeTruthy();
		});
	}

	it('the status tools say how fast they answer and how to wait', () => {
		for (const surface of ['full', 'chatgpt']) {
			const tools = Object.fromEntries(toolCatalogFor(surface).map((t) => [t.name, t]));
			for (const name of ['check_job', 'get_job']) {
				if (!tools[name]) continue;
				expect(tools[name].description, `${surface}:${name}`).toMatch(/Cost: free/);
				expect(tools[name].description, `${surface}:${name}`).toMatch(/seconds/);
			}
		}
	});
});

describe('the answer bound a description promises is the one the dispatcher enforces', () => {
	it('matches every surface budget', async () => {
		const { STUDIO_ANSWER_SECONDS } = await import('../api/_mcp-studio/tool-facts.js');
		const d = await import('../api/_mcp-studio/dispatch.js');
		for (const ms of [d.STUDIO_UNSTREAMED_CALL_BUDGET_MS, d.CHATGPT_CALL_BUDGET_MS, d.GROK_CALL_BUDGET_MS]) {
			expect(Math.ceil(ms / 1000)).toBeLessThanOrEqual(STUDIO_ANSWER_SECONDS);
		}
	});
});
