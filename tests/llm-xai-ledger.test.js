// A Grok call through llmComplete on the platform xAI key is booked in the
// xai_usage ledger (api/_lib/xai-usage.js) under the account that asked; a
// call on an owner's own key (BYOK) is theirs and is not.
//
// Found live on 2026-12-19 (scripts/grok-internal-live-check.mjs): the check
// read `provider.key`, which no provider object carried, so no platform-key
// call through the shared chain (agent chat rungs, anatomy narration, every
// llmComplete caller) ever reached the ledger.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const ledger = [];
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));
vi.mock('../api/_lib/xai-usage.js', () => ({
	isHostXaiKey: (key) => Boolean(key) && key === process.env.GROK_API_KEY,
	recordXaiUsage: (row) => ledger.push(row),
}));

const { llmComplete, providerChain } = await import('../api/_lib/llm.js');

const PLATFORM = 'xai-platform-key';

function grokOnly(grokKey) {
	return providerChain({ grokKey }).filter((p) => p.name === 'grok');
}

describe('llmComplete: platform-key Grok spend lands in the xAI ledger', () => {
	let saved;
	beforeEach(() => {
		saved = { GROK_API_KEY: process.env.GROK_API_KEY, XAI_API_KEY: process.env.XAI_API_KEY };
		delete process.env.XAI_API_KEY;
		process.env.GROK_API_KEY = PLATFORM;
		ledger.length = 0;
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
			choices: [{ message: { content: 'Methane cools the chamber wall.' } }],
			usage: { prompt_tokens: 300, completion_tokens: 12, cost_in_usd_ticks: 6_000_000 },
		}), { status: 200, headers: { 'content-type': 'application/json' } })));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it('books a platform-key call to the account in track', async () => {
		const out = await llmComplete({ system: 's', user: 'u', chain: grokOnly(PLATFORM), track: { userId: 'acct-9', tool: 'anatomy_narrate' } });
		expect(out.provider).toBe('grok');
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({ lane: 'chat', accountId: 'acct-9', meta: { tool: 'anatomy_narrate' } });
		expect(ledger[0].response.usage.cost_in_usd_ticks).toBe(6_000_000);
	});

	it("books nothing when an owner's own key paid", async () => {
		const out = await llmComplete({ system: 's', user: 'u', chain: grokOnly('xai-owners-key'), track: { userId: 'acct-9', tool: 'chat' } });
		expect(out.provider).toBe('grok');
		expect(ledger).toHaveLength(0);
	});
});
