// The marketplace "try this agent" preview has xAI Grok (budget tier) as its
// paid backstop. Found live on 2026-12-19 on a loopback server with the internal
// key: a preview answered on Grok asked xAI for no usage and wrote no xai_usage
// row, so the platform key's spend on previews was invisible to the ledger and
// to `npm run grok:usage`. The Grok route must ask for the usage chunk and
// record it; other lanes are left as they were.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';

const xaiRows = [];
vi.mock('../../api/_lib/xai-usage.js', () => ({
	recordXaiUsage: (row) => xaiRows.push(row),
	isHostXaiKey: (key) => Boolean(key) && key === process.env.GROK_API_KEY,
}));
vi.mock('../../api/_lib/db.js', async (orig) => ({
	...(await orig()),
	sql: async () => [{ id: 'a1', name: 'Scout', greeting: null, system_prompt: 'You are Scout.', persona_prompt: null, is_published: true, deleted_at: null }],
}));
vi.mock('../../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	clientIp: () => '203.0.113.9',
	limits: { previewIp: async () => ({ success: true }), previewAgent: async () => ({ success: true }) },
}));
vi.mock('../../api/_lib/provider-health.js', () => ({ markProviderCooldown: async () => {}, AUTH_COOLDOWN_SECONDS: 600 }));

const PROVIDER_KEYS = ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'NVIDIA_API_KEY', 'SAMBANOVA_API_KEY', 'MISTRAL_API_KEY', 'ZAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GROK_API_KEY', 'XAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'PREVIEW_MODEL'];
const saved = {};
const XAI_USAGE = { prompt_tokens: 90, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 0 }, cost_in_usd_ticks: 1_625_000 };

function sse(events) {
	const enc = new TextEncoder();
	return new ReadableStream({
		start(c) {
			for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
			c.enqueue(enc.encode('data: [DONE]\n\n'));
			c.close();
		},
	});
}

async function preview() {
	const { default: handler } = await import('../../api/marketplace/[action].js');
	const req = Readable.from([Buffer.from(JSON.stringify({ message: 'Introduce yourself.' }))]);
	req.method = 'POST';
	req.url = '/api/marketplace/agents/00000000-0000-4000-8000-000000000001/preview';
	req.headers = { host: 'app.test', 'content-type': 'application/json' };
	let body = '';
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h); return this; },
		write(c) { body += String(c); return true; },
		end(c) { if (c) body += String(c); this.ended = true; },
	};
	await handler(req, res);
	return { res, body };
}

beforeEach(() => {
	for (const k of PROVIDER_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
	xaiRows.length = 0;
});
afterEach(() => {
	for (const k of PROVIDER_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
	vi.unstubAllGlobals();
});

describe('marketplace preview on the Grok backstop', () => {
	it('asks xAI for the usage chunk and records the call in the xAI ledger', async () => {
		process.env.GROK_API_KEY = 'xai-platform-test';
		const fetchMock = vi.fn(async () => new Response(sse([
			{ choices: [{ delta: { content: 'I am Scout.' } }] },
			{ choices: [], usage: XAI_USAGE },
		]), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const { res, body } = await preview();
		expect(res.statusCode).toBe(200);
		expect(body).toContain('"reply":"I am Scout."');
		const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(sent.model).toBe('grok-4.3');
		expect(sent.reasoning_effort).toBe('none');
		expect(sent.stream_options).toEqual({ include_usage: true });
		expect(xaiRows).toHaveLength(1);
		expect(xaiRows[0]).toMatchObject({ lane: 'chat', model: 'grok-4.3', usage: XAI_USAGE, meta: { surface: 'marketplace-preview' } });
	});

	it('leaves a free lane without the usage option and out of the xAI ledger', async () => {
		process.env.GROQ_API_KEY = 'gsk-test';
		const fetchMock = vi.fn(async () => new Response(sse([{ choices: [{ delta: { content: 'hi' } }] }]), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		await preview();
		const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(sent.stream_options).toBeUndefined();
		expect(xaiRows).toHaveLength(0);
	});
});
