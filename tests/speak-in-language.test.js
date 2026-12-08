// The cache and orchestration behind POST /api/tts/speak-in-language. A line
// repeated in a language it was already spoken in must cost nothing: no
// translation call, no speech call. The key therefore has to separate every
// input that changes the audio (text, source, target, voice, kept tokens) and
// merge the ones that do not (surrounding whitespace, Unicode normal form).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
	speakCacheKey,
	normalizeLine,
	speakInLanguage,
	clearSpeakMemoryCache,
} from '../api/_lib/speak-in-language.js';
import { resolveSpeakLanguage } from '../api/_lib/speak-languages.js';

const en = resolveSpeakLanguage('en');
const es = resolveSpeakLanguage('es');
const ja = resolveSpeakLanguage('ja');

describe('speakCacheKey', () => {
	const base = { text: 'My name is Maria Lopez.', from: en, to: es, voiceName: 'Magpie-Multilingual.ES-US.Isabela' };

	it('is a stable sha256 hex digest', () => {
		expect(speakCacheKey(base)).toMatch(/^[0-9a-f]{64}$/);
		expect(speakCacheKey(base)).toBe(speakCacheKey({ ...base }));
	});

	it('ignores whitespace and Unicode normal form, which do not change the audio', () => {
		expect(speakCacheKey({ ...base, text: '  My name is   Maria Lopez.\n' })).toBe(speakCacheKey(base));
		const composed = { ...base, text: 'Café' };
		const decomposed = { ...base, text: 'Café' };
		expect(speakCacheKey(composed)).toBe(speakCacheKey(decomposed));
	});

	it('separates text, case, source, target, voice and kept tokens', () => {
		const key = speakCacheKey(base);
		expect(speakCacheKey({ ...base, text: 'My name is Mario Lopez.' })).not.toBe(key);
		expect(speakCacheKey({ ...base, text: 'my name is maria lopez.' })).not.toBe(key);
		expect(speakCacheKey({ ...base, from: ja })).not.toBe(key);
		expect(speakCacheKey({ ...base, to: ja })).not.toBe(key);
		expect(speakCacheKey({ ...base, voiceName: 'Magpie-Multilingual.ES-US.Diego' })).not.toBe(key);
		expect(speakCacheKey({ ...base, keep: ['Lopez'] })).not.toBe(key);
	});

	it('does not care about the order kept tokens were given in', () => {
		expect(speakCacheKey({ ...base, keep: ['a', 'b'] })).toBe(speakCacheKey({ ...base, keep: ['b', 'a'] }));
	});

	it('cannot be forged by shifting text between fields', () => {
		// A separator inside the text must not collide with the field boundary.
		const a = speakCacheKey({ ...base, text: 'a', keep: ['b'] });
		const b = speakCacheKey({ ...base, text: 'a","b', keep: [] });
		expect(a).not.toBe(b);
	});
});

describe('normalizeLine', () => {
	it('trims, collapses whitespace and composes Unicode', () => {
		expect(normalizeLine('  Hola \t  mundo \n')).toBe('Hola mundo');
		expect(normalizeLine('Café')).toBe('Café');
	});
});

