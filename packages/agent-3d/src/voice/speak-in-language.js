/**
 * Speak in another language: the browser half of /api/tts/speak-in-language.
 *
 * An <agent-3d> repeats its last line in a chosen language. The server
 * translates the line, checks the translation by back-translation and voices it
 * with a Magpie voice of that language (docs/multilingual-avatar.md). Here:
 *
 *   createSpeakLanguageClient  the two HTTP calls: the line, and the
 *                              Audio2Face-3D track for that line's own audio
 *                              (POST /api/a2f, the same lane every talking
 *                              avatar uses).
 *   LanguageVoice              plays one answer on an <agent-3d>: the audio goes
 *                              through the element's speakAudio() (so the
 *                              amplitude lipsync moves the mouth from the first
 *                              sample), and the A2F track, when the lane
 *                              answers one, drives the face from the language's
 *                              own audio, sampled at the audio clock.
 *   mountLanguageSwitcher      the switcher drawn on the avatar: one button per
 *                              probe-confirmed language, each named in its own
 *                              script, with loading, error and unsupported
 *                              states, a caption, and arrow-key navigation.
 *
 * Events on the element (all bubble and cross the shadow boundary):
 *   speak-language-start  { language, text }
 *   speak-language-audio  { language, ms, cached, text, voice, timings }   first sample heard
 *   speak-language-face   { language, ms, source: 'a2f' | 'lipsync' }      first face frame
 *                         (again with source 'a2f', handover: true, when an
 *                         A2F track takes over from the lipsync mid-line)
 *   speak-language-end    { language }
 *   speak-language-error  { language, code, message, status, translated?, supported?, check? }
 */

import { A2FPlayer } from './a2f-player.js';

export const SPEAK_LANGUAGE_PATH = '/api/tts/speak-in-language';
const A2F_PATH = '/api/a2f';

/**
 * How long the audio waits for the Audio2Face track before it starts anyway.
 * The track is sampled at the audio clock, so one that lands later still takes
 * over from that moment; this only decides whether the first syllables get the
 * language's own mouth shapes or the amplitude lipsync. Once the lane has
 * answered no track (down, or its own amplitude fallback), later lines start
 * at once and still ask, so a recovered lane takes over again
 * (docs/multilingual-avatar.md).
 */
export const FACE_WAIT_MS = 1500;

/** The plain sentence each failure shows, by code. The server's own message wins when it has one. */
const FALLBACK_MESSAGES = {
	no_line: 'There is no line to repeat yet. Let the avatar say something first.',
	unsupported_language: 'That language is not available for this avatar.',
	translation_check_failed: 'The translation did not hold up when checked, so the avatar will not say it.',
	speech_unavailable: 'The voice for this language is not answering right now.',
	translation_unavailable: 'Translation is not available on this server.',
	translation_invalid: 'The translation came back unusable.',
	rate_limited: 'Too many lines in a short time. Wait a moment and try again.',
	network: 'Could not reach the server. Check your connection and try again.',
	aborted: 'Stopped.',
};

export class SpeakLanguageError extends Error {
	constructor(code, message, { status = 0, data = {} } = {}) {
		super(message || FALLBACK_MESSAGES[code] || 'Something went wrong.');
		this.name = 'SpeakLanguageError';
		this.code = code;
		this.status = status;
		this.translated = data.translated || null;
		this.supported = data.supported || null;
		this.check = data.check || null;
		this.field = data.field || null;
	}
}

function joinUrl(base, path) {
	return `${String(base || '').replace(/\/+$/, '')}${path}`;
}

async function readError(res) {
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	const code = body?.error || (res.status === 429 ? 'rate_limited' : 'network');
	return new SpeakLanguageError(code, body?.error_description, { status: res.status, data: body || {} });
}

/**
 * @param {{ apiBase?: string, credentials?: RequestCredentials, fetchImpl?: typeof fetch }} [opts]
 */
