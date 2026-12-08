// The language table behind POST /api/tts/speak-in-language: which languages an
// avatar may repeat a line in, which Magpie voice speaks each, and the error a
// caller gets for anything else. The point of the strictness is that the speech
// lane resolves an unknown tag to en-US, so a loose mapping here would read a
// Korean line out in an English voice.

import { describe, it, expect } from 'vitest';
import {
	SPEAK_LANGUAGES,
	SPEAK_LANGUAGES_PROBED_AT,
	UNMAPPED_MODEL_LANGUAGES,
	PROBE_SENTENCES,
	resolveSpeakLanguage,
	magpieVoiceFor,
	unsupportedLanguageError,
	supportedLanguageList,
	voicesFor,
} from '../api/_lib/speak-languages.js';
import { MAGPIE_LANGUAGES, resolveMagpieLanguage } from '../api/_lib/tts-nvidia.js';

describe('supported set', () => {
	it('offers only languages the Magpie lane maps, each with a dated live probe', () => {
		expect(SPEAK_LANGUAGES_PROBED_AT).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(SPEAK_LANGUAGES.length).toBeGreaterThanOrEqual(5);
		for (const l of SPEAK_LANGUAGES) {
			expect(MAGPIE_LANGUAGES.has(l.tag)).toBe(true);
			// The lane would not silently turn this language into English.
			expect(resolveMagpieLanguage(l.tag)).toBe(l.tag);
			expect(l.probe).toMatchObject({ ttsMs: expect.any(Number), asr: expect.any(String), chrF: expect.any(Number) });
			expect(PROBE_SENTENCES[l.tag]).toBeTruthy();
		}
	});

	it('names every language in its own script', () => {
		const native = Object.fromEntries(SPEAK_LANGUAGES.map((l) => [l.code, l.native]));
		expect(native).toMatchObject({ es: 'Español', fr: 'Français', de: 'Deutsch', ja: '日本語', hi: 'हिन्दी', zh: '简体中文' });
	});

	it('never offers a language the lane would read out in English', () => {
		for (const tag of UNMAPPED_MODEL_LANGUAGES) {
			expect(resolveMagpieLanguage(tag)).toBe('en-US');
			expect(resolveSpeakLanguage(tag)).toBeNull();
		}
	});
});

describe('resolveSpeakLanguage', () => {
	it('accepts a short code, a full tag, a regional variant and any case', () => {
		expect(resolveSpeakLanguage('es').tag).toBe('es-US');
		expect(resolveSpeakLanguage('es-MX').tag).toBe('es-US');
		expect(resolveSpeakLanguage('FR_fr').tag).toBe('fr-FR');
		expect(resolveSpeakLanguage('zh-Hans').tag).toBe('zh-CN');
		expect(resolveSpeakLanguage(' ja ').tag).toBe('ja-JP');
	});

	it('refuses traditional Chinese, which the zh-CN voice and route do not serve', () => {
		expect(resolveSpeakLanguage('zh-TW')).toBeNull();
		expect(resolveSpeakLanguage('zh-Hant')).toBeNull();
		expect(resolveSpeakLanguage('zh-HK')).toBeNull();
	});

	it('refuses an unknown or empty tag instead of guessing', () => {
		expect(resolveSpeakLanguage('ko')).toBeNull();
		expect(resolveSpeakLanguage('xx-YY')).toBeNull();
		expect(resolveSpeakLanguage('')).toBeNull();
		expect(resolveSpeakLanguage(undefined)).toBeNull();
	});
});

describe('magpieVoiceFor', () => {
	it("uses the language's own default voice when no persona is asked for", () => {
		expect(magpieVoiceFor('es')).toBe('Magpie-Multilingual.ES-US.Isabela');
		expect(magpieVoiceFor('de-DE')).toBe('Magpie-Multilingual.DE-DE.Louise');
		expect(magpieVoiceFor('ja')).toBe('Magpie-Multilingual.JA-JP.Louise');
	});

	it('keeps the avatar persona across languages when the target language lists it', () => {
		// nova is Aria on the lane; Spanish lists Aria, so the character keeps its voice.
		expect(magpieVoiceFor('es', 'nova')).toBe('Magpie-Multilingual.ES-US.Aria');
		expect(magpieVoiceFor('fr', 'Diego')).toBe('Magpie-Multilingual.FR-FR.Diego');
	});

	it("falls back to the language's default when the persona is not listed for it", () => {
		// Aria is not a Mandarin voice on the live model.
		expect(magpieVoiceFor('zh', 'nova')).toBe('Magpie-Multilingual.ZH-CN.Louise');
		expect(magpieVoiceFor('it', 'Nobody')).toBe('Magpie-Multilingual.IT-IT.Isabela');
	});

	it('always names a voice in the language it was asked for', () => {
		for (const l of SPEAK_LANGUAGES) {
			for (const voice of [undefined, 'alloy', 'echo', 'shimmer', ...voicesFor(l.code)]) {
				expect(magpieVoiceFor(l.code, voice)).toMatch(new RegExp(`^Magpie-Multilingual\\.${l.tag.toUpperCase()}\\.`));
			}
		}
	});

	it('throws the unsupported-language error rather than answering with English', () => {
		expect(() => magpieVoiceFor('ko-KR')).toThrow(/Supported languages/);
		try {
			magpieVoiceFor('pt-BR');
		} catch (e) {
			expect(e.code).toBe('unsupported_language');
		}
	});
});

describe('unsupportedLanguageError', () => {
	it('names the language asked for and every supported one', () => {
		const err = unsupportedLanguageError('ko', 'to');
		expect(err.code).toBe('unsupported_language');
		expect(err.field).toBe('to');
		expect(err.message).toContain('"ko"');
		for (const l of SPEAK_LANGUAGES) expect(err.message).toContain(`${l.english} (${l.code})`);
		expect(err.supported).toEqual(supportedLanguageList());
	});

	it('keeps a hostile input short in the message', () => {
		const err = unsupportedLanguageError('x'.repeat(500));
		expect(err.message.length).toBeLessThan(400);
	});
});
