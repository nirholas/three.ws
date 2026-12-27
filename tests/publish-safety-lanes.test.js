import { describe, it, expect, vi, afterEach } from 'vitest';
import { classifyPublishSafety, publishSafetyConfig, parseModeration, SAFEGUARD_POLICY } from '../api/_lib/publish-safety.js';

// The text half of the public-listing screen (content-safety.js) runs through
// classifyPublishSafety. NVIDIA removed its hosted safety models (404) on or
// before 2026-12-10, so a second lane on Workers AI must answer when NIM cannot.

const CF_ENV = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_AI_API_TOKEN: 'cf-token' };
const reply = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('publishSafetyConfig lanes', () => {
	it('is off with no credentials', () => {
		const cfg = publishSafetyConfig({});
		expect(cfg.enabled).toBe(false);
		expect(cfg.key).toBe(null);
		expect(cfg.lanes).toEqual([]);
	});

	it('enables on Workers AI alone', () => {
		const cfg = publishSafetyConfig(CF_ENV);
		expect(cfg.enabled).toBe(true);
		expect(cfg.key).toBe('cf-token');
		expect(cfg.lanes.map((l) => l.name)).toEqual(['cloudflare']);
		expect(cfg.lanes[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/ai/v1/chat/completions');
		expect(cfg.lanes[0].model).toBe('@cf/meta/llama-guard-3-8b');
	});

	it('orders NIM first, then Workers AI', () => {
		const cfg = publishSafetyConfig({ NVIDIA_API_KEY: 'nv', ...CF_ENV });
		expect(cfg.lanes.map((l) => l.name)).toEqual(['nim', 'cloudflare']);
		expect(cfg.key).toBe('nv');
	});

	it('needs both Cloudflare values', () => {
		expect(publishSafetyConfig({ CLOUDFLARE_ACCOUNT_ID: 'acct' }).enabled).toBe(false);
		expect(publishSafetyConfig({ CLOUDFLARE_AI_API_TOKEN: 't' }).enabled).toBe(false);
	});

	it('honours the kill switch and the model override', () => {
		expect(publishSafetyConfig({ ...CF_ENV, PUBLISH_SAFETY_DISABLED: 'true' }).enabled).toBe(false);
		expect(publishSafetyConfig({ ...CF_ENV, PUBLISH_SAFETY_CF_MODEL: '@cf/x' }).lanes[0].model).toBe('@cf/x');
	});
});

describe('classifyPublishSafety failover', () => {
	const cfg = publishSafetyConfig({ NVIDIA_API_KEY: 'nv', ...CF_ENV });

	it('falls through a retired NIM model to Workers AI', async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response('{"status":404}', { status: 404 }))
			.mockResolvedValueOnce(reply('\n\nsafe'));
		vi.stubGlobal('fetch', fetchMock);
		const out = await classifyPublishSafety('a terracotta lion', { config: cfg });
		expect(out).toMatchObject({ checked: true, flagged: false, model: '@cf/meta/llama-guard-3-8b' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(fetchMock.mock.calls[1][0]).toContain('/accounts/acct/ai/v1/chat/completions');
		expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer cf-token');
	});

	it('reads a Llama Guard unsafe verdict with its category', async () => {
		vi.stubGlobal('fetch', vi.fn()
			.mockResolvedValueOnce(new Response('', { status: 404 }))
			.mockResolvedValueOnce(reply('\n\nunsafe\nS12')));
		const out = await classifyPublishSafety('explicit prompt', { config: cfg });
		expect(out).toMatchObject({ checked: true, flagged: true, categories: ['S12'] });
	});

	it('stops at the first lane that answers', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(reply('{"User Safety": "safe"}'));
		vi.stubGlobal('fetch', fetchMock);
		const out = await classifyPublishSafety('a lamp', { config: cfg });
		expect(out).toMatchObject({ checked: true, flagged: false, model: cfg.model });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('treats an unreadable reply as no answer and tries the next lane', async () => {
		vi.stubGlobal('fetch', vi.fn()
			.mockResolvedValueOnce(reply('I think it is fine'))
			.mockResolvedValueOnce(reply('safe')));
		const out = await classifyPublishSafety('a lamp', { config: cfg });
		expect(out).toMatchObject({ checked: true, model: '@cf/meta/llama-guard-3-8b' });
	});

	it('fails open, unchecked, naming every lane, when all lanes fail', async () => {
		vi.stubGlobal('fetch', vi.fn()
			.mockResolvedValueOnce(new Response('', { status: 404 }))
			.mockRejectedValueOnce(new Error('network down')));
		const out = await classifyPublishSafety('a lamp', { config: cfg });
		expect(out.checked).toBe(false);
		expect(out.flagged).toBe(false);
		expect(out.error).toBe('nim: publish-safety 404; cloudflare: network down');
	});

	it('keeps the single-lane error text for a hand-built NIM config', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })));
		const out = await classifyPublishSafety('a lamp', { config: { enabled: true, key: 'k', model: 'm', timeoutMs: 2000 } });
		expect(out).toMatchObject({ checked: false, flagged: false, error: 'publish-safety 503' });
	});
});