export function createSpeakLanguageClient({ apiBase = '', credentials = 'same-origin', fetchImpl } = {}) {
	const doFetch = fetchImpl || ((...a) => fetch(...a));
	let languagesPromise = null;
	let faceRetryAt = 0; // the A2F lane rate-limited this visitor until then

	async function request(path, init) {
		try {
			return await doFetch(joinUrl(apiBase, path), { credentials, ...init });
		} catch (e) {
			if (e?.name === 'AbortError') throw new SpeakLanguageError('aborted');
			throw new SpeakLanguageError('network');
		}
	}

	return {
		/** The probe-confirmed languages: { languages, probedAt, threshold }. Cached; a failure is retried on the next call. */
		languages() {
			if (!languagesPromise) {
				languagesPromise = request(SPEAK_LANGUAGE_PATH, { method: 'GET', headers: { accept: 'application/json' } })
					.then(async (res) => {
						if (!res.ok) throw await readError(res);
						return res.json();
					})
					.catch((e) => {
						languagesPromise = null;
						throw e;
					});
			}
			return languagesPromise;
		},

		/** Translate, check and voice one line. Rejects with SpeakLanguageError. */
		async line({ text, from = 'en', to, voice, keep, signal }) {
			const res = await request(SPEAK_LANGUAGE_PATH, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ text, from, to, voice, keep }),
				signal,
			});
			if (!res.ok) throw await readError(res);
			return res.json();
		},

		/**
		 * The Audio2Face-3D track for this exact audio, or null when the lane has
		 * no real track to give (unconfigured, or it answered its amplitude
		 * fallback, which the element's own lipsync already covers).
		 * `full` keeps the fallback track too, for a clip export that needs some track.
		 */
		async face({ base64, emotionText, signal, full = false }) {
			// A visitor the lane has rate limited gets the lipsync without a
			// request until the limiter's retry-after has passed.
			if (Date.now() < faceRetryAt) return null;
			let res;
			try {
				res = await request(A2F_PATH, {
					method: 'POST',
					headers: { 'content-type': 'application/json', accept: 'application/json' },
					body: JSON.stringify({ audio: base64, format: 'wav', emotionText }),
					signal,
				});
			} catch (e) {
				if (e.code === 'aborted') throw e;
				return null;
			}
			if (res.status === 429) {
				const after = Number(res.headers?.get?.('retry-after'));
				faceRetryAt = Date.now() + (Number.isFinite(after) && after > 0 ? after : 60) * 1000;
				return null;
			}
			if (!res.ok) return null;
			const data = await res.json().catch(() => null);
			const animation = data?.animation;
			if (!animation?.frames?.length) return null;
			if (animation.source === 'fallback' && !full) return null;
			return animation;
		},
	};
}

