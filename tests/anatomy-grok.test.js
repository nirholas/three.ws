// Grok on /anatomy (src/anatomy/grok.js): the visitor's key handling, the
// streamed xAI chat completion reader (fed xAI's documented SSE shape), the
// error mapping, the machine context and SHOW line Ask Grok relies on, and the
// publish path that credits Grok on the permalink without trusting anything
// but a Grok model id.

import { describe, it, expect, vi } from 'vitest';

vi.mock('../api/_lib/anatomy/store.js', () => ({
	anatomyStoreEnabled: () => true,
	newDesignId: () => '11111111-2222-4333-8444-555555555555',
	saveDesign: vi.fn(async (design) => ({ ...design, views: 0, creatorUsername: null, createdAt: '2026-12-20T00:00:00.000Z' })),
	getDesign: async () => null,
}));

const grok = await import('../src/anatomy/grok.js');
const { parseSpecText } = await import('../src/anatomy/stream.js');
const { publishDesign, grokWriter } = await import('../api/_lib/anatomy/service.js');
const { systemPrompt, machineRequest } = await import('../api/_lib/anatomy/guide.js');
const { featuredDesign } = await import('../api/_lib/anatomy/featured/index.js');
const store = await import('../api/_lib/anatomy/store.js');

const ENGINE = featuredDesign('85160213-4c15-4b00-ba96-5990b9385249').spec;
const KEY = 'xai-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

