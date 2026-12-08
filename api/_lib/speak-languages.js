// The languages an avatar can repeat a line in (POST /api/tts/speak-in-language).
//
// A language is offered only when every leg answered for it in a live probe
// (`node scripts/nvidia-multilingual-probe.mjs`): the NVIDIA Magpie lane
// (api/_lib/tts-nvidia.js) synthesized a native sentence with the language's
// own voice, and an NVIDIA Riva recognizer transcribed that audio back as the
// sentence. The probe date and numbers sit on every entry so the claim can be
// re-measured, not trusted. Mandarin's chrF is lower only because Whisper drops
// the punctuation; its transcript carries every character of the sentence.
//
// The speech lane is a protected, working lane: this module never changes its
// request. It only picks a voice id the live model lists for the target
// language and refuses a language the lane does not map, so a Korean line can
// never be read out by an English voice (resolveMagpieLanguage falls back to
// en-US for any tag it does not know).

import { MAGPIE_LANGUAGES, VOICE_TO_MAGPIE } from './tts-nvidia.js';

/** When the supported set below was last measured against the live lane. */
export const SPEAK_LANGUAGES_PROBED_AT = '2026-12-08';

// Voices the live model reported per language on SPEAK_LANGUAGES_PROBED_AT
// (Riva GetRivaSynthesisConfig, emotion variants omitted). A caller's persona is
// honoured only when the target language lists it.
const VOICES_BY_TAG = {
	'en-US': ['Mia', 'Jason', 'Aria', 'Leo', 'Sofia', 'Ray', 'Diego', 'Pascal', 'Isabela', 'Louise'],
	'es-US': ['Isabela', 'Diego', 'Ray', 'Jason', 'Leo', 'Pascal', 'Mia', 'Sofia', 'Aria', 'Louise'],
	'fr-FR': ['Louise', 'Pascal', 'Ray', 'Jason', 'Leo', 'Diego', 'Mia', 'Sofia', 'Aria', 'Isabela'],
	'de-DE': ['Pascal', 'Mia', 'Diego', 'Jason', 'Ray', 'Leo', 'Sofia', 'Isabela', 'Aria', 'Louise'],
	'zh-CN': ['HouZhen', 'Siwei', 'Diego', 'Pascal', 'Long', 'Jason', 'Isabela', 'Louise'],
	'vi-VN': ['Long', 'Jason', 'Louise', 'Pascal', 'Isabela', 'Siwei', 'Ray', 'Sofia', 'Mia', 'Phung'],
	'it-IT': ['Isabela', 'Pascal', 'Diego', 'Jason', 'Ray', 'Leo', 'Mia', 'Sofia', 'Louise'],
	'hi-IN': ['Siwei', 'Leo', 'Sofia', 'Pascal', 'Isabela', 'Aria', 'Louise', 'Diego', 'Long', 'HouZhen', 'Jason'],
	'ja-JP': ['HouZhen', 'Louise', 'Isabela', 'Ray', 'Pascal', 'Long', 'Jason', 'Siwei'],
};

/**
 * Every supported language, in switcher order. `tag` is the Magpie language
 * code, `locale` the code the NVIDIA translation routes are keyed by
 * (scripts/lib/i18n-nvidia-routes.json), `native` the name in its own script,
 * `persona` the default voice (listed for that language by the live model and
 * scored by the probe's transcript check). `probe` is the 2026-12-08T07:10Z run:
 * Magpie synthesis time, the recognizer that read the audio back, and the chrF
 * of its transcript against the sentence (0-100).
 */
export const SPEAK_LANGUAGES = [
	{ code: 'en', tag: 'en-US', locale: 'en', native: 'English', english: 'English', persona: 'Aria', probe: { ttsMs: 1787, asr: 'ai-parakeet-ctc-1_1b-asr', chrF: 87.1 } },
	{ code: 'es', tag: 'es-US', locale: 'es', native: 'Español', english: 'Spanish', persona: 'Isabela', probe: { ttsMs: 636, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 97.8 } },
	{ code: 'fr', tag: 'fr-FR', locale: 'fr', native: 'Français', english: 'French', persona: 'Louise', probe: { ttsMs: 732, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 90.1 } },
	{ code: 'de', tag: 'de-DE', locale: 'de', native: 'Deutsch', english: 'German', persona: 'Louise', probe: { ttsMs: 750, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 92.8 } },
	{ code: 'it', tag: 'it-IT', locale: 'it', native: 'Italiano', english: 'Italian', persona: 'Isabela', probe: { ttsMs: 733, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 89.6 } },
	{ code: 'zh', tag: 'zh-CN', locale: 'zh-CN', native: '简体中文', english: 'Chinese (Mandarin)', persona: 'Louise', probe: { ttsMs: 868, asr: 'ai-whisper-large-v3', chrF: 60.3 } },
	{ code: 'ja', tag: 'ja-JP', locale: 'ja', native: '日本語', english: 'Japanese', persona: 'Louise', probe: { ttsMs: 629, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 78.7 } },
	{ code: 'hi', tag: 'hi-IN', locale: 'hi', native: 'हिन्दी', english: 'Hindi', persona: 'Louise', probe: { ttsMs: 829, asr: 'ai-parakeet-1_1b-rnnt-multilingual-asr', chrF: 92.2 } },
	{ code: 'vi', tag: 'vi-VN', locale: 'vi', native: 'Tiếng Việt', english: 'Vietnamese', persona: 'Louise', probe: { ttsMs: 667, asr: 'ai-whisper-large-v3', chrF: 100 } },
];

