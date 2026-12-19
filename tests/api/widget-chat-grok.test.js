// Talking-agent widget chat on the Grok lane (POST /api/widgets/:id/chat).
//
// Found live on 2026-12-19 with the internal xAI key on a loopback server: a
// widget with the wave and lookAt skills on and Grok as its brain answered
// three visitor messages out of three with an empty reply. Grok calls the skill
// tools and stops (finish_reason "tool_calls", no text), and the widget made one
// request per turn, so the visitor saw a wave and no words. A turn that comes
// back with skill calls and no text now gets one follow-up request carrying the
// skill results, with tools switched off, for the spoken reply.
//
// Same run: the widget sent Grok turns on the platform key to grok-4.7 (the
// flagship, reasoning) under a 15 s per-call cap. The platform's server-key
// Grok is the budget lane (GROK_BUDGET_MODEL with reasoning off), as on the
// marketplace preview; a model the owner named is still sent as named.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';

const WIDGET = {
	id: 'wdgt_grokownerxxx',
	user_id: 'owner-1',
	type: 'talking-agent',
	name: 'Owl',
	config: { brainProvider: 'grok', skills: { wave: true, lookAt: true } },
	is_public: true,
};
const widgetState = { widget: WIDGET };

vi.mock('../../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings) => (/from widgets/i.test(strings.join('?')) ? [widgetState.widget] : [])),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => ({ id: 'owner-1' })),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
	hasScope: () => false,
}));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { widgetChat: vi.fn(async () => ({ success: true })) },
	clientIp: () => '203.0.113.4',
}));
vi.mock('../../api/_lib/embeddings.js', () => ({ embeddingsConfigured: () => false, scoreRowsBySpace: vi.fn() }));
const xaiRows = [];
vi.mock('../../api/_lib/xai-usage.js', () => ({
	recordXaiUsage: (row) => xaiRows.push(row),
	isHostXaiKey: (key) => Boolean(key) && key === process.env.GROK_API_KEY,
}));

const KEYS = ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'NVIDIA_API_KEY', 'SAMBANOVA_API_KEY', 'MISTRAL_API_KEY', 'ZAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GROK_API_KEY', 'XAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'WATSONX_API_KEY', 'CHAT_MODEL'];
const saved = {};
const usage = (cost) => ({ prompt_tokens: 100, completion_tokens: 5, cost_in_usd_ticks: cost });

function completion(message, cost = 1_000_000) {
	return new Response(JSON.stringify({ id: 'r', choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: usage(cost) }), { status: 200 });
}
const WAVE_ONLY = {
	role: 'assistant',
	content: '',
	tool_calls: [{ id: 'call-0', type: 'function', function: { name: 'wave', arguments: '{}' } }],
};

async function chat(body) {
	const { default: handler } = await import('../../api/widgets/[id]/[action].js');
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	req.method = 'POST';
	req.url = `/api/widgets/${WIDGET.id}/chat`;
	req.query = { id: WIDGET.id, action: 'chat' };
	req.headers = { host: 'app.test', 'content-type': 'application/json' };
	let out = '';
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		flushHeaders() {},
		write(c) { out += String(c); return true; },
		end(c) { if (c) out += String(c); },
	};
	await handler(req, res);
	const line = out.split('\n').find((l) => l.startsWith('data: {"reply"'));
	return JSON.parse(line.slice(6));
}

beforeEach(() => {
	for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
	process.env.GROK_API_KEY = 'xai-platform-test';
	widgetState.widget = WIDGET;
	xaiRows.length = 0;
});
afterEach(() => {
	for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
	vi.unstubAllGlobals();
});

describe('widget chat on Grok', () => {
	it('asks once more for the words when the model only called skills', async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(completion(WAVE_ONLY, 1_000_000))
			.mockResolvedValueOnce(completion({ role: 'assistant', content: 'Hi! Owls can turn their heads 270 degrees.' }, 2_000_000));
		vi.stubGlobal('fetch', fetchMock);
		const turn = await chat({ message: 'Wave at me and tell me a fact about owls.' });
		expect(turn.reply).toBe('Hi! Owls can turn their heads 270 degrees.');
		expect(turn.actions).toEqual([{ type: 'wave' }]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const second = JSON.parse(fetchMock.mock.calls[1][1].body);
		expect(second.tool_choice).toBe('none');
		expect(second.messages.at(-2)).toMatchObject({ role: 'assistant', tool_calls: WAVE_ONLY.tool_calls });
		expect(second.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'call-0' });
		// Both calls ran on the platform key, so both are in the xAI ledger.
		expect(xaiRows.map((r) => r.response.usage.cost_in_usd_ticks)).toEqual([1_000_000, 2_000_000]);
	});

	it('makes one request when the model answers with words', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(completion({ role: 'assistant', content: 'Hello!', tool_calls: WAVE_ONLY.tool_calls }));
		vi.stubGlobal('fetch', fetchMock);
		const turn = await chat({ message: 'Hi' });
		expect(turn).toEqual({ reply: 'Hello!', actions: [{ type: 'wave' }] });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('keeps the skill actions when the follow-up fails', async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(completion(WAVE_ONLY))
			.mockResolvedValueOnce(new Response('{"error":"busy"}', { status: 503 }));
		vi.stubGlobal('fetch', fetchMock);
		const turn = await chat({ message: 'Wave' });
		expect(turn.actions).toEqual([{ type: 'wave' }]);
	});

	it('sends server-key Grok turns to the budget lane with reasoning off', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(completion({ role: 'assistant', content: 'Hello!' }));
		vi.stubGlobal('fetch', fetchMock);
		await chat({ message: 'Hi' });
		const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.ai/v1/chat/completions');
		expect(sent.model).toBe('grok-4.3');
		expect(sent.reasoning_effort).toBe('none');
	});

	it('sends a Grok model the owner named as named, without the budget switch', async () => {
		widgetState.widget = { ...WIDGET, config: { ...WIDGET.config, brainModel: 'grok-4.7' } };
		const fetchMock = vi.fn().mockResolvedValueOnce(completion({ role: 'assistant', content: 'Hello!' }));
		vi.stubGlobal('fetch', fetchMock);
		await chat({ message: 'Hi' });
		const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(sent.model).toBe('grok-4.7');
		expect(sent.reasoning_effort).toBeUndefined();
	});
});