describe('speakInLanguage', () => {
	const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40), Buffer.alloc(44100 * 2)]);
	let translate;
	let synthesize;

	beforeEach(() => {
		clearSpeakMemoryCache();
		translate = vi.fn(async ({ text }) => ({
			text: `ES:${text}`,
			model: 'nvidia/riva-translate-4b-instruct-v2',
			check: { score: 91.2, threshold: 50, coverage: 1, attempts: 1 },
		}));
		synthesize = vi.fn(async ({ voice }) => ({ audio: wav, contentType: 'audio/wav', format: 'wav', voiceName: voice, sampleRateHz: 44100 }));
	});

	const run = (over = {}) =>
		speakInLanguage({ text: 'Hello there.', from: 'en', to: 'es', deps: { translate, synthesize, store: null }, ...over });

	it('translates, speaks with the language voice and reports the timings', async () => {
		const out = await run();
		expect(out.target).toMatchObject({ code: 'es', tag: 'es-US', native: 'Español', text: 'ES:Hello there.' });
		expect(out.voice).toBe('Magpie-Multilingual.ES-US.Isabela');
		expect(out.cached).toBe(false);
		expect(out.audio.durationSec).toBeCloseTo(1, 1);
		expect(synthesize).toHaveBeenCalledWith(expect.objectContaining({ text: 'ES:Hello there.', language: 'es-US', voice: 'Magpie-Multilingual.ES-US.Isabela', format: 'wav' }));
		expect(out.timings).toMatchObject({ translateMs: expect.any(Number), speechMs: expect.any(Number) });
	});

	it('answers a repeated line from the cache with no translation or speech call', async () => {
		await run();
		const again = await run({ text: '  Hello   there. ' });
		expect(again.cached).toBe(true);
		expect(translate).toHaveBeenCalledTimes(1);
		expect(synthesize).toHaveBeenCalledTimes(1);
	});

	it('shares one in-flight answer between concurrent requests for the same line', async () => {
		const [a, b] = await Promise.all([run(), run()]);
		expect(a.target.text).toBe(b.target.text);
		expect(translate).toHaveBeenCalledTimes(1);
		expect(synthesize).toHaveBeenCalledTimes(1);
	});

	it('skips translation when the line is already in the target language', async () => {
		const out = await run({ to: 'en' });
		expect(translate).not.toHaveBeenCalled();
		expect(out.target.text).toBe('Hello there.');
		expect(out.check).toBeNull();
	});

	it('refuses an unsupported target, naming the supported set, before any model call', async () => {
		await expect(run({ to: 'ko' })).rejects.toMatchObject({ code: 'unsupported_language', field: 'to' });
		await expect(run({ from: 'pt-BR' })).rejects.toMatchObject({ code: 'unsupported_language', field: 'from' });
		expect(translate).not.toHaveBeenCalled();
		expect(synthesize).not.toHaveBeenCalled();
	});

	it('returns the translated line with speech_unavailable when the speech lane fails, and caches nothing', async () => {
		synthesize.mockRejectedValueOnce(Object.assign(new Error('Magpie down'), { code: 'nvidia_tts_error' }));
		await expect(run()).rejects.toMatchObject({ code: 'speech_unavailable', translated: { text: 'ES:Hello there.' } });
		const retry = await run();
		expect(retry.cached).toBe(false);
		expect(synthesize).toHaveBeenCalledTimes(2);
	});

	it('passes a failed translation check through without speaking or caching', async () => {
		translate.mockRejectedValueOnce(Object.assign(new Error('check failed'), { code: 'translation_check_failed', check: { score: 31 } }));
		await expect(run()).rejects.toMatchObject({ code: 'translation_check_failed' });
		expect(synthesize).not.toHaveBeenCalled();
	});

	it('refuses an empty line and one over the length limit', async () => {
		await expect(run({ text: '   ' })).rejects.toMatchObject({ code: 'invalid_text' });
		await expect(run({ text: 'a'.repeat(501) })).rejects.toMatchObject({ code: 'invalid_text' });
	});

	it('reads and writes the durable store when one is configured', async () => {
		const saved = new Map();
		const store = { get: vi.fn(async (k) => saved.get(k) || null), put: vi.fn(async (k, v) => saved.set(k, v)) };
		const first = await run({ deps: { translate, synthesize, store } });
		expect(store.put).toHaveBeenCalledTimes(1);
		clearSpeakMemoryCache();
		const second = await run({ deps: { translate, synthesize, store } });
		expect(second.cached).toBe(true);
		expect(second.audio.base64).toBe(first.audio.base64);
		expect(translate).toHaveBeenCalledTimes(1);
	});
});
