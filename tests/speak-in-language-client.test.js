// @vitest-environment jsdom
// The browser half of speak-in-language (src/voice/speak-in-language.js): the
// client's error contract, the language picker, the playback controller's
// events and cache, and the switcher's states and keyboard behaviour. The
// server half has its own suites (api-speak-in-language, speak-in-language).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
	createSpeakLanguageClient,
	SpeakLanguageError,
	pickLanguages,
	base64ToBytes,
	LanguageVoice,
	mountLanguageSwitcher,
	SPEAK_LANGUAGE_PATH,
} from '../src/voice/speak-in-language.js';
import { SPEAK_LANGUAGES } from '../api/_lib/speak-languages.js';

const CONFIRMED = SPEAK_LANGUAGES.map((l) => ({ code: l.code, tag: l.tag, native: l.native, english: l.english, defaultVoice: l.persona }));

function jsonResponse(status, body) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// A 0.1 s silent 16-bit mono WAV, as Magpie answers it.
function silentWavBase64() {
	const rate = 44100;
	const samples = rate / 10;
	const buf = new ArrayBuffer(44 + samples * 2);
	const v = new DataView(buf);
	const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
	w(0, 'RIFF');
	v.setUint32(4, 36 + samples * 2, true);
	w(8, 'WAVEfmt ');
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true);
	v.setUint16(22, 1, true);
	v.setUint32(24, rate, true);
	v.setUint32(28, rate * 2, true);
	v.setUint16(32, 2, true);
	v.setUint16(34, 16, true);
	w(36, 'data');
	v.setUint32(40, samples * 2, true);
	return Buffer.from(buf).toString('base64');
}

function answerFor(code, text) {
	const l = CONFIRMED.find((x) => x.code === code);
	return {
		source: { code: 'en', text: 'Thank you for waiting.' },
		target: { code, tag: l.tag, native: l.native, text },
		voice: `Magpie-Multilingual.${l.tag}.${l.defaultVoice}`,
		check: { score: 91.2, threshold: 40 },
		audio: { base64: silentWavBase64(), contentType: 'audio/wav', format: 'wav', sampleRateHz: 44100, durationSec: 0.1 },
		cached: false,
		timings: { translateMs: 900, speechMs: 600, totalMs: 1500 },
	};
}

