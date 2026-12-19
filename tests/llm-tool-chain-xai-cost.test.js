// xAI bills reasoning tokens at the output rate but leaves them out of
// completion_tokens, and bills cached prompt tokens at a fraction of the input
// rate, so pricing a Grok round from prompt_tokens and completion_tokens alone
// is wrong in both directions. Measured live on 2026-12-19 (grok-4.3, profile
// copilot and a v1 run): a round with 1,798 input, 7 output and 129 reasoning
// tokens cost $0.002453 at xAI but was priced $0.002265; a mostly cached round
// cost $0.000841 but was priced $0.002510, so a two-round run was charged 1.9x
// what it cost. xAI states the exact charge in usage.cost_in_usd_ticks
// (10^10 ticks per USD); the round must carry it as the reported cost.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamRound } from '../api/_lib/llm-tool-chain.js';
import { costMicroUsd } from '../api/_lib/llm-pricing.js';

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

const XAI_USAGE = {
	prompt_tokens: 1798,
	completion_tokens: 7,
	total_tokens: 1934,
	prompt_tokens_details: { cached_tokens: 128 },
	completion_tokens_details: { reasoning_tokens: 129 },
	cost_in_usd_ticks: 24_531_000,
};

afterEach(() => vi.unstubAllGlobals());

describe('streamRound usage on an xAI round', () => {
	it("carries xAI's own charge as the reported cost", async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([
			{ choices: [{ delta: { content: 'hi' } }] },
			{ choices: [], usage: XAI_USAGE },
		]), { status: 200 })));
		const rung = { name: 'grok', url: 'https://api.x.ai/v1/chat/completions', key: 'xai-owner', model: 'grok-4.3', catalogModel: 'grok-4.3' };
		const out = await streamRound(rung, { messages: [{ role: 'user', content: 'hi' }], tools: [] });
		expect(out.usage).toEqual({ input: 1798, output: 7, reportedCostUsd: 0.0024531 });
		expect(costMicroUsd({ provider: 'grok', model: 'grok-4.3', ...out.usage })).toBe(2453);
	});

	it('keeps an OpenRouter-style usage.cost as the reported cost', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([
			{ choices: [{ delta: { content: 'hi' } }] },
			{ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.0001 } },
		]), { status: 200 })));
		const rung = { name: 'openrouter', url: 'https://openrouter.ai/api/v1/chat/completions', key: 'k', model: 'x' };
		const out = await streamRound(rung, { messages: [{ role: 'user', content: 'hi' }], tools: [] });
		expect(out.usage.reportedCostUsd).toBe(0.0001);
	});

	it('reports no cost when the lane states none', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([
			{ choices: [{ delta: { content: 'hi' } }] },
			{ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } },
		]), { status: 200 })));
		const rung = { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key: 'k', model: 'x' };
		const out = await streamRound(rung, { messages: [{ role: 'user', content: 'hi' }], tools: [] });
		expect(out.usage.reportedCostUsd).toBeNull();
	});
});
