// What a ChatGPT tool call says when /api/gpt-forge refuses the submit.
//
// Found 2026-12-07 while porting the /api/forge fixes to the ChatGPT copy:
//   * every 503 the generator answers mapped to not_configured, so a busy
//     engine with a stated wait (lane_unavailable, generation_unavailable, a
//     full waiting line) and an engine that is offline until someone fixes it
//     (lane_offline) all reached the assistant as "This capability is
//     temporarily unavailable. Please try again later.", with no wait and no
//     next step;
//   * a 401 sign_in_required past the dispatch gate (an expired session)
//     fell to "Could not generate the model right now", with no sign-in link;
//   * a real place in the image waiting line (429 forge_queued) was worded as
//     a generic busy refusal, and once it went through a submit ticket the
//     assistant was told "nothing is waiting in line for it".
// Each refusal must say what happened, what to tell the user, and when (or
// whether) to call again.

import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../api/_mcp-studio/gpt-forge-client.js', async (importOriginal) => ({
	...(await importOriginal()),
	directPrompt: vi.fn(async () => null),
}));

import { startForge } from '../api/_mcp-studio/gpt-forge-client.js';
import { resolveTicket } from '../api/_lib/forge-submit-ticket.js';
import { dispatch as rawDispatch } from '../api/_mcp-studio/dispatch.js';
import { collectJob } from '../api/_mcp-studio/tools.js';
import { signedInDispatch } from './_helpers/studio-account.js';