/** Decode a base64 string to bytes. */
export function base64ToBytes(base64) {
	const bin = atob(base64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/**
 * The confirmed language a caller's code or tag names, or null: the same rule
 * the server applies ("es", "es-MX" and "ES" are Spanish; "ko" and traditional
 * Chinese are not served), so an unconfirmed language is refused before any
 * request.
 */
export function confirmedLanguage(confirmed, input) {
	const key = String(input ?? '').trim().toLowerCase().replace(/_/g, '-');
	if (!key) return null;
	const exact = confirmed.find((l) => l.code === key || l.tag.toLowerCase() === key);
	if (exact) return exact;
	if (/^zh-(tw|hk|mo|hant)/.test(key)) return null;
	const primary = key.split('-')[0];
	return confirmed.find((l) => l.code === primary) || null;
}

/**
 * Pick the languages a switcher lists: the probe-confirmed set, narrowed to
 * the codes an attribute names ("es, fr, ja"), in the attribute's order. An
 * empty value, "auto" or "all" lists every confirmed language; a code that is
 * not confirmed is left out, never shown as a dead button.
 */
export function pickLanguages(confirmed, attr) {
	const value = String(attr ?? '').trim().toLowerCase();
	if (!value || value === 'auto' || value === 'all' || value === 'true') return confirmed.slice();
	const byKey = new Map();
	for (const l of confirmed) {
		byKey.set(l.code.toLowerCase(), l);
		byKey.set(l.tag.toLowerCase(), l);
	}
	const out = [];
	for (const raw of value.split(/[\s,]+/)) {
		const hit = byKey.get(raw) || byKey.get(raw.split(/[-_]/)[0]);
		if (hit && !out.includes(hit)) out.push(hit);
	}
	return out;
}

/**
 * Plays answers on one <agent-3d> element.
 */
export class LanguageVoice {
	/**
	 * @param {EventTarget & { speakAudio?: Function, _viewer?: any, _apiBase?: Function, _apiCredentials?: Function }} el
	 *   An <agent-3d>, or any element a surface with its own audio path listens on.
	 * @param {{ client?: ReturnType<typeof createSpeakLanguageClient>, play?: (audio: HTMLAudioElement) => Promise<void> }} [opts]
	 *   `play` plays the clip through that surface's mouth and resolves when it
	 *   ends; the default is the element's speakAudio().
	 */
	constructor(el, { client, play } = {}) {
		this.el = el;
		this.client =
			client ||
			createSpeakLanguageClient({
				apiBase: el._apiBase?.() || '',
				credentials: el._apiCredentials?.() || 'same-origin',
			});
		this._play = play || ((audio) => this.el.speakAudio(audio));
		this.player = new A2FPlayer();
		this.lastLine = null; // { text, from }
		this.speaking = null; // language code while a line plays
		this._answers = new Map(); // `${from}|${to}|${text}` -> answer
		this._tracks = new Map(); // answer key -> Promise<track|null>
		this._root = null;
		this._audio = null;
		this._faceActive = false;
		this._faceReported = false;
		this._a2fReported = false;
		this.faceLaneDown = false; // the last A2F answer was no track
		this._abort = null;
		this._tick = () => this._onFrame();
	}

	/** Remember the line the avatar last said, so a language button can repeat it. */
	setLastLine(text, from = 'en') {
		const t = String(text ?? '').trim();
		if (!t) return;
		this.lastLine = { text: t, from };
		this.el.dispatchEvent(new CustomEvent('speak-language-line', { detail: { text: t, from }, bubbles: true, composed: true }));
	}

	_emit(type, detail) {
		this.el.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
	}

	_bindRoot() {
		const root = this.el._viewer?.content || null;
		if (root && root !== this._root) {
			this._root = root;
			this.player.attach(root);
		}
		const hooks = this.el._viewer?._afterAnimateHooks;
		if (hooks) {
			// Last in the list, after the avatar's own per-frame update, so the
			// A2F weights are what the frame shows.
			const at = hooks.indexOf(this._tick);
			if (at !== -1) hooks.splice(at, 1);
			hooks.push(this._tick);
		}
	}

	_onFrame() {
		const audio = this._audio;
		if (!audio || audio.paused || audio.ended || !this._faceActive) return;
		this.player.update(audio.currentTime);
		if (!this._a2fReported && audio.currentTime > 0) {
			// The first A2F frame. When the lipsync already moved the mouth (the
			// track landed after the audio started), this is the hand-over.
			const handover = this._faceReported;
			this._faceReported = true;
			this._a2fReported = true;
			this._emit('speak-language-face', { language: this.speaking, ms: Math.round(performance.now() - this._t0), source: 'a2f', ...(handover ? { handover: true } : {}) });
		}
	}

	/**
	 * Refuse a language the live probe did not confirm, from the cached list,
	 * without a request. When the list itself cannot load, the server decides.
	 */
	async _refuseUnconfirmed(language) {
		let list;
		try {
			list = (await this.client.languages()).languages;
		} catch {
			return;
		}
		if (!Array.isArray(list) || confirmedLanguage(list, language)) return;
		const names = list.map((l) => `${l.english} (${l.code})`).join(', ');
		throw new SpeakLanguageError('unsupported_language', `The avatar cannot speak "${language}". Supported languages: ${names}.`, {
			status: 400,
			data: { field: 'to', supported: list },
		});
	}

	/** Fetch (or reuse) the checked, voiced answer for a line. */
	async answer({ text, from, to, voice, keep, signal }) {
		const key = `${from}|${to}|${voice || ''}|${text}`;
		if (this._answers.has(key)) return { ...this._answers.get(key), cached: true };
		const out = await this.client.line({ text, from, to, voice, keep, signal });
		this._answers.set(key, out);
		return out;
	}

	/** The A2F track for an answer, fetched once per answer. */
	track(answer, { full = false } = {}) {
		const key = `${full ? 'full' : 'live'}|${answer.target.code}|${answer.voice}|${answer.target.text}`;
		if (!this._tracks.has(key)) {
			const p = this.client.face({ base64: answer.audio.base64, emotionText: answer.source?.text, full }).catch(() => null);
			this._tracks.set(key, p);
		}
		return this._tracks.get(key);
	}

	/** Stop the line that is playing, if any. */
	stop() {
		this._abort?.abort();
		this._abort = null;
		this._endPlayback();
	}

	_endPlayback() {
		if (this._audio) {
			try {
				this._audio.pause();
			} catch {}
			URL.revokeObjectURL(this._audio.src);
		}
		this._audio = null;
		this._faceActive = false;
		this.player.reset();
	}

	/**
	 * Say `text` (default: the last line) in `language`.
	 * @returns {Promise<object>} the server's answer (target text, voice, check, timings)
	 */
	async speakIn(language, text, { from, voice, keep } = {}) {
		const line = text != null && String(text).trim() ? { text: String(text).trim(), from: from || this.lastLine?.from || 'en' } : this.lastLine;
		if (!line) {
			const err = new SpeakLanguageError('no_line');
			this._emit('speak-language-error', { language, code: err.code, message: err.message, status: 0 });
			throw err;
		}
		if (text != null && String(text).trim()) this.setLastLine(line.text, line.from);

		this.stop();
		const abort = new AbortController();
		this._abort = abort;
		this._t0 = performance.now();
		this._emit('speak-language-start', { language, text: line.text });

		let answer;
		try {
			await this._refuseUnconfirmed(language);
			answer = await this.answer({ text: line.text, from: line.from, to: language, voice, keep, signal: abort.signal });
		} catch (e) {
			const err = e instanceof SpeakLanguageError ? e : new SpeakLanguageError('network');
			if (err.code !== 'aborted') {
				this._emit('speak-language-error', {
					language,
					code: err.code,
					message: err.message,
					status: err.status,
					translated: err.translated,
					supported: err.supported,
					check: err.check,
					field: err.field,
				});
			}
			throw err;
		}
		if (abort.signal.aborted) throw new SpeakLanguageError('aborted');

		this._bindRoot();
		const coverage = this.player.hasCoverage();
		const trackPromise = coverage
			? this.track(answer).then((track) => {
					this.faceLaneDown = !track;
					return track;
				})
			: Promise.resolve(null);
		let budget;
		const early = await Promise.race([
			trackPromise,
			new Promise((resolve) => {
				budget = setTimeout(() => resolve(undefined), coverage && this.faceLaneDown ? 0 : FACE_WAIT_MS);
			}),
		]);
		clearTimeout(budget);
		if (abort.signal.aborted) throw new SpeakLanguageError('aborted');

		const bytes = base64ToBytes(answer.audio.base64);
		const audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: answer.audio.contentType || 'audio/wav' })));
		this._audio = audio;
		this._faceReported = false;
		this._a2fReported = false;
		this._faceActive = false;
		this.speaking = answer.target.code;

		// speakAudio() connects the amplitude lipsync, so the mouth moves from the
		// first sample. An A2F track, when the lane answers one, takes over from
		// the language's own audio; one that lands after playback started is
		// reported again as the hand-over.
		const reportLipsync = () => {
			if (this._faceReported || this._audio !== audio || audio.paused) return;
			this._faceReported = true;
			this._emit('speak-language-face', { language: answer.target.code, ms: Math.round(performance.now() - this._t0), source: 'lipsync' });
		};
		const startFace = (track) => {
			if (this._audio !== audio) return;
			if (!track) {
				reportLipsync();
				return;
			}
			this.player.setTrack(track);
			this._faceActive = true;
		};
		if (early) startFace(early);
		else if (early === undefined) trackPromise.then(startFace);

		audio.addEventListener(
			'playing',
			() => {
				const ms = Math.round(performance.now() - this._t0);
				this._emit('speak-language-audio', {
					language: answer.target.code,
					ms,
					cached: !!answer.cached,
					text: answer.target.text,
					native: answer.target.native,
					voice: answer.voice,
					timings: answer.timings,
				});
				if (!this._faceActive) reportLipsync();
			},
			{ once: true },
		);

		try {
			// A newer line pauses this one, and a paused clip never ends, so the
			// abort settles the wait instead.
			await Promise.race([
				this._play(audio),
				new Promise((resolve) => abort.signal.addEventListener('abort', resolve, { once: true })),
			]);
		} finally {
			if (this._audio === audio) {
				this._endPlayback();
				this.speaking = null;
				this._emit('speak-language-end', { language: answer.target.code });
			}
		}
		return answer;
	}

	dispose() {
		this.stop();
		const hooks = this.el._viewer?._afterAnimateHooks;
		const at = hooks ? hooks.indexOf(this._tick) : -1;
		if (at !== -1) hooks.splice(at, 1);
		this.player.dispose();
		this._root = null;
	}
}

