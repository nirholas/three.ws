import { describe, it, expect, vi, afterEach } from 'vitest';
import { classifyPublishSafety, publishSafetyConfig } from '../api/_lib/publish-safety.js';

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
