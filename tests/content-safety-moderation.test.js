import { describe, it, expect, vi } from 'vitest';

// The OpenAI moderation image signal is TAKEDOWN-ONLY: it does not cover minors
// or hate symbols in images, so a flag must block while a clean or failed answer
// must never turn an otherwise undecided screen into 'clear'.

vi.mock('../api/_lib/vision.js', () => ({ describeImage: vi.fn(), visionConfigured: () => true, parseJsonLoose: JSON.parse }));
vi.mock('../api/_lib/publish-safety.js', () => ({ classifyPublishSafety: vi.fn(), publishSafetyConfig: () => ({ enabled: true, key: 'k' }) }));

const cs = await import('../api/_lib/content-safety.js');

const clean = { checked: true, flagged: false, categories: [] };
const undecided = { checked: false, flagged: false, categories: [], error: 'vision 429' };
const modClean = { takedownOnly: true, checked: true, flagged: false, categories: [], model: 'omni-moderation-latest' };
const modDown = { takedownOnly: true, checked: false, flagged: false, categories: [], error: 'moderation 429' };
const modFlag = { takedownOnly: true, checked: true, flagged: true, categories: ['sexual_explicit'], model: 'omni-moderation-latest' };
const creation = { prompt: 'a figure', previewImageUrl: 'https://x.test/p.png' };

describe('takedown-only moderation signal', () => {
	it('blocks on a flag even while the vision chain is down', async () => {
		const out = await cs.screenCreation(creation, { screenTextFn: async () => clean, screenImageFn: async () => undecided, screenModerationFn: async () => modFlag });
		expect(out.verdict).toBe('blocked');
		expect(out.categories).toEqual(['sexual_explicit']);
	});

	it('never clears on its own: clean moderation + undecided vision stays undecided', async () => {
		const out = await cs.screenCreation(creation, { screenTextFn: async () => clean, screenImageFn: async () => undecided, screenModerationFn: async () => modClean });
		expect(out.verdict).toBe('undecided');
	});

	it('never holds a verdict open: moderation down + every real signal clean is clear', async () => {
		const out = await cs.screenCreation(creation, { screenTextFn: async () => clean, screenImageFn: async () => clean, screenModerationFn: async () => modDown });
		expect(out.verdict).toBe('clear');
	});

	it('checks every screened image, preview and sources', async () => {
		const seen = [];
		await cs.screenCreation(
			{ ...creation, sourceImageUrls: ['https://x.test/a.png', 'https://x.test/b.png'] },
			{ screenTextFn: async () => clean, screenImageFn: async () => clean, screenModerationFn: async (u) => (seen.push(u), modClean) },
		);
		expect(seen).toEqual(['https://x.test/p.png', 'https://x.test/a.png', 'https://x.test/b.png']);
	});
});

describe('screenImageModeration', () => {
	const ok = (categories) => vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ categories }] }), { status: 200 }));

	it('maps blocking categories onto rubric keys and ignores non-graphic violence', async () => {
		const out = await cs.screenImageModeration('https://x.test/p.png', { key: 'k', fetchFn: ok({ violence: true, 'self-harm/intent': true, 'self-harm': true }) });
		expect(out).toMatchObject({ takedownOnly: true, checked: true, flagged: true, categories: ['self_harm'] });
	});

	it('sends the image URL in the moderation input shape', async () => {
		const fetchFn = ok({});
		await cs.screenImageModeration('/cdn/p.png', { key: 'k', fetchFn });
		expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ model: 'omni-moderation-latest', input: [{ type: 'image_url', image_url: { url: 'https://three.ws/cdn/p.png' } }] });
	});

	it('is unchecked, never flagged, without a key or on an error', async () => {
		expect(await cs.screenImageModeration('https://x.test/p.png', { key: null })).toMatchObject({ checked: false, flagged: false, error: 'moderation_unconfigured' });
		const fetchFn = vi.fn().mockResolvedValue(new Response('', { status: 429 }));
		expect(await cs.screenImageModeration('https://x.test/p.png', { key: 'k', fetchFn })).toMatchObject({ checked: false, flagged: false, error: 'moderation 429' });
	});
});