describe('createSpeakLanguageClient', () => {
	it('caches the language list and retries it after a failure', async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(jsonResponse(503, { error: 'server_error', error_description: 'down' }))
			.mockResolvedValueOnce(jsonResponse(200, { languages: CONFIRMED, probedAt: '2026-12-08', threshold: 40 }));
		const client = createSpeakLanguageClient({ apiBase: 'https://three.ws/', fetchImpl });
		await expect(client.languages()).rejects.toBeInstanceOf(SpeakLanguageError);
		const ok = await client.languages();
		expect(ok.languages).toHaveLength(CONFIRMED.length);
		await client.languages();
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(fetchImpl.mock.calls[1][0]).toBe(`https://three.ws${SPEAK_LANGUAGE_PATH}`);
	});

	it('turns each failure into a coded error carrying what its state needs', async () => {
		const supported = CONFIRMED;
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(jsonResponse(400, { error: 'unsupported_language', error_description: 'Language "ko" is not supported.', supported }))
			.mockResolvedValueOnce(jsonResponse(502, { error: 'speech_unavailable', error_description: 'The German voice could not speak this line right now.', translated: { text: 'Danke fürs Warten.' } }))
			.mockResolvedValueOnce(jsonResponse(429, null))
			.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		const client = createSpeakLanguageClient({ fetchImpl });
		const unsupported = await client.line({ text: 'Hi', to: 'ko' }).catch((e) => e);
		expect(unsupported).toMatchObject({ code: 'unsupported_language', status: 400 });
		expect(unsupported.supported).toHaveLength(CONFIRMED.length);
		const speech = await client.line({ text: 'Hi', to: 'de' }).catch((e) => e);
		expect(speech).toMatchObject({ code: 'speech_unavailable', message: 'The German voice could not speak this line right now.' });
		expect(speech.translated.text).toBe('Danke fürs Warten.');
		const limited = await client.line({ text: 'Hi', to: 'es' }).catch((e) => e);
		expect(limited.code).toBe('rate_limited');
		expect(limited.message).toMatch(/wait a moment/i);
		const offline = await client.line({ text: 'Hi', to: 'es' }).catch((e) => e);
		expect(offline.code).toBe('network');
	});

	it('asks the A2F lane for the exact audio and keeps only a real track', async () => {
		const track = { fps: 30, blendShapeNames: ['JawOpen'], frames: [[0.2]], source: 'nim' };
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(jsonResponse(200, { animation: track }))
			.mockResolvedValueOnce(jsonResponse(200, { animation: { ...track, source: 'fallback' } }))
			.mockResolvedValueOnce(jsonResponse(200, { animation: { ...track, source: 'fallback' } }))
			.mockResolvedValueOnce(jsonResponse(503, { error: 'a2f_unavailable' }));
		const client = createSpeakLanguageClient({ fetchImpl });
		expect(await client.face({ base64: 'UklGRg==', emotionText: 'Hi' })).toEqual(track);
		expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ audio: 'UklGRg==', format: 'wav', emotionText: 'Hi' });
		expect(await client.face({ base64: 'UklGRg==' })).toBeNull();
		expect((await client.face({ base64: 'UklGRg==', full: true })).source).toBe('fallback');
		expect(await client.face({ base64: 'UklGRg==' })).toBeNull();
	});

	it('stops asking the A2F lane until its retry-after once it is rate limited', async () => {
		const track = { fps: 30, blendShapeNames: ['JawOpen'], frames: [[0.2]], source: 'nim' };
		const limited = { ...jsonResponse(429, { error: 'rate_limited' }), headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? '120' : null) } };
		const fetchImpl = vi.fn().mockResolvedValueOnce(limited).mockResolvedValue(jsonResponse(200, { animation: track }));
		const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
		try {
			const client = createSpeakLanguageClient({ fetchImpl });
			expect(await client.face({ base64: 'UklGRg==' })).toBeNull();
			expect(await client.face({ base64: 'UklGRg==' })).toBeNull();
			expect(fetchImpl).toHaveBeenCalledTimes(1);
			now.mockReturnValue(1_000_000 + 121_000);
			expect(await client.face({ base64: 'UklGRg==' })).toEqual(track);
			expect(fetchImpl).toHaveBeenCalledTimes(2);
		} finally {
			now.mockRestore();
		}
	});
});

describe('pickLanguages', () => {
	it('lists every confirmed language for an empty or auto attribute', () => {
		expect(pickLanguages(CONFIRMED, '')).toHaveLength(CONFIRMED.length);
		expect(pickLanguages(CONFIRMED, 'auto')).toHaveLength(CONFIRMED.length);
	});

	it('keeps the attribute order, accepts tags, and drops what is not confirmed', () => {
		expect(pickLanguages(CONFIRMED, 'ja, es-US, ko, fr').map((l) => l.code)).toEqual(['ja', 'es', 'fr']);
		expect(pickLanguages(CONFIRMED, 'ko pt')).toEqual([]);
	});
});

describe('base64ToBytes', () => {
	it('decodes the WAV header', () => {
		const bytes = base64ToBytes(silentWavBase64());
		expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
	});
});

function fakeElement() {
	const el = document.createElement('div');
	el._viewer = { content: null, _afterAnimateHooks: [] };
	el.played = [];
	el.speakAudio = vi.fn(async (audio) => {
		el.played.push(audio);
		Object.defineProperty(audio, 'paused', { value: false, configurable: true });
		audio.dispatchEvent(new Event('playing'));
	});
	return el;
}