const SWITCHER_STYLE = `
	:host { all: initial; }
	.sl { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 15;
		display: flex; flex-direction: column; align-items: center; gap: 6px; max-width: calc(100% - 24px);
		font: 13px/1.4 -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; color: #eef1f6; pointer-events: none; }
	.sl > * { pointer-events: auto; }
	.row { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; padding: 4px;
		background: rgba(10, 12, 16, 0.72); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
		border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 999px; }
	.label { padding: 0 6px 0 8px; align-self: center; color: #9aa3b2; font-size: 11px; letter-spacing: 0.04em; }
	button { all: unset; box-sizing: border-box; cursor: pointer; padding: 5px 11px; border-radius: 999px;
		color: #dfe5ee; font-size: 12.5px; line-height: 1.3; display: inline-flex; align-items: center; gap: 6px;
		transition: background-color 120ms ease, color 120ms ease, transform 80ms ease; }
	button:hover:not([aria-disabled="true"]) { background: rgba(255, 255, 255, 0.1); color: #fff; }
	button:active:not([aria-disabled="true"]) { transform: translateY(1px); background: rgba(255, 255, 255, 0.16); }
	button:focus-visible { outline: 2px solid #7cc4ff; outline-offset: 1px; }
	button[aria-pressed="true"] { background: #e9f3ff; color: #0b1a2c; }
	button[aria-pressed="true"]:hover { background: #fff; color: #0b1a2c; }
	button[aria-disabled="true"] { cursor: not-allowed; opacity: 0.45; }
	button[aria-busy="true"]::after { content: ""; width: 10px; height: 10px; border-radius: 50%;
		border: 2px solid currentColor; border-right-color: transparent; animation: sl-spin 0.7s linear infinite; }
	@keyframes sl-spin { to { transform: rotate(360deg); } }
	@media (prefers-reduced-motion: reduce) { button[aria-busy="true"]::after { animation-duration: 2.4s; } button { transition: none; } }
	.status { max-width: 520px; padding: 6px 12px; border-radius: 12px; background: rgba(10, 12, 16, 0.78);
		border: 1px solid rgba(255, 255, 255, 0.1); text-align: center; }
	.status[hidden] { display: none; }
	.status.caption { font-size: 14px; color: #fff; }
	.status.error { border-color: rgba(255, 138, 128, 0.5); color: #ffd9d4; }
	.status .detail { display: block; margin-top: 2px; color: #b8c0cc; font-size: 12px; }
	.status .act { all: unset; cursor: pointer; margin-left: 8px; text-decoration: underline; color: #9fd0ff; }
	.status .act:hover { color: #fff; }
	.status .act:focus-visible { outline: 2px solid #7cc4ff; outline-offset: 2px; border-radius: 4px; }
`;