function memoryStorage() {
	const m = new Map();
	return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

// xAI streams OpenAI-compatible chat.completion.chunk events, then a final
// chunk with usage (stream_options.include_usage) and [DONE].
function sseResponse(pieces, { model = grok.WRITER_MODEL, usage = { prompt_tokens: 3600, completion_tokens: 900, cost_in_usd_ticks: 270_000_000 }, finish = 'stop', split = 7 } = {}) {
	const events = pieces.map((content) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { content } }] })}\n\n`);
	events.push(`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`);
	events.push(`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model, choices: [], usage })}\n\n`);
	events.push('data: [DONE]\n\n');
	const bytes = new TextEncoder().encode(events.join(''));
	// Deliver in uneven slices so events straddle chunk boundaries.
	const body = new ReadableStream({
		start(ctrl) {
			for (let i = 0; i < bytes.length; i += split) ctrl.enqueue(bytes.slice(i, i + split));
			ctrl.close();
		},
	});
	return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('visitor key', () => {
	it('accepts only keys shaped like xAI keys', () => {
		expect(grok.normalizeKey(`  ${KEY}\n`)).toBe(KEY);
		expect(grok.normalizeKey('sk-ant-123')).toBe('');
		expect(grok.normalizeKey('xai-short')).toBe('');
	});

	it('keeps the key for the tab by default and on the device when remembered, under the shared name', () => {
		const storage = { localStorage: memoryStorage(), sessionStorage: memoryStorage() };
		grok.saveKey(KEY, false, storage);
		expect(storage.sessionStorage.getItem('twx_xai_byok')).toBe(KEY);
		expect(grok.loadKey(storage)).toEqual({ key: KEY, remembered: false });
		grok.saveKey(KEY, true, storage);
		expect(storage.sessionStorage.getItem('twx_xai_byok')).toBeNull();
		expect(grok.loadKey(storage)).toEqual({ key: KEY, remembered: true });
		grok.forgetKey(storage);
		expect(grok.loadKey(storage)).toEqual({ key: '', remembered: false });
	});
});

describe('streamChat', () => {
	it('sends the key only to api.x.ai and assembles the streamed answer with its cost', async () => {
		const seen = [];
		const fetchImpl = async (url, init) => {
			seen.push({ url, init });
			return sseResponse(['{"title":', '"V8"', '}']);
		};
		const texts = [];
		const out = await grok.streamChat({ key: KEY, model: grok.WRITER_MODEL, messages: [{ role: 'user', content: 'x' }], maxTokens: 100, onText: (t) => texts.push(t), fetchImpl });
		expect(seen).toHaveLength(1);
		expect(seen[0].url).toBe('https://api.x.ai/v1/chat/completions');
		expect(seen[0].init.headers.authorization).toBe(`Bearer ${KEY}`);
		const body = JSON.parse(seen[0].init.body);
		expect(body).toMatchObject({ model: grok.WRITER_MODEL, stream: true, stream_options: { include_usage: true } });
		expect(out.text).toBe('{"title":"V8"}');
		expect(texts.at(-1)).toBe(out.text);
		expect(out.finish).toBe('stop');
		expect(grok.costOf(out.usage)).toBeCloseTo(0.027, 6);
	});

	it.each([
		[401, { error: 'Incorrect API key provided' }, 'key'],
		[400, { error: 'Incorrect API key provided: xai-****' }, 'key'],
		[403, { error: 'Your team has run out of credits' }, 'credits'],
		[429, { error: 'Too many requests' }, 'rate_limited'],
		[500, { error: 'upstream' }, 'failed'],
	])('maps HTTP %s to a %s error the visitor can act on', async (status, body, code) => {
		const fetchImpl = async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		await expect(grok.streamChat({ key: KEY, model: 'grok-x', messages: [], maxTokens: 1, fetchImpl })).rejects.toMatchObject({ name: 'GrokError', code });
	});

	it('reports an unreachable xAI as such', async () => {
		const fetchImpl = async () => {
			throw new TypeError('Failed to fetch');
		};
		await expect(grok.streamChat({ key: KEY, model: 'grok-x', messages: [], maxTokens: 1, fetchImpl })).rejects.toMatchObject({ code: 'unreachable' });
	});
});

describe('writeMachine', () => {
	it('sends exactly the server writer prompt, and the repair turn when asked', async () => {
		const bodies = [];
		const fetchImpl = async (_url, init) => {
			bodies.push(JSON.parse(init.body));
			return sseResponse(['{}']);
		};
		await grok.writeMachine({ key: KEY, prompt: 'a V8 engine', fetchImpl });
		expect(bodies[0].messages).toEqual([
			{ role: 'system', content: systemPrompt() },
			{ role: 'user', content: machineRequest('a V8 engine') },
		]);
		await grok.writeMachine({ key: KEY, prompt: 'a V8 engine', fetchImpl, repair: { text: '{"title":"V8","parts":[', instruction: 'Write it again.' } });
		expect(bodies[1].messages.slice(2).map((m) => m.role)).toEqual(['assistant', 'user']);
		expect(bodies[1].messages[3].content).toMatch(/^Write it again\./);
	});

	it('streams a real featured spec in pieces that parse back to the same machine', async () => {
		const text = JSON.stringify(ENGINE);
		const pieces = text.match(/[\s\S]{1,97}/g);
		const fetchImpl = async () => sseResponse(pieces, { split: 1024 });
		const out = await grok.writeMachine({ key: KEY, prompt: 'rocket engine', fetchImpl });
		const parsed = parseSpecText(out.text);
		expect(parsed.salvaged).toBe(false);
		expect(parsed.spec.parts.length).toBe(ENGINE.parts.length);
		expect(parsed.spec.steps.length).toBe(ENGINE.steps.length);
	});
});

describe('Ask Grok', () => {
	it('gives Grok every part, effect and flow id of the machine on screen', () => {
		const ctx = grok.machineContext(ENGINE);
		for (const p of ENGINE.parts) expect(ctx).toContain(`- ${p.id} | `);
		for (const e of ENGINE.effects) expect(ctx).toContain(`- ${e.id} | `);
		for (const f of ENGINE.flows) expect(ctx).toContain(`- ${f.id} | `);
		expect(grok.askSystemPrompt(ENGINE)).toMatch(/SHOW:/);
	});

	it('splits the answer from the SHOW line and keeps only ids the machine has', () => {
		const [a, b] = ENGINE.parts;
		const out = grok.parseAnswer(`It spins.\nSHOW: ${a.id}, not-a-part, \`${b.id}\`.`, ENGINE);
		expect(out).toEqual({ prose: 'It spins.', ids: [a.id, b.id] });
		expect(grok.parseAnswer('Everything.\nSHOW: all', ENGINE)).toEqual({ prose: 'Everything.', ids: [] });
		expect(grok.parseAnswer('No line at all.', ENGINE)).toEqual({ prose: 'No line at all.', ids: null });
	});

	it('never shows a half-arrived SHOW line while streaming', () => {
		expect(grok.parseAnswer('It spins.\nSH', ENGINE).prose).toBe('It spins.');
		expect(grok.parseAnswer('It spins.\nSHOW: ab', ENGINE).prose).toBe('It spins.');
	});

	it('streams prose to the page and resolves the parts to frame', async () => {
		const target = ENGINE.parts[2];
		const fetchImpl = async () => sseResponse(['The turbine ', 'drives the pump.', `\nSHOW: ${target.id}`], { model: grok.ASK_MODEL });
		const seen = [];
		const out = await grok.askAboutMachine({ key: KEY, spec: ENGINE, question: 'What drives the pump?', onText: (p) => seen.push(p), fetchImpl });
		expect(out.prose).toBe('The turbine drives the pump.');
		expect(out.ids).toEqual([target.id]);
		expect(seen.every((p) => !/SHOW/.test(p))).toBe(true);
	});
});

describe('publishing a machine Grok wrote', () => {
	it('credits the Grok model that wrote it', async () => {
		const { design } = await publishDesign({ spec: ENGINE, prompt: 'rocket engine', writer: 'grok-4.20-0309-non-reasoning' });
		expect(design.source).toBe('grok');
		expect(design.model).toBe('xai:grok-4.20-0309-non-reasoning');
		expect(store.saveDesign).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'grok', model: 'xai:grok-4.20-0309-non-reasoning' }));
	});

	it('ignores a writer that is not a Grok model id', async () => {
		for (const writer of ['claude-opus-5', 'grok', 'grok-<script>', 'GROK-4.7; drop table', null]) {
			const { design } = await publishDesign({ spec: ENGINE, prompt: 'x', writer });
			expect(design.source).toBe('published');
			expect(design.model).toBeNull();
		}
		expect(grokWriter(' GROK-4.7 ')).toBe('grok-4.7');
	});
});