beforeEach(() => {
	URL.createObjectURL = vi.fn(() => 'blob:speak-line');
	URL.revokeObjectURL = vi.fn();
});

describe('LanguageVoice', () => {
	it('refuses with no_line before the avatar has said anything', async () => {
		const el = fakeElement();
		const voice = new LanguageVoice(el);
		const errors = [];
		el.addEventListener('speak-language-error', (e) => errors.push(e.detail));
		await expect(voice.speakIn('es')).rejects.toMatchObject({ code: 'no_line' });
		expect(errors[0]).toMatchObject({ language: 'es', code: 'no_line' });
	});

	it('plays the answer, reports audio and the lipsync face, and serves a repeat from its cache', async () => {
		const el = fakeElement();
		const voice = new LanguageVoice(el);
		voice.client.line = vi.fn(async ({ to }) => answerFor(to, 'Gracias por esperar.'));
		const events = [];
		for (const t of ['speak-language-start', 'speak-language-audio', 'speak-language-face', 'speak-language-end']) {
			el.addEventListener(t, (e) => events.push([t, e.detail]));
		}
		voice.setLastLine('Thank you for waiting.');
		const out = await voice.speakIn('es');
		expect(out.target.text).toBe('Gracias por esperar.');
		expect(events.map((e) => e[0])).toEqual(['speak-language-start', 'speak-language-audio', 'speak-language-face', 'speak-language-end']);
		expect(events[1][1]).toMatchObject({ language: 'es', text: 'Gracias por esperar.', cached: false });
		expect(events[2][1]).toMatchObject({ language: 'es', source: 'lipsync' });
		expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:speak-line');
		expect(voice.speaking).toBeNull();

		const again = await voice.speakIn('es');
		expect(again.cached).toBe(true);
		expect(voice.client.line).toHaveBeenCalledTimes(1);
		expect(el.played).toHaveLength(2);
	});

	it('reports the lipsync face when audio starts before the A2F answer, then the A2F hand-over', async () => {
		vi.useFakeTimers();
		try {
			const el = fakeElement();
			let finishPlayback;
			el.speakAudio = vi.fn((audio) => {
				el.played.push(audio);
				Object.defineProperty(audio, 'paused', { value: false, configurable: true });
				Object.defineProperty(audio, 'currentTime', { value: 0.2, configurable: true });
				audio.dispatchEvent(new Event('playing'));
				return new Promise((resolve) => {
					finishPlayback = resolve;
				});
			});
			const voice = new LanguageVoice(el);
			voice.client.line = vi.fn(async ({ to }) => answerFor(to, 'Merci de votre patience.'));
			voice.player.hasCoverage = () => true;
			voice.player.setTrack = vi.fn();
			voice.player.update = vi.fn();
			let deliverTrack;
			voice.track = () =>
				new Promise((resolve) => {
					deliverTrack = resolve;
				});
			const events = [];
			for (const t of ['speak-language-audio', 'speak-language-face']) el.addEventListener(t, (e) => events.push([t, e.detail]));

			voice.setLastLine('Thank you for waiting.');
			const done = voice.speakIn('fr');
			await vi.advanceTimersByTimeAsync(1600);
			// The A2F lane has not answered; the analyser lipsync is moving the mouth.
			expect(events.map((e) => e[0])).toEqual(['speak-language-audio', 'speak-language-face']);
			expect(events[1][1]).toMatchObject({ language: 'fr', source: 'lipsync' });

			deliverTrack({ fps: 30, blendShapeNames: ['jawOpen'], frames: [{ t: 0, w: [0.4] }] });
			await vi.advanceTimersByTimeAsync(0);
			el._viewer._afterAnimateHooks.forEach((h) => h());
			expect(voice.player.setTrack).toHaveBeenCalled();
			expect(events[2]).toEqual(['speak-language-face', expect.objectContaining({ language: 'fr', source: 'a2f', handover: true })]);

			finishPlayback();
			await done;
		} finally {
			vi.useRealTimers();
		}
	});

	it('stops holding the audio for the face once the A2F lane has answered no track', async () => {
		vi.useFakeTimers();
		try {
			const el = fakeElement();
			const voice = new LanguageVoice(el);
			voice.client.line = vi.fn(async ({ to }) => answerFor(to, 'Danke fürs Warten.'));
			voice.player.hasCoverage = () => true;
			const audioAt = [];
			el.addEventListener('speak-language-audio', () => audioAt.push(Date.now()));
			voice.setLastLine('Thank you for waiting.');

			// Lane down: the first line learns it.
			voice.track = () => Promise.resolve(null);
			await voice.speakIn('de');
			expect(audioAt).toHaveLength(1);

			// Next line: the track request hangs, and the audio does not wait for it.
			const asked = vi.fn(() => new Promise(() => {}));
			voice.track = asked;
			const started = Date.now();
			const p = voice.speakIn('de', 'Bis bald.');
			await vi.advanceTimersByTimeAsync(0);
			expect(asked).toHaveBeenCalled();
			expect(audioAt).toHaveLength(2);
			expect(audioAt[1] - started).toBeLessThan(100);
			await p;

			// A track again: the lane is back, and the next line waits for it once more.
			voice.track = () => Promise.resolve({ fps: 30, blendShapeNames: ['jawOpen'], frames: [{ t: 0, w: [0.3] }] });
			await voice.speakIn('de', 'Hallo.');
			expect(voice.faceLaneDown).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('refuses a language the probe did not confirm without asking the server', async () => {
		const el = fakeElement();
		const voice = new LanguageVoice(el);
		voice.client.languages = vi.fn(async () => ({ languages: CONFIRMED, probedAt: '2026-12-08', threshold: 40 }));
		voice.client.line = vi.fn();
		const errors = [];
		el.addEventListener('speak-language-error', (e) => errors.push(e.detail));
		voice.setLastLine('Thank you for waiting.');
		await expect(voice.speakIn('ko')).rejects.toMatchObject({ code: 'unsupported_language', field: 'to' });
		expect(voice.client.line).not.toHaveBeenCalled();
		expect(errors[0]).toMatchObject({ language: 'ko', code: 'unsupported_language', field: 'to' });
		expect(errors[0].supported.map((l) => l.code)).toEqual(CONFIRMED.map((l) => l.code));
		// A tag of a confirmed language is not refused.
		voice.client.line = vi.fn(async () => answerFor('ja', 'お待たせしました。'));
		await expect(voice.speakIn('ja-JP')).resolves.toMatchObject({ target: { code: 'ja' } });
	});

	it('emits the error with the translated text when only the voice failed', async () => {
		const el = fakeElement();
		const voice = new LanguageVoice(el);
		voice.client.line = vi.fn(async () => {
			throw new SpeakLanguageError('speech_unavailable', 'The German voice could not speak this line right now.', { status: 502, data: { translated: { text: 'Danke fürs Warten.' } } });
		});
		const errors = [];
		el.addEventListener('speak-language-error', (e) => errors.push(e.detail));
		await expect(voice.speakIn('de', 'Thank you for waiting.')).rejects.toMatchObject({ code: 'speech_unavailable' });
		expect(errors[0]).toMatchObject({ language: 'de', code: 'speech_unavailable', translated: { text: 'Danke fürs Warten.' } });
		expect(voice.lastLine.text).toBe('Thank you for waiting.');
	});
});

function fakeVoice({ languages = CONFIRMED, fail = false } = {}) {
	const el = document.createElement('div');
	document.body.append(el);
	let calls = 0;
	return {
		el,
		lastLine: null,
		client: {
			languages: vi.fn(async () => {
				calls += 1;
				if (fail && calls === 1) throw new SpeakLanguageError('network');
				return { languages, probedAt: '2026-12-08', threshold: 40 };
			}),
		},
		speakIn: vi.fn(async () => ({})),
	};
}

async function settle() {
	for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('mountLanguageSwitcher', () => {
	it('names each language in its own script and waits for a line before enabling', async () => {
		const host = document.createElement('div');
		const voice = fakeVoice();
		mountLanguageSwitcher(host, voice, { attr: 'es, ja, hi' });
		await settle();
		const buttons = [...host.shadowRoot.querySelectorAll('[role="toolbar"] button')];
		expect(buttons.map((b) => b.textContent)).toEqual(['Español', '日本語', 'हिन्दी']);
		expect(buttons.map((b) => b.lang)).toEqual(['es-US', 'ja-JP', 'hi-IN']);
		expect(buttons.every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);

		buttons[0].click();
		await settle();
		expect(voice.speakIn).not.toHaveBeenCalled();
		expect(host.shadowRoot.querySelector('.status').textContent).toMatch(/no line to repeat/i);

		voice.lastLine = { text: 'Thank you for waiting.', from: 'en' };
		voice.el.dispatchEvent(new CustomEvent('speak-language-line'));
		expect(buttons.every((b) => b.getAttribute('aria-disabled') === 'false')).toBe(true);
		buttons[1].click();
		await settle();
		expect(voice.speakIn).toHaveBeenCalledWith('ja');
	});

	it('moves focus with the arrow keys and keeps one tab stop', async () => {
		const host = document.createElement('div');
		document.body.append(host);
		const voice = fakeVoice();
		mountLanguageSwitcher(host, voice, { attr: 'es, fr, de' });
		await settle();
		const buttons = [...host.shadowRoot.querySelectorAll('[role="toolbar"] button')];
		expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
		buttons[0].focus();
		host.shadowRoot.querySelector('[role="toolbar"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		expect(host.shadowRoot.activeElement).toBe(buttons[2]);
		expect(buttons.map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
	});

	it('designs the failed check, the speech failure and the unsupported state', async () => {
		const host = document.createElement('div');
		const voice = fakeVoice();
		const ui = mountLanguageSwitcher(host, voice, { attr: '' });
		await settle();
		const status = () => host.shadowRoot.querySelector('.status');

		ui.showError(Object.assign(new SpeakLanguageError('translation_check_failed'), { check: { backTranslation: 'Thanks for the wait, friend.' } }), 'fr');
		expect(status().textContent).toMatch(/French translation did not hold up/);
		expect(status().textContent).toContain('Thanks for the wait, friend.');
		expect(status().querySelector('button.act').textContent).toBe('Try again');

		ui.showError(Object.assign(new SpeakLanguageError('speech_unavailable'), { translated: { text: 'Danke fürs Warten.' } }), 'de');
		expect(status().textContent).toContain('Danke fürs Warten.');
		expect(status().querySelector('span').lang).toBe('de-DE');
		expect(status().textContent).toMatch(/German voice is not answering/);

		ui.showError(Object.assign(new SpeakLanguageError('unsupported_language'), { supported: CONFIRMED }), 'ko');
		expect(status().textContent).toMatch(/not available/);
		expect(status().textContent).toContain('日本語');
	});

	it('offers a retry when the list fails to load, and says so when no asked-for language is available', async () => {
		const host = document.createElement('div');
		const voice = fakeVoice({ fail: true });
		mountLanguageSwitcher(host, voice, { attr: '' });
		await settle();
		const retry = host.shadowRoot.querySelector('.status button.act');
		expect(host.shadowRoot.querySelector('.status').textContent).toMatch(/could not load/);
		retry.click();
		await settle();
		expect(host.shadowRoot.querySelectorAll('[role="toolbar"] button')).toHaveLength(CONFIRMED.length);

		const host2 = document.createElement('div');
		mountLanguageSwitcher(host2, fakeVoice(), { attr: 'ko, ar' });
		await settle();
		expect(host2.shadowRoot.querySelector('.status').textContent).toMatch(/None of the languages/);
	});
});