const dispatch = signedInDispatch(rawDispatch);
const req = { headers: { host: 'three.ws', 'x-forwarded-proto': 'https' } };
const auth = { userId: null, rateKey: '127.0.0.1', scope: '' };
const callMsg = (name, args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

// The generator's own answers, as api/gpt-forge.js and api/_lib/forge-line.js
// send them today.
const ANSWERS = {
	laneUnavailable: [503, { error: 'lane_unavailable', backend: 'pixal3d', message: 'Match my photo (Pixal3D) is busy or warming up right now. Try again in a moment, or switch to another engine.', retry_after: 30, retryable: true }],
	allBusy: [503, { error: 'generation_unavailable', message: 'Every 3D engine that could take this generation is busy or restarting. Try again in about 45 seconds; your prompt and settings are kept.', retry_after: 45, retryable: true }],
	full: [503, { error: 'forge_full', queued: false, depth: 20, max_depth: 20, retry_after: 600, message: 'Forge is full right now: 20 people are already waiting for the image step. Come back in about 10 minutes.' }],
	offline: [503, { error: 'lane_offline', backend: 'pixal3d', message: 'Match my photo (Pixal3D) is offline right now and retrying will not help. Switch to another engine to build this model.', retryable: false, retry_backends: ['trellis_selfhost'] }],
	unconfigured: [503, { error: 'unconfigured', message: 'Text-to-3D generation is not configured on this deployment.' }],
	noTime: [503, { error: 'generation_unavailable', message: "Today's free 3D generation time is used up. It comes back in about 3 hours.", retry_after: 11520, retryable: true }],
	noRegion: [403, { error: 'no_engine_in_region', message: 'Free 3D generation cannot run in your region right now: the only engine working today has a licence that excludes it. Trying again will not help until another engine is back. Nothing was charged.', retryable: false }],
	noSketchWorker: [501, { error: 'backend_unconfigured', backend: 'triposg', message: 'Sketch-to-3D is not configured on this deployment.' }],
	queued: [429, { error: 'forge_queued', limit: 'provider_busy', queued: true, position: 3, ahead: 2, depth: 3, eta_seconds: 135, interval_seconds: 45, retry_after: 15, check_again_seconds: 15, line_url: '/api/gpt-forge?line=1', message: "You're number 3 in line. Your generation starts in about 2 minutes." }],
	signIn: [401, { error: 'sign_in_required', message: 'Sign in to make a 3D model. A three.ws account is free.', sign_in_url: '/login', api_keys_url: '/dashboard/api-keys' }],
};

function answerSubmitWith([status, body]) {
	globalThis.fetch = vi.fn(async (url, init) => {
		if (String(url).includes('/api/gpt-forge') && (init?.method || 'GET') === 'POST') {
			return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		}
		return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
	});
}

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

async function startErr(answer) {
	answerSubmitWith(answer);
	return startForge('https://three.ws', { prompt: 'a brass telescope' }).then(
		() => null,
		(e) => e,
	);
}

describe('startForge maps each refusal to what it means', () => {
	it('a busy engine with a stated wait is busy, with the wait and the server wording', async () => {
		for (const [key, wait] of [['laneUnavailable', 30], ['allBusy', 45], ['full', 600]]) {
			const err = await startErr(ANSWERS[key]);
			expect(err.code, key).toBe('busy');
			expect(err.retryAfter, key).toBe(wait);
			expect(err.serverMessage, key).toBe(ANSWERS[key][1].message);
		}
	});

	it('an offline engine is lane_offline, not retryable, with the engines to switch to', async () => {
		const err = await startErr(ANSWERS.offline);
		expect(err.code).toBe('lane_offline');
		expect(err.retryBackends).toEqual(['trellis_selfhost']);
	});

	it('a deployment with no generator configured stays not_configured', async () => {
		expect((await startErr(ANSWERS.unconfigured)).code).toBe('not_configured');
	});

	it('an engine this deployment does not run is not_configured, so a caller can take another route', async () => {
		expect((await startErr(ANSWERS.noSketchWorker)).code).toBe('not_configured');
	});

	it('a place in the waiting line carries its position and start time', async () => {
		const err = await startErr(ANSWERS.queued);
		expect(err.code).toBe('busy');
		expect(err).toMatchObject({ queued: true, position: 3, etaSeconds: 135, retryAfter: 15 });
	});
});

describe('the ChatGPT tool result for each refusal', () => {
	async function toolResult(answer) {
		answerSubmitWith(answer);
		const out = await dispatch(callMsg('forge_free', { prompt: 'a brass telescope' }), auth, req, { surface: 'chatgpt' });
		return out.result;
	}

	it('a long wait is told to the user and never turned into a retry loop', async () => {
		const r = await toolResult(ANSWERS.noTime);
		const text = r.content[0].text;
		expect(text).toMatch(/used up/);
		expect(text).toMatch(/about 3 hours/);
		expect(text).toMatch(/do not call this tool again before then/i);
		expect(text).not.toMatch(/call this tool again in about/i);
		expect(r.structuredContent.retry_after).toBe(11520);
	});

	it('collecting such a job later gives the same reason and wait', async () => {
		const [status, body] = ANSWERS.noTime;
		const out = resolveTicket({ status, body });
		globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ job_id: 't1.abcdefabcdefabcdef', status: 'failed', error: out.message, reason: 'busy', retry_after: out.retryAfter }), { status: 200, headers: { 'content-type': 'application/json' } }));
		const r = await collectJob('https://three.ws', 't1.abcdefabcdefabcdef');
		expect(r.content[0].text).toMatch(/used up/);
		expect(r.content[0].text).toMatch(/about 3 hours/);
		expect(r.structuredContent).toMatchObject({ reason: 'busy', retry_after: 11520 });
	});

	it('a place in line says the position, what to tell the user, and when to call again', async () => {
		const r = await toolResult(ANSWERS.queued);
		expect(r.isError).toBe(true);
		const text = r.content[0].text;
		expect(text).toMatch(/number 3 in line/);
		expect(text).toMatch(/about 2 minutes/);
		expect(text).toMatch(/tell the user/i);
		expect(text).toMatch(/again in about 15s/);
		expect(r.structuredContent).toMatchObject({ failure_code: 'busy', retry_after: 15, queued: true, position: 3, eta_seconds: 135 });
	});

	it('a busy engine says the server wording and the stated wait', async () => {
		const r = await toolResult(ANSWERS.allBusy);
		const text = r.content[0].text;
		expect(text).toMatch(/Every 3D engine that could take this generation is busy/);
		expect(text).toMatch(/tell the user/i);
		expect(text).toMatch(/about 45s/);
		expect(text).not.toMatch(/temporarily unavailable\. Please try again later/);
		expect(r.structuredContent).toMatchObject({ failure_code: 'busy', retry_after: 45 });
	});

	it('an offline engine says not to retry and which engine to switch to', async () => {
		const r = await toolResult(ANSWERS.offline);
		const text = r.content[0].text;
		expect(text).toMatch(/offline/);
		expect(text).toMatch(/retrying will not help|do not retry/i);
		expect(text).toMatch(/trellis_selfhost/);
		expect(r.structuredContent).toMatchObject({ failure_code: 'lane_offline', retry_backends: ['trellis_selfhost'] });
		expect(r.structuredContent.retry_after).toBeUndefined();
	});

	it('a sign-in refusal gives absolute sign-in and API key links', async () => {
		const r = await toolResult(ANSWERS.signIn);
		const text = r.content[0].text;
		expect(text).toMatch(/Sign in to make a 3D model/);
		expect(text).toMatch(/https:\/\/three\.ws\/login/);
		expect(text).toMatch(/https:\/\/three\.ws\/dashboard\/api-keys/);
		expect(r.structuredContent).toMatchObject({
			failure_code: 'sign_in_required',
			sign_in_url: 'https://three.ws/login',
			api_keys_url: 'https://three.ws/dashboard/api-keys',
		});
	});
});

