// A paid reply is answered by the embed brain itself (api/llm/anthropic.js),
// run in-process by api/_lib/embed-reply-brain.js. Real: the brain handler, its
// embed-policy gate, model routing, fallback chain and OpenAI-to-Anthropic
// translation. Stubbed at the boundaries only: the upstream model HTTP call,
// Redis counters, rate limits, the policy row, and the billing module.

import { describe, it, expect, beforeEach, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET ||= 'test-secret-embed-reply';
process.env.UPSTASH_REDIS_REST_URL ||= 'https://redis.test';
process.env.UPSTASH_REDIS_REST_TOKEN ||= 'redis-token';
process.env.OPENROUTER_API_KEY = 'sk-or-test';

const POLICY = {
	version: 1,
	origins: { mode: 'allowlist', hosts: ['shop.example.com'] },
	surfaces: { script: true, iframe: true, widget: true, mcp: false },
	brain: { mode: 'we-pay', proxy_url: null, monthly_quota: 1000, rate_limit_per_min: 10, model: 'google/gemma-4-31b-it:free' },
	storage: { primary: 'r2', pinned_ipfs: false, onchain_attested: false },
};

vi.mock('../../api/_lib/embed-policy.js', async (importOriginal) => ({
	...(await importOriginal()),
	readEmbedPolicy: vi.fn(async () => POLICY),
	readEmbedPolicyByAvatarId: vi.fn(async () => null),
}));
vi.mock('../../api/_lib/avatars.js', () => ({ getAvatar: vi.fn(async () => null) }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		embedLlmIp: vi.fn(async () => ({ success: true })),
		embedLlmAgent: vi.fn(async () => ({ success: true })),
		chatHostKeyGlobal: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '203.0.113.9',
}));
const authState = { calls: 0 };
vi.mock('../../api/_lib/auth.js', () => ({
	getRequestUser: vi.fn(async () => {
		authState.calls += 1;
		return null;
	}),
}));
vi.mock('../../api/_lib/db.js', async (importOriginal) => ({ ...(await importOriginal()), sql: async () => [] }));
vi.mock('../../api/_lib/ai-billing.js', () => ({
	NO_CHARGE: { settle: async () => {}, close: async () => {} },
	openAgentCharge: async () => null,
}));
vi.mock('../../api/_lib/xai-usage.js', () => ({ recordXaiUsage: () => {}, isHostXaiKey: () => false }));
vi.mock('../../api/_lib/usage.js', () => ({
	recordEvent: () => {},
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));
class FakeRedis {
	async incr() { return 1; }
	async incrby() { return 1; }
	async get() { return null; }
	async expire() { return 1; }
}
vi.mock('@upstash/redis', () => ({ Redis: FakeRedis }));
vi.mock('../../api/_lib/gcp-auth.js', () => ({
	getGcpAccessToken: vi.fn(async () => 'gcp-test-token'),
	gcpAuthConfigured: () => false,
	parseServiceAccount: vi.fn(),
}));

const upstream = { calls: [] };
globalThis.fetch = vi.fn(async (url, init) => {
	upstream.calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
	return new Response(
		JSON.stringify({
			id: 'gen-1',
			model: 'google/gemma-4-31b-it:free',
			choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'We ship worldwide in 3 to 5 days.' } }],
			usage: { prompt_tokens: 12, completion_tokens: 9 },
		}),
		{ status: 200, headers: { 'content-type': 'application/json' } },
	);
});

const { answerFromEmbedBrain, replyBrainBody } = await import('../../api/_lib/embed-reply-brain.js');
const AGENT = '7d1f9a52-3c4b-4e1f-9a0d-2b6c8e4f1a37';

function visitorReq(headers) {
	return { headers, socket: { remoteAddress: '127.0.0.1' }, connection: { remoteAddress: '127.0.0.1' } };
}

beforeEach(() => {
	upstream.calls = [];
	authState.calls = 0;
});

describe('answerFromEmbedBrain', () => {
	it('returns the brain answer for a visitor on an allowed site, whole and capped', async () => {
		const body = replyBrainBody({ messages: [{ role: 'user', content: 'How fast do you ship?' }], max_tokens: 9000 });
		const msg = await answerFromEmbedBrain({
			agentId: AGENT,
			req: visitorReq({ origin: 'https://shop.example.com', cookie: 'session=visitor' }),
			body,
		});
		expect(msg.role).toBe('assistant');
		expect(msg.content.find((b) => b.type === 'text').text).toBe('We ship worldwide in 3 to 5 days.');
		const call = upstream.calls.find((c) => c.url.includes('openrouter.ai'));
		expect(call.body.stream).toBe(false);
		expect(call.body.max_tokens).toBe(1024);
		// The visitor's session never rides a paid reply.
		expect(authState.calls).toBe(0);
	});

	it('throws the brain status when the site is outside the embed policy, so nothing is charged', async () => {
		const body = replyBrainBody({ messages: [{ role: 'user', content: 'hi' }] });
		await expect(
			answerFromEmbedBrain({ agentId: AGENT, req: visitorReq({ origin: 'https://elsewhere.example.org' }), body }),
		).rejects.toMatchObject({ status: 403, code: 'embed_denied_origin' });
		expect(upstream.calls).toHaveLength(0);
	});

	it('answers a program that paid without an Origin as the platform itself', async () => {
		const body = replyBrainBody({ messages: [{ role: 'user', content: 'hi' }] });
		const msg = await answerFromEmbedBrain({ agentId: AGENT, req: visitorReq({}), body });
		expect(msg.content[0].type).toBe('text');
		expect(authState.calls).toBe(0);
	});

	it('refuses a body without messages before the brain runs', () => {
		expect(() => replyBrainBody({})).toThrow(/messages/);
		expect(() => replyBrainBody({ messages: [] })).toThrow(/messages/);
	});
});
