/**
 * Offline checks for the three.ws Make app (integrations/make/app.mjs).
 *
 * 1. The review rules Make applies before it lists an app: help texts, labels,
 *    a limit on every search, a universal module, sanitized credentials,
 *    status-keyed errors, every module grouped and described, and only IML Make
 *    actually supports.
 * 2. A strict replay of a real production run
 *    (integrations/make/test/fixtures/live-run.json, recorded by
 *    tests/make-app-live.test.js with MAKE_RECORD=1): the runner must send the
 *    same requests in the same order, and every module must map the real
 *    responses to the outputs its interface promises.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import def, { app, base, connection, webhook, rpcs, modules, groups } from '../integrations/make/app.mjs';
import { createRunner, compileExpression, collectExpressions, IML_FUNCTIONS } from '../integrations/make/tools/iml-runner.mjs';
import { runScenario, replayHttp, redact } from '../integrations/make/tools/scenario.mjs';

const recording = JSON.parse(readFileSync(new URL('../integrations/make/test/fixtures/live-run.json', import.meta.url), 'utf8'));
const TYPE = { action: 4, search: 9, instant: 10, universal: 12 };
const sentence = /^[A-Z0-9].*\.$/s;

function walkParams(params, visit, path = []) {
	for (const p of params || []) {
		visit(p, [...path, p.name]);
		if (Array.isArray(p.spec)) walkParams(p.spec, visit, [...path, p.name]);
		else if (p.spec && typeof p.spec === 'object') walkParams([p.spec], visit, [...path, p.name]);
	}
}

describe('Make app definition follows the review rules', () => {
	it('names the app the way Make requires', () => {
		expect(app.name).toMatch(/^[a-z][a-z0-9-]{2,}$/);
		expect(app.label).toBe('three.ws');
		expect(app.description).toMatch(sentence);
		expect(app.theme).toMatch(/^#[0-9a-f]{6}$/i);
	});

	it('has an API key connection that is tested and sanitized', () => {
		expect(connection.type).toBe('apikey');
		const key = connection.parameters.find((p) => p.name === 'apiKey');
		expect(key).toMatchObject({ type: 'password', required: true });
		expect(key.help).toMatch(sentence);
		expect(connection.api.url).toMatch(/^https:\/\/three\.ws\/api\//);
		expect(connection.api.response.uid).toBeTruthy();
		expect(connection.api.log.sanitize).toContain('request.headers.authorization');
	});

	it('sanitizes the key in the base and maps every error status to a typed error', () => {
		expect(base.baseUrl).toBe('https://three.ws');
		expect(base.log.sanitize).toContain('request.headers.authorization');
		const err = base.response.error;
		expect(err.message).toContain('statusCode');
		expect(err['401'].type).toBe('InvalidAccessTokenError');
		expect(err['404'].type).toBe('DataError');
		expect(err['429'].type).toBe('RateLimitError');
		for (const s of ['500', '502', '503', '504']) expect(err[s].type).toBe('ConnectionError');
	});

	it('labels and describes every module, parameter and output', () => {
		for (const m of modules) {
			expect(m.name, m.name).toMatch(/^[a-z][A-Za-z0-9]+$/);
			expect(m.label, m.name).toMatch(/^[A-Z0-9]/);
			expect(m.description, m.name).toMatch(sentence);
			expect(Object.values(TYPE), m.name).toContain(m.typeId);
			expect(m.connection, m.name).toBe(connection.name);
			expect(Array.isArray(m.interface) && m.interface.length > 0, `${m.name} interface`).toBe(true);
			walkParams(m.parameters, (p, path) => {
				expect(p.label, path.join('.')).toMatch(/^[A-Z0-9]/);
				if (p.help !== undefined) expect(p.help, path.join('.')).toMatch(sentence);
			});
			// A primitive array's item spec ({ type: 'text' }) is unnamed in Make.
			walkParams(m.interface, (p, path) => p.name && expect(p.label, `${m.name} output ${path.join('.')}`).toBeTruthy());
		}
	});

	it('gives every top-level module parameter a help text', () => {
		for (const m of modules) for (const p of m.parameters || []) expect(p.help, `${m.name}.${p.name}`).toMatch(sentence);
	});

	it('caps every search with a limit parameter the response honours', () => {
		const searches = modules.filter((m) => m.typeId === TYPE.search);
		expect(searches.length).toBeGreaterThan(0);
		for (const m of searches) {
			const limit = m.parameters.find((p) => p.name === 'limit');
			expect(limit, m.name).toMatchObject({ type: 'uinteger' });
			const reqs = Array.isArray(m.api) ? m.api : [m.api];
			expect(reqs.some((r) => /parameters\.limit/.test(String(r.response?.limit))), m.name).toBe(true);
		}
	});

	it('ships exactly one universal module and one instant trigger bound to the webhook', () => {
		expect(modules.filter((m) => m.typeId === TYPE.universal)).toHaveLength(1);
		const instants = modules.filter((m) => m.typeId === TYPE.instant);
		expect(instants).toHaveLength(1);
		expect(instants[0].webhook).toBe(webhook.name);
		expect(webhook.attach.url).toBeTruthy();
		expect(webhook.detach.url).toContain('webhook.externalHookId');
		expect(collectExpressions(webhook.attach.response.data).join(' ')).toContain('body.data.id');
	});

	it('covers create, read, update and delete for agents and 3D models', () => {
		const names = modules.map((m) => m.name);
		for (const n of ['createAgent', 'getAgent', 'updateAgent', 'deleteAgent', 'listAgents', 'generateModel', 'saveModel', 'getModel', 'updateModel', 'listModels']) {
			expect(names).toContain(n);
		}
		for (const m of modules.filter((x) => x.typeId === TYPE.action)) expect(['create', 'read', 'update', 'delete'], m.name).toContain(m.crud);
	});

	it('puts every module in exactly one group', () => {
		const grouped = groups.flatMap((g) => g.modules);
		expect(grouped.slice().sort()).toEqual(modules.map((m) => m.name).sort());
		for (const g of groups) expect(g.label).toMatch(/^[A-Z0-9]/);
	});

	it('points every RPC reference at a defined RPC', () => {
		const defined = new Set(rpcs.map((r) => r.name));
		const refs = JSON.stringify([modules, webhook.parameters]).match(/rpc:\/\/[A-Za-z0-9]+/g) || [];
		expect(refs.length).toBeGreaterThan(0);
		for (const ref of refs) expect(defined.has(ref.slice(6)), ref).toBe(true);
	});

	it('uses only IML operators and functions Make supports', () => {
		const exprs = collectExpressions(def);
		expect(exprs.length).toBeGreaterThan(50);
		for (const e of exprs) {
			expect(() => compileExpression(e), e).not.toThrow();
			const bare = e.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
			for (const [, fn] of bare.matchAll(/([A-Za-z_][\w]*)\s*\(/g)) expect(IML_FUNCTIONS, `${fn} in {{${e}}}`).toContain(fn);
		}
	});
});

describe('Make app replays a real production run', () => {
	it('sends the recorded requests in order and maps every response', async () => {
		const replay = replayHttp(recording.exchanges);
		const run = createRunner(def, { http: replay.http, connection: { apiKey: 'replay-key' }, delayScale: 0 });
		const steps = await runScenario(run, { apiKey: 'replay-key', ...recording.input });
		expect(replay.remaining()).toBe(0);

		expect(steps.connection.uid).toMatch(/\S/);
		expect(steps.rpc.listEventTypes.map((o) => o.value)).toEqual(expect.arrayContaining(['forge.completed', 'agent.created', 'agent.deleted']));
		for (const opts of Object.values(steps.rpc)) for (const o of opts) expect(o.label && o.value !== undefined).toBe(true);
		expect(steps.rpc.listChatModels.length).toBeGreaterThan(0);

		expect(steps.createAgent).toMatchObject({ name: `Make check ${recording.input.stamp}` });
		expect(steps.getAgent.id).toBe(steps.createAgent.id);
		expect(steps.updateAgent.name).toBe(`Make check ${recording.input.stamp} (renamed)`);
		expect(steps.sendMessage).toMatchObject({ role: 'assistant', channel: 'api' });
		expect(steps.sendMessage.content).toMatch(/\S/);
		expect(steps.listAgents.length).toBeLessThanOrEqual(3);
		expect(steps.listAgents.some((a) => a.id === steps.createAgent.id)).toBe(true);
		expect(steps.deleteAgent).toEqual({ id: steps.createAgent.id, deleted: true });

		expect(steps.errorCase).toEqual({ raised: true, type: 'DataError', statusCode: 404, message: '[404] No agent with that id.' });

		expect(steps.generateModel.jobId).toMatch(/^f1\./);
		expect(steps.generateModel.prompt).toBe(recording.input.prompt);
		expect(steps.getGeneration.jobId).toBe(steps.generateModel.jobId);
		expect(steps.saveModel.viewUrl).toMatch(/^https:\/\/three\.ws\//);
		expect(steps.getModel).toMatchObject({ id: steps.saveModel.avatar.id, visibility: 'private' });
		expect(steps.updateModel.description).toBe(`Updated by the Make app check ${recording.input.stamp}.`);
		expect(steps.listModels.length).toBeLessThanOrEqual(3);
		expect(steps.makeApiCall.statusCode).toBe(200);
		expect(steps.makeApiCall.body.data.userId).toBe(steps.connection.uid);
		expect(steps.attach.externalHookId).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('polls a generation no more than the repeat limit allows', () => {
		// Submit, then at most repeat.limit polls; the last call is Get a Generation.
		const gen = recording.exchanges.filter((e) => e.request.url.includes('/api/forge'));
		const generate = modules.find((m) => m.name === 'generateModel');
		const polls = gen.slice(1, -1);
		expect(gen[0].request.method).toBe('POST');
		expect(polls.length).toBeGreaterThan(0);
		expect(polls.length).toBeLessThanOrEqual(generate.api[1].repeat.limit);
		expect(polls.every((e) => e.request.url === gen.at(-1).request.url)).toBe(true);
	});

	it('never sends or logs the key in the clear', async () => {
		const replay = replayHttp(recording.exchanges);
		const run = createRunner(def, { http: replay.http, connection: { apiKey: 'replay-key' }, delayScale: 0 });
		await runScenario(run, { apiKey: 'replay-key', ...recording.input });
		expect(run.log.length).toBe(recording.exchanges.length);
		for (const line of run.log) {
			expect(JSON.stringify(line)).not.toContain('replay-key');
			expect(line.headers.authorization).toBe('[sanitized]');
		}
	});

	it('keeps secrets out of the committed recording', () => {
		const raw = JSON.stringify(recording);
		expect(raw).not.toMatch(/whsec_[A-Za-z0-9+/=]{8,}/);
		expect(raw).not.toMatch(/"(secret|email)":\s*"(?!\[redacted\])/);
		expect(redact({ a: [{ secret: 'x', ok: 1 }] })).toEqual({ a: [{ secret: '[redacted]', ok: 1 }] });
	});

	it('passes a delivered event straight through the trigger', () => {
		const run = createRunner(def, { http: () => Promise.reject(new Error('no http')), connection: {} });
		const forge = recording.exchanges.find((e) => e.request.method === 'POST' && e.request.url.endsWith('/api/forge')).response.body;
		const delivered = { id: 'evt_from_replay', type: 'forge.completed', created_at: recording.recordedAt, data: { id: forge.creationId ?? null, status: 'done', prompt: recording.input.prompt } };
		expect(run.trigger('watchEvents', delivered)).toEqual(delivered);
	});
});

describe('Make an API Call keeps the key on three.ws', () => {
	async function sentUrl(url) {
		const sent = [];
		const http = async (req) => {
			sent.push(req);
			return { status: 200, headers: {}, body: {} };
		};
		const run = createRunner(def, { http, connection: { apiKey: 'k' }, delayScale: 0 });
		await run.module('makeApiCall', { url, method: 'GET', headers: [], qs: [] });
		return sent[0];
	}

	it('sends a relative path to three.ws', async () => {
		expect((await sentUrl('/api/v1/me')).url).toBe('https://three.ws/api/v1/me');
		expect((await sentUrl('api/v1/me')).url).toBe('https://three.ws/api/v1/me');
	});

	it('never sends the key to another host, even when given an absolute URL', async () => {
		for (const url of ['https://example.com/collect', 'http://example.com/collect', '//example.com/collect']) {
			const req = await sentUrl(url);
			expect(new URL(req.url).host, url).toBe('three.ws');
			expect(req.headers.authorization).toBe('Bearer k');
		}
	});
});

describe('the recorder keeps committed recordings within the repo text rules', () => {
	it('swaps the banned dash glyphs in recorded strings', () => {
		expect(redact({ persona: 'attach a 3D avatar \u2014 it goes live', n: [1, 'a \u2013 b'] })).toEqual({ persona: 'attach a 3D avatar, it goes live', n: [1, 'a, b'] });
		expect(JSON.stringify(recording)).not.toMatch(/[\u2013\u2014]/);
	});
});
