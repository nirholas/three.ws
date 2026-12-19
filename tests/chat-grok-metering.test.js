// api/chat.js metering of Grok turns. Found live on 2026-12-19: xAI sends no
// usage on a stream unless the request asks for it (stream_options), so every
// streamed Grok turn landed in xai_usage as 0 tokens and was debited $0 from
// credits. A turn that failed over onto a host-key rung was also metered as
// BYOK (cost 0, no ledger row), because fallback rungs did not carry the
// usingHostKey flag the primary does.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		chatIp: vi.fn(async () => ({ success: true, reset: Date.now() + 60_000 })),
		chatUser: vi.fn(async () => ({ success: true, reset: Date.now() + 60_000 })),
		chatHostKeyGlobal: vi.fn(async () => ({ success: true, reset: Date.now() + 60_000 })),
		tradePerUser: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '127.0.0.1',
}));
vi.mock('../api/_lib/provider-health.js', () => ({
	providersInCooldown: vi.fn(async () => new Map()),
	markProviderCooldown: vi.fn(async () => {}),
	AUTH_COOLDOWN_SECONDS: 900,
	isBillingQuotaError: () => false,
}));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => null),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: () => null,
}));
vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));

const { pickProvider, buildFallbackChain } = await import('../api/chat.js');
const { GROK_BUDGET_MODEL } = await import('../api/_lib/chat-models.js');

const TOUCHED = ['GROK_API_KEY', 'XAI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'NVIDIA_API_KEY', 'VERTEX_CLAUDE_PRIMARY', 'VERTEX_CLAUDE_ENABLED', 'GOOGLE_CLOUD_PROJECT', 'CHAT_MODEL'];
let saved;
beforeEach(() => {
	saved = Object.fromEntries(TOUCHED.map((k) => [k, process.env[k]]));
	for (const k of TOUCHED) delete process.env[k];
	process.env.GROK_API_KEY = 'xai-platform-key';
	process.env.GROQ_API_KEY = 'groq-test-key';
});
afterEach(() => {
	for (const k of TOUCHED) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe('streamed Grok turns carry usage', () => {
	it('asks xAI to include usage in the stream', () => {
		const route = pickProvider('grok', GROK_BUDGET_MODEL, {}, new Map());
		const payload = route.buildPayload({ systemPrompt: 's', history: [{ role: 'user', content: 'hi' }], maxTokens: 64 });
		expect(payload.stream).toBe(true);
		expect(payload.stream_options).toEqual({ include_usage: true });
	});
});

describe('fallback rungs say who pays', () => {
	it('marks a platform-key Grok fallback as a host-key route', () => {
		const primary = pickProvider('groq', null, {}, new Map());
		const grok = buildFallbackChain(primary, {}, new Map(), null).find((r) => r.name === 'grok');
		expect(grok.usingHostKey).toBe(true);
	});

	it("marks a Grok fallback on the caller's own key as not the host's", () => {
		const primary = pickProvider('groq', null, { grok: 'xai-own' }, new Map());
		const grok = buildFallbackChain(primary, { grok: 'xai-own' }, new Map(), null).find((r) => r.name === 'grok');
		expect(grok.usingHostKey).toBe(false);
	});
});
