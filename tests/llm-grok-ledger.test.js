// The shared LLM chain (api/_lib/llm.js) meters platform-key Grok calls into
// the xai_usage ledger. Found live on 2026-12-19: rungs never carried the key
// recordLlmSpend compared with the platform key, so no platform Grok call made
// through llmComplete (tour narration, per-task Grok routes) reached the ledger.
// A caller's own key (BYOK) is theirs and must stay out of it.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ledger = vi.hoisted(() => []);
vi.mock('../api/_lib/xai-usage.js', async (orig) => ({
	...(await orig()),
	recordXaiUsage: (row) => ledger.push(row),
}));
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: () => {} }));

const { llmComplete, grokRouteRung } = await import('../api/_lib/llm.js');
const { GROK_BUDGET_MODEL } = await import('../api/_lib/chat-models.js');

const completion = {
	id: 'chatcmpl-test',
	object: 'chat.completion',
	model: GROK_BUDGET_MODEL,
	choices: [{ index: 0, message: { role: 'assistant', content: 'Both gases burn in the chamber.' }, finish_reason: 'stop' }],
	usage: { prompt_tokens: 220, completion_tokens: 12, total_tokens: 232 },
};

let saved;
beforeEach(() => {
	ledger.length = 0;
	saved = process.env.GROK_API_KEY;
	process.env.GROK_API_KEY = 'xai-platform-key';
	vi.stubGlobal('fetch', async () => new Response(JSON.stringify(completion), { status: 200, headers: { 'content-type': 'application/json' } }));
});
afterEach(() => {
	vi.unstubAllGlobals();
	if (saved === undefined) delete process.env.GROK_API_KEY;
	else process.env.GROK_API_KEY = saved;
});

describe('llmComplete Grok metering', () => {
	it('records a platform-key Grok call in the xai_usage ledger', async () => {
		const chain = [grokRouteRung({ model: GROK_BUDGET_MODEL, effort: 'none' }, 'xai-platform-key')];
		const out = await llmComplete({ system: 's', user: 'u', chain, track: { clientId: 'xai-anatomy', tool: 'anatomy_narrate', userId: 'u1' } });
		expect(out.text).toBe('Both gases burn in the chamber.');
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({ lane: 'chat', model: GROK_BUDGET_MODEL, accountId: 'u1', meta: { tool: 'anatomy_narrate' } });
	});

	it("leaves a caller's own Grok key out of the platform ledger", async () => {
		const chain = [grokRouteRung({ model: GROK_BUDGET_MODEL }, 'xai-own-key')];
		await llmComplete({ system: 's', user: 'u', chain, track: { tool: 'anatomy_narrate' } });
		expect(ledger).toHaveLength(0);
	});

	it('never puts the key itself on the rung object', () => {
		const rung = grokRouteRung({ model: GROK_BUDGET_MODEL }, 'xai-platform-key');
		expect(JSON.stringify({ ...rung, headers: undefined })).not.toContain('xai-platform-key');
	});
});