/**
 * Draw the language switcher into `host` (a positioned container over the
 * avatar) and wire it to `voice` (a LanguageVoice).
 *
 * @param {HTMLElement} host
 * @param {LanguageVoice} voice
 * @param {{ attr?: string }} [opts]
 * @returns {{ destroy(): void, refresh(attr?: string): Promise<void>, showError(err: SpeakLanguageError, language: string): void }}
 */
export function mountLanguageSwitcher(host, voice, { attr = '' } = {}) {
	const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
	shadow.innerHTML = '';
	const style = document.createElement('style');
	style.textContent = SWITCHER_STYLE;
	const wrap = document.createElement('div');
	wrap.className = 'sl';
	wrap.part = 'speak-languages';
	const row = document.createElement('div');
	row.className = 'row';
	row.setAttribute('role', 'toolbar');
	row.setAttribute('aria-label', 'Repeat the last line in another language');
	const status = document.createElement('div');
	status.className = 'status';
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');
	status.hidden = true;
	wrap.append(row, status);
	shadow.append(style, wrap);

	let languages = [];
	let buttons = [];
	let pending = null;
	let destroyed = false;

	const setStatus = (kind, text, { detail = '', lang = '', action = null } = {}) => {
		status.className = `status ${kind}`;
		status.replaceChildren();
		if (!text) {
			status.hidden = true;
			return;
		}
		const main = document.createElement('span');
		main.textContent = text;
		if (lang) main.lang = lang;
		status.append(main);
		if (action) {
			const b = document.createElement('button');
			b.className = 'act';
			b.type = 'button';
			b.textContent = action.label;
			b.addEventListener('click', action.run);
			status.append(b);
		}
		if (detail) {
			const d = document.createElement('span');
			d.className = 'detail';
			d.textContent = detail;
			status.append(d);
		}
		status.hidden = false;
	};

	const syncDisabled = () => {
		const noLine = !voice.lastLine;
		for (const b of buttons) {
			b.setAttribute('aria-disabled', noLine ? 'true' : 'false');
			b.title = noLine ? FALLBACK_MESSAGES.no_line : `Say the last line in ${b.dataset.english}`;
		}
	};

	const focusAt = (i) => {
		const n = buttons.length;
		if (!n) return;
		const k = ((i % n) + n) % n;
		buttons.forEach((b, j) => (b.tabIndex = j === k ? 0 : -1));
		buttons[k].focus();
	};

	const pick = async (code) => {
		const btn = buttons.find((b) => b.dataset.lang === code);
		if (!voice.lastLine) {
			setStatus('error', FALLBACK_MESSAGES.no_line);
			return;
		}
		buttons.forEach((b) => {
			b.removeAttribute('aria-busy');
			b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
		});
		btn?.setAttribute('aria-busy', 'true');
		pending = code;
		setStatus('', '');
		try {
			await voice.speakIn(code);
		} catch (e) {
			if (pending === code && e?.code !== 'aborted') showError(e, code);
		} finally {
			if (pending === code) {
				btn?.removeAttribute('aria-busy');
				pending = null;
			}
		}
	};

	const showError = (err, language) => {
		const entry = languages.find((l) => l.code === language);
		const name = entry ? entry.english : String(language || '');
		const retry = { label: 'Try again', run: () => pick(language) };
		switch (err.code) {
			case 'unsupported_language': {
				if (err.field === 'from') {
					setStatus('error', 'Lines in this conversation language cannot be repeated in another one yet.', {
						detail: `Repeating works from: ${languages.map((l) => l.native).join(', ')}.`,
					});
					break;
				}
				const list = (err.supported || languages).map((l) => l.native).join(', ');
				setStatus('error', `${name || 'That language'} is not available.`, { detail: list ? `Choose one of: ${list}.` : '' });
				break;
			}
			case 'translation_check_failed':
				setStatus('error', `The ${name} translation did not hold up when checked, so the avatar will not say it.`, {
					detail: err.check?.backTranslation ? `It read back as: "${err.check.backTranslation}"` : 'Try rewording the line.',
					action: retry,
				});
				break;
			case 'speech_unavailable':
				setStatus('error', err.translated?.text || err.message, {
					lang: entry?.tag || '',
					detail: `The ${name} voice is not answering right now, so here is the line as text.`,
					action: retry,
				});
				break;
			case 'rate_limited':
			case 'network':
			case 'translation_invalid':
				setStatus('error', err.message, { action: retry });
				break;
			default:
				setStatus('error', err.message);
		}
		buttons.forEach((b) => b.dataset.lang === language && b.setAttribute('aria-pressed', 'false'));
	};

	const onKey = (e) => {
		const i = buttons.indexOf(shadow.activeElement);
		if (i === -1) return;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
			e.preventDefault();
			focusAt(i + 1);
		} else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
			e.preventDefault();
			focusAt(i - 1);
		} else if (e.key === 'Home') {
			e.preventDefault();
			focusAt(0);
		} else if (e.key === 'End') {
			e.preventDefault();
			focusAt(buttons.length - 1);
		}
	};
	row.addEventListener('keydown', onKey);

	const onAudio = (e) => setStatus('caption', e.detail.text, { lang: languages.find((l) => l.code === e.detail.language)?.tag || '' });
	const onEnd = () => {
		if (status.classList.contains('caption')) setStatus('', '');
		buttons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
	};
	const onLine = () => syncDisabled();
	const onError = (e) => {
		// Errors raised by a direct speakIn() call (not a button) still get their state.
		if (pending == null && e.detail?.code && e.detail.code !== 'aborted') {
			showError(Object.assign(new SpeakLanguageError(e.detail.code, e.detail.message), e.detail), e.detail.language);
		}
	};
	voice.el.addEventListener('speak-language-audio', onAudio);
	voice.el.addEventListener('speak-language-end', onEnd);
	voice.el.addEventListener('speak-language-line', onLine);
	voice.el.addEventListener('speak-language-error', onError);

	async function refresh(nextAttr = attr) {
		attr = nextAttr;
		row.replaceChildren();
		const label = document.createElement('span');
		label.className = 'label';
		label.textContent = 'Say it in';
		row.append(label);
		setStatus('caption', 'Loading languages…');
		let data;
		try {
			data = await voice.client.languages();
		} catch (e) {
			if (destroyed) return;
			setStatus('error', 'The language list could not load.', { action: { label: 'Try again', run: () => refresh() } });
			return;
		}
		if (destroyed) return;
		languages = pickLanguages(data.languages || [], attr);
		buttons = languages.map((l, i) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.textContent = l.native;
			b.lang = l.tag;
			b.dataset.lang = l.code;
			b.dataset.english = l.english;
			b.setAttribute('aria-label', `${l.native} (${l.english})`);
			b.setAttribute('aria-pressed', 'false');
			b.tabIndex = i === 0 ? 0 : -1;
			b.addEventListener('click', () => pick(l.code));
			row.append(b);
			return b;
		});
		syncDisabled();
		if (!languages.length) {
			setStatus('error', 'None of the languages this avatar asks for are available.', {
				detail: `Available: ${(data.languages || []).map((l) => l.native).join(', ')}.`,
			});
		} else {
			setStatus('', '');
		}
	}

	refresh(attr);

	return {
		refresh,
		showError,
		destroy() {
			destroyed = true;
			row.removeEventListener('keydown', onKey);
			voice.el.removeEventListener('speak-language-audio', onAudio);
			voice.el.removeEventListener('speak-language-end', onEnd);
			voice.el.removeEventListener('speak-language-line', onLine);
			voice.el.removeEventListener('speak-language-error', onError);
			shadow.innerHTML = '';
		},
	};
}