describe('a region no working engine may serve', () => {
	it('gives the reason and tells the assistant to stop', async () => {
		answerSubmitWith(ANSWERS.noRegion);
		const res = await dispatch(callMsg('forge_free', { prompt: 'a brass astrolabe' }), auth, req);
		const text = res.result.content[0].text;
		expect(res.result.isError).toBe(true);
		expect(text).toMatch(/cannot run in your region/);
		expect(text).toMatch(/do not call this tool again/);
		expect(text).not.toMatch(/try again\./i);
		expect(res.result.structuredContent.failure_code).toBe('no_engine_in_region');
	});
});

describe('a ticketed submit that landed in the waiting line', () => {
	it('says the place is real and how to keep it, not that nothing is waiting', () => {
		const out = resolveTicket({ status: 429, body: ANSWERS.queued[1] });
		expect(out).toMatchObject({ kind: 'failed', busy: true, queued: true, position: 3, retryAfter: 15 });
		expect(out.message).not.toMatch(/nothing is waiting in line/);
		expect(out.message).toMatch(/number 3 in line/);
		expect(out.message).toMatch(/again in about 15s/);
	});

	it('still says nothing is waiting for a busy refusal that held no place', () => {
		const out = resolveTicket({ status: 429, body: { error: 'rate_limited', retry_after: 39 } });
		expect(out.queued).toBeUndefined();
		expect(out.message).toMatch(/nothing is waiting in line/);
	});
});

describe('check_job on a ticket that landed in the waiting line', () => {
	it('tells the assistant the place is real, where it is, and when to make the request again', async () => {
		const ticketed = resolveTicket({ status: 429, body: ANSWERS.queued[1] });
		globalThis.fetch = vi.fn(async () =>
			new Response(
				JSON.stringify({ job_id: 't1.abcdefabcdefabcdef', status: 'failed', error: ticketed.message, reason: 'busy', retry_after: 15, queued: true, position: 3 }),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			),
		);
		const out = await collectJob('https://three.ws', 't1.abcdefabcdefabcdef');
		const text = out.content[0].text;
		expect(out.isError).toBe(true);
		expect(text).not.toMatch(/nothing is waiting in line/);
		expect(text).toMatch(/number 3 in line/);
		expect(text).toMatch(/tell the user/i);
		expect(text).toMatch(/again in about 15s/);
		expect(out.structuredContent).toMatchObject({ reason: 'busy', retry_after: 15, queued: true, position: 3 });
	});
});