/**
 * Languages the live model reports that the Magpie lane does not map. The lane
 * resolves them to en-US today, so they are refused here; mapping them is a
 * change to a protected lane and is the owner's call (docs/multilingual-avatar.md).
 */
export const UNMAPPED_MODEL_LANGUAGES = ['ko-KR', 'ar-XA', 'pt-BR'];

/** One short native sentence per language for the live probe. */
export const PROBE_SENTENCES = {
	'en-US': 'Hello, I am your guide. Welcome to three dot W S.',
	'es-US': 'Hola, soy tu guía. Bienvenido a nuestro sitio.',
	'fr-FR': 'Bonjour, je suis votre guide. Bienvenue sur notre site.',
	'de-DE': 'Hallo, ich bin dein Begleiter. Willkommen auf unserer Seite.',
	'zh-CN': '你好，我是你的向导。欢迎来到我们的网站。',
	'vi-VN': 'Xin chào, tôi là hướng dẫn viên của bạn. Chào mừng bạn.',
	'it-IT': 'Ciao, sono la tua guida. Benvenuto sul nostro sito.',
	'hi-IN': 'नमस्ते, मैं आपका गाइड हूँ। हमारी साइट पर आपका स्वागत है।',
	'ja-JP': 'こんにちは、私はあなたのガイドです。ようこそ。',
};

const BY_KEY = new Map();
for (const l of SPEAK_LANGUAGES) {
	BY_KEY.set(l.code, l);
	BY_KEY.set(l.tag.toLowerCase(), l);
	BY_KEY.set(l.locale.toLowerCase(), l);
}

/**
 * The supported language for a caller's tag, or null. Strict on purpose:
 * "es", "es-US", "es-MX" and "ES" all land on Spanish, "ko" and "xx" do not land
 * anywhere (no silent English).
 */
export function resolveSpeakLanguage(input) {
	const key = String(input ?? '').trim().toLowerCase().replace(/_/g, '-');
	if (!key) return null;
	if (BY_KEY.has(key)) return BY_KEY.get(key);
	// zh-Hans, zh-Hans-CN and zh-SG are Mandarin in simplified script; zh-TW and
	// zh-HK are traditional script, which the zh-CN voice and route do not serve.
	if (/^zh-(tw|hk|mo|hant)/.test(key)) return null;
	const primary = key.split('-')[0];
	return BY_KEY.get(primary) || null;
}

/** The supported set as the error message and the capability probe show it. */
export function supportedLanguageList() {
	return SPEAK_LANGUAGES.map((l) => ({ code: l.code, tag: l.tag, native: l.native, english: l.english }));
}

/** An Error a handler answers 400 with, naming every supported language. */
export function unsupportedLanguageError(input, field = 'target') {
	const list = SPEAK_LANGUAGES.map((l) => `${l.english} (${l.code})`).join(', ');
	const err = new Error(
		`The avatar cannot speak "${String(input ?? '').slice(0, 32)}". Supported languages: ${list}.`,
	);
	err.code = 'unsupported_language';
	err.field = field;
	err.supported = supportedLanguageList();
	return err;
}

/**
 * The Magpie voice id for a language. `voice` may be an OpenAI-style id (nova,
 * alloy, ...), a Magpie persona ("Diego") or empty. The persona is kept across
 * languages when the target language lists it, so one avatar keeps one
 * character; otherwise the language's own default voice speaks.
 */
export function magpieVoiceFor(language, voice) {
	const lang = resolveSpeakLanguage(language);
	if (!lang || !MAGPIE_LANGUAGES.has(lang.tag)) throw unsupportedLanguageError(language);
	const listed = VOICES_BY_TAG[lang.tag] || [];
	const asked = typeof voice === 'string' ? voice.trim() : '';
	const persona = VOICE_TO_MAGPIE[asked.toLowerCase()] || (listed.includes(asked) ? asked : null);
	const chosen = persona && listed.includes(persona) ? persona : lang.persona;
	return `Magpie-Multilingual.${lang.tag.toUpperCase()}.${chosen}`;
}

/** The personas a language lists, for the API's capability answer. */
export function voicesFor(language) {
	const lang = resolveSpeakLanguage(language);
	return lang ? [...(VOICES_BY_TAG[lang.tag] || [])] : [];
}
