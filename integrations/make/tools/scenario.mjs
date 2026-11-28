// The end-to-end scenario both Make app suites run: every module, every RPC,
// the connection test, the webhook attach/detach, and the API error case that
// Make's review asks for. tests/make-app-live.test.js runs it against
// production (and with MAKE_RECORD=1 saves every exchange to
// integrations/make/test/fixtures/live-run.json); tests/make-app.test.js
// replays that recording and checks the runner sends the identical requests.
//
// It mirrors the scenarios the owner builds in Make for review
// (integrations/make/SUBMITTING.md), so a green run here predicts a green
// run there.

import { MakeError } from './iml-runner.mjs';

// A real Forge output that stays published, used for the save step so the
// scenario never depends on a fresh generation finishing inside a test.
export const SAVED_GLB_URL = 'https://three.ws/cdn/forge/063bba73c280/1587ae10-6f80-4454-ae15-9faf8237130d.glb';

/**
 * @param {ReturnType<import('./iml-runner.mjs').createRunner>} run
 * @param {{ apiKey: string, prompt: string, hookUrl: string, stamp: string }} input
 */
export async function runScenario(run, { apiKey, prompt, hookUrl, stamp }) {
	const steps = {};

	steps.connection = await run.connectionTest({ apiKey });

	steps.rpc = {
		listAgents: await run.rpc('listAgents'),
		listModels: await run.rpc('listModels'),
		listEventTypes: await run.rpc('listEventTypes'),
		listChatModels: await run.rpc('listChatModels'),
		listStrategies: await run.rpc('listStrategies'),
	};

	// Agents: create, read, update, talk to, list, delete.
	const [created] = await run.module('createAgent', { name: `Make check ${stamp}`, persona: 'Created by the three.ws Make app check.' });
	steps.createAgent = created;
	[steps.getAgent] = await run.module('getAgent', { agentId: created.id });
	[steps.updateAgent] = await run.module('updateAgent', { agentId: created.id, name: `Make check ${stamp} (renamed)` });
	[steps.sendMessage] = await run.module('sendMessage', { agentId: created.id, message: 'Reply with one short friendly sentence.' });
	steps.listAgents = await run.module('listAgents', { limit: 3 });
	[steps.deleteAgent] = await run.module('deleteAgent', { agentId: created.id });

	// The error scenario: the agent is gone, so Get an Agent must raise a
	// DataError carrying the API's own message.
	try {
		await run.module('getAgent', { agentId: created.id });
		steps.errorCase = { raised: false };
	} catch (err) {
		if (!(err instanceof MakeError)) throw err;
		steps.errorCase = { raised: true, type: err.type, message: err.message, statusCode: err.statusCode };
	}

	// 3D models: generate (and look the job up), save, read, update, list.
	[steps.generateModel] = await run.module('generateModel', { prompt, tier: 'draft' });
	if (steps.generateModel.jobId) [steps.getGeneration] = await run.module('getGeneration', { jobId: steps.generateModel.jobId });
	[steps.saveModel] = await run.module('saveModel', {
		glbUrl: SAVED_GLB_URL,
		name: `Make check ${stamp}`,
		visibility: 'private',
		tags: ['make-check'],
		prompt: 'a small wooden chair',
	});
	const modelId = steps.saveModel.avatar.id;
	[steps.getModel] = await run.module('getModel', { modelId });
	[steps.updateModel] = await run.module('updateModel', { modelId, description: `Updated by the Make app check ${stamp}.` });
	steps.listModels = await run.module('listModels', { limit: 3, visibility: 'private' });

	// The universal module.
	[steps.makeApiCall] = await run.module('makeApiCall', { url: '/api/v1/me', method: 'GET', headers: [], qs: [] });

	// The instant trigger: register the hook the way Make does on activation,
	// then remove it the way Make does on deactivation.
	steps.attach = await run.attach({ events: ['forge.completed', 'agent.created'] }, hookUrl);
	await run.detach(steps.attach);
	steps.detached = true;

	return steps;
}

const parseBody = (body) => {
	if (body === undefined || body === null) return null;
	try {
		return JSON.parse(body);
	} catch {
		return body;
	}
};

// Response fields that must never land in a committed recording. The webhook
// create response carries the endpoint's signing secret; the endpoint is
// deleted a moment later, but the secret still has no place in git.
const REDACT = /^(secret|signingSecret|signing_secret|email|apiKey|api_key|token|accessToken|access_token)$/;

// The repo bans the em-dash and en-dash glyphs in committed text, and some
// stored production strings (the seeded starter persona) contain one. Recorded
// strings swap them for a comma; no request the replay compares carries one.
const DASHES = /\s*[\u2013\u2014]\s*/g;

export function redact(value) {
	if (typeof value === 'string') return value.replace(DASHES, ', ');
	if (Array.isArray(value)) return value.map(redact);
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, REDACT.test(k) && typeof v === 'string' ? '[redacted]' : redact(v)]));
	}
	return value;
}

/**
 * Wrap an http implementation so every exchange is kept for the recorded
 * replay. Headers are never kept (the key travels in one), and secret-looking
 * response fields are redacted.
 */
export function recordingHttp(http) {
	const exchanges = [];
	const wrapped = async (req) => {
		const res = await http(req);
		exchanges.push({
			request: { method: req.method, url: req.url, body: parseBody(req.body) },
			response: { status: res.status, body: redact(res.body) },
		});
		return res;
	};
	return { http: wrapped, exchanges };
}

/**
 * Replay recorded exchanges in order, failing on any request that differs
 * from the recording in method, URL or body.
 */
export function replayHttp(exchanges) {
	let i = 0;
	const http = async (req) => {
		const next = exchanges[i];
		if (!next) throw new Error(`unexpected extra request ${req.method} ${req.url}`);
		const got = JSON.stringify({ method: req.method, url: req.url, body: parseBody(req.body) });
		const want = JSON.stringify(next.request);
		if (got !== want) throw new Error(`request ${i} differs from the recording\n got: ${got}\nwant: ${want}`);
		i += 1;
		return { status: next.response.status, headers: {}, body: next.response.body };
	};
	return { http, remaining: () => exchanges.length - i };
}