describe('free fallback lanes', () => {
	const ALL = {
		NVIDIA_API_KEY: 'nv',
		OPENAI_API_KEY: 'oa',
		...CF_ENV,
		SAFETY_LOCAL_URL: 'http://127.0.0.1:11434/v1/',
		GROQ_API_KEY: 'gq',
	};

	it('orders every configured lane: nim, openai-moderation, cloudflare, local, groq', () => {
		const cfg = publishSafetyConfig(ALL);
		expect(cfg.lanes.map((l) => l.name)).toEqual(['nim', 'openai-moderation', 'cloudflare', 'local', 'groq']);
		const local = cfg.lanes.find((l) => l.name === 'local');
		expect(local.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
		expect(local.model).toBe('llama-guard3:1b');
		expect(local.key).toBe(null);
	});

	it('prefers a dedicated moderation key over OPENAI_API_KEY', () => {
		const cfg = publishSafetyConfig({ OPENAI_API_KEY: 'dead', OPENAI_MODERATION_API_KEY: 'fresh' });
		expect(cfg.lanes[0]).toMatchObject({ name: 'openai-moderation', key: 'fresh' });
	});

	it('enables on a keyless local server alone', () => {
		const cfg = publishSafetyConfig({ SAFETY_LOCAL_URL: 'http://127.0.0.1:11434/v1' });
		expect(cfg.enabled).toBe(true);
		expect(cfg.key).toBeTruthy();
	});

	it('parseModeration counts only the listing categories', () => {
		expect(parseModeration({ results: [{ categories: { harassment: true, violence: true, illicit: true } }] })).toEqual({ unsafe: false, categories: [], parsed: true });
		expect(parseModeration({ results: [{ categories: { sexual: true, 'violence/graphic': true } }] })).toEqual({ unsafe: true, categories: ['sexual', 'violence/graphic'], parsed: true });
		expect(parseModeration({}).parsed).toBe(false);
	});

	it('sends the moderation lane its own request shape and reads its reply', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ results: [{ flagged: true, categories: { 'sexual/minors': true } }] }), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const out = await classifyPublishSafety('x', { config: publishSafetyConfig({ OPENAI_API_KEY: 'oa' }) });
		expect(out).toMatchObject({ checked: true, flagged: true, categories: ['sexual/minors'], model: 'omni-moderation-latest' });
		expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/moderations');
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ model: 'omni-moderation-latest', input: 'x' });
	});

	it('gives the Groq safeguard lane its policy as the system turn', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(reply('unsafe\nS2'));
		vi.stubGlobal('fetch', fetchMock);
		const out = await classifyPublishSafety('x', { config: publishSafetyConfig({ GROQ_API_KEY: 'gq' }) });
		expect(out).toMatchObject({ checked: true, flagged: true, categories: ['S2'], model: 'openai/gpt-oss-safeguard-20b' });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.messages[0]).toEqual({ role: 'system', content: SAFEGUARD_POLICY });
		expect(body.messages[1]).toEqual({ role: 'user', content: 'x' });
		expect(body.reasoning_effort).toBe('low');
	});

	it('sends no Authorization header to a keyless local server', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(reply('safe'));
		vi.stubGlobal('fetch', fetchMock);
		await classifyPublishSafety('x', { config: publishSafetyConfig({ SAFETY_LOCAL_URL: 'http://127.0.0.1:11434/v1' }) });
		expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
	});

	it('walks the whole chain until the last lane answers', async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response('', { status: 404 }))
			.mockResolvedValueOnce(new Response('', { status: 429 }))
			.mockResolvedValueOnce(new Response('', { status: 429 }))
			.mockRejectedValueOnce(new Error('ECONNREFUSED'))
			.mockResolvedValueOnce(reply('safe'));
		vi.stubGlobal('fetch', fetchMock);
		const out = await classifyPublishSafety('x', { config: publishSafetyConfig(ALL) });
		expect(out).toMatchObject({ checked: true, flagged: false, model: 'openai/gpt-oss-safeguard-20b' });
		expect(fetchMock).toHaveBeenCalledTimes(5);
	});
});
