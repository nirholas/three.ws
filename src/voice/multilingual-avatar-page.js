// /demos/multilingual-avatar: one avatar, one editable line, a button per
// probe-confirmed language, a caption with the translated line, and an export
// that renders one clip per language through the clip renderer.
// docs/multilingual-avatar.md.
//
// Speaking goes through the element's own speakIn(), the same method any page
// embedding <agent-3d> calls, so this page exercises the public API and its
// events rather than a private path.

import '../element.js';
import { createSpeakLanguageClient, base64ToBytes, SpeakLanguageError } from './speak-in-language.js';

const $ = (sel) => document.querySelector(sel);

const el = $('agent-3d');
const lineEl = $('[data-line]');
const countEl = $('[data-count]');
const fromEl = $('[data-from]');
const langsEl = $('[data-langs]');
const noticeEl = $('[data-notice]');
const saidEl = $('[data-said]');
const metaEl = $('[data-meta]');
const faceEl = $('[data-face]');
const loadingEl = $('[data-viewer-loading]');
const exportBtn = $('[data-export]');
const exportHint = $('[data-export-hint]');
const exportList = $('[data-export-list]');

const client = createSpeakLanguageClient({ credentials: 'same-origin' });
const MAX_LINE = 500;

let languages = [];
let threshold = null;
let lastRequest = null; // { code, text, from } for Retry
let exporting = null; // AbortController while an export runs

function byCode(code) {
	return languages.find((l) => l.code === code) || null;
}

function make(tag, attrs = {}, text) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k === 'className') node.className = v;
		else if (k === 'dataset') Object.assign(node.dataset, v);
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	if (text != null) node.textContent = text;
	return node;
}

// ── Line ──────────────────────────────────────────────────────────────────────

function currentLine() {
	return lineEl.value.trim();
}

function syncLine() {
	const len = lineEl.value.length;
	countEl.textContent = `${len} / ${MAX_LINE}`;
	const empty = !currentLine();
	for (const b of langsEl.querySelectorAll('[data-lang-button]')) {
		b.disabled = empty;
		b.title = empty ? 'Type a line first' : '';
	}
	syncExport();
}

lineEl.addEventListener('input', syncLine);

// ── Avatar ────────────────────────────────────────────────────────────────────

function avatarReady() {
	loadingEl.hidden = true;
	el.setAttribute('data-ready', '');
}

el.addEventListener('agent:ready', avatarReady, { once: true });
el.addEventListener(
	'agent:error',
	(e) => {
		loadingEl.querySelector('span').textContent = `The avatar could not load: ${e.detail?.error?.message || 'unknown error'}. Reload the page to try again.`;
		loadingEl.querySelector('.spinner')?.remove();
	},
	{ once: true },
);

// ── Languages ─────────────────────────────────────────────────────────────────

function renderLanguageError(err) {
	langsEl.setAttribute('aria-busy', 'false');
	langsEl.replaceChildren();
	const box = make('div', { className: 'notice error', role: 'alert' });
	box.append(make('span', {}, `The language list could not load. ${err.message}`));
	const actions = make('div', { className: 'actions' });
	const retry = make('button', { type: 'button', className: 'btn small' }, 'Try again');
	retry.addEventListener('click', loadLanguages);
	actions.append(retry);
	box.append(actions);
	langsEl.append(box);
}

function renderLanguages() {
	langsEl.setAttribute('aria-busy', 'false');
	langsEl.replaceChildren();
	if (!languages.length) {
		langsEl.append(make('div', { className: 'notice warn' }, 'No language is confirmed on the speech model right now, so there is nothing to switch to. Check back later.'));
		return;
	}
	for (const l of languages) {
		const b = make('button', {
			type: 'button',
			className: 'lang',
			lang: l.tag,
			'aria-pressed': 'false',
			'aria-label': `${l.native} (${l.english})`,
			dataset: { langButton: l.code },
		});
		b.append(make('span', { className: 'native' }, l.native), make('span', { className: 'english', lang: 'en' }, l.english));
		b.addEventListener('click', () => speak(l.code));
		langsEl.append(b);
	}
	langsEl.addEventListener('keydown', onLangKey);

	fromEl.replaceChildren();
	for (const l of languages) {
		const o = make('option', { value: l.code, lang: l.tag }, `${l.native} (${l.english})`);
		if (l.code === 'en') o.selected = true;
		fromEl.append(o);
	}
	fromEl.disabled = false;
	syncLine();
}

// Arrow keys move between language buttons; Tab still leaves the group.
function onLangKey(e) {
	const buttons = [...langsEl.querySelectorAll('[data-lang-button]')];
	const i = buttons.indexOf(document.activeElement);
	if (i < 0) return;
	let next = null;
	if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = buttons[(i + 1) % buttons.length];
	else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = buttons[(i - 1 + buttons.length) % buttons.length];
	else if (e.key === 'Home') next = buttons[0];
	else if (e.key === 'End') next = buttons[buttons.length - 1];
	if (!next) return;
	e.preventDefault();
	next.focus();
}

async function loadLanguages() {
	langsEl.setAttribute('aria-busy', 'true');
	langsEl.replaceChildren(...Array.from({ length: 5 }, () => make('div', { className: 'skeleton', 'aria-hidden': 'true' })), make('span', { className: 'sr-only' }, 'Loading the languages'));
	try {
		const data = await client.languages();
		languages = data.languages || [];
		threshold = data.threshold ?? null;
		renderLanguages();
	} catch (err) {
		renderLanguageError(err);
	}
}

// ── Speaking ──────────────────────────────────────────────────────────────────

function setBusy(code) {
	for (const b of langsEl.querySelectorAll('[data-lang-button]')) {
		const on = b.dataset.langButton === code;
		b.setAttribute('aria-busy', on ? 'true' : 'false');
	}
}

function setPressed(code) {
	for (const b of langsEl.querySelectorAll('[data-lang-button]')) {
		b.setAttribute('aria-pressed', b.dataset.langButton === code ? 'true' : 'false');
	}
}

function hideNotice() {
	noticeEl.hidden = true;
	noticeEl.replaceChildren();
}

function showNotice(kind, message, { detail, detailLang, retry } = {}) {
	noticeEl.className = `notice ${kind}`;
	noticeEl.replaceChildren(make('span', {}, message));
	if (detail) noticeEl.append(make('div', { className: 'detail', lang: detailLang || null }, detail));
	if (retry) {
		const actions = make('div', { className: 'actions' });
		const b = make('button', { type: 'button', className: 'btn small' }, 'Try again');
		b.addEventListener('click', retry);
		actions.append(b);
		noticeEl.append(actions);
	}
	noticeEl.hidden = false;
}

function showSpeakError(detail) {
	const target = byCode(detail.language);
	const name = target ? target.english : detail.language;
	const retry = lastRequest ? () => speak(lastRequest.code) : null;
	switch (detail.code) {
		case 'unsupported_language': {
			const list = (detail.supported || languages).map((l) => l.english).join(', ');
			const which = detail.field === 'from' ? 'The language the line is written in' : `${name}`;
			showNotice('warn', `${which} is not one the avatar can speak yet.`, { detail: list ? `Supported: ${list}.` : null });
			break;
		}
		case 'translation_check_failed': {
			const c = detail.check || {};
			const score = typeof c.score === 'number' ? ` It scored ${c.score.toFixed(1)} against a pass mark of ${c.threshold ?? threshold}.` : '';
			showNotice('warn', `The ${name} translation did not hold up when translated back, so the avatar did not say it.${score}`, {
				detail: c.backTranslation ? `Back-translation: "${c.backTranslation}"` : null,
				retry,
			});
			break;
		}
		case 'speech_unavailable': {
			const t = detail.translated;
			showNotice('error', `The ${name} voice could not speak right now. Here is the checked translation:`, {
				detail: t?.text || null,
				detailLang: target?.tag,
				retry,
			});
			if (t?.text) {
				saidEl.textContent = t.text;
				saidEl.lang = target?.tag || '';
				saidEl.classList.remove('empty');
				metaEl.replaceChildren(make('span', {}, 'Text only: the voice lane did not answer'));
			}
			break;
		}
		case 'rate_limited':
			showNotice('warn', detail.message || 'You have repeated a lot of lines this hour. Try again shortly.', { retry });
			break;
		case 'no_line':
			showNotice('warn', 'Type a line first, then pick a language.');
			lineEl.focus();
			break;
		default:
			showNotice('error', detail.message || 'Something went wrong. Try again.', { retry });
	}
}

function meta(parts) {
	metaEl.replaceChildren();
	for (const [label, value] of parts) {
		if (value == null || value === '') continue;
		const s = make('span');
		s.append(`${label} `, make('b', {}, String(value)));
		metaEl.append(s);
	}
}

el.addEventListener('speak-language-start', (e) => {
	hideNotice();
	setBusy(e.detail.language);
	setPressed(e.detail.language);
	faceEl.hidden = true;
});

el.addEventListener('speak-language-audio', (e) => {
	const d = e.detail;
	const target = byCode(d.language);
	saidEl.textContent = d.text;
	saidEl.lang = target?.tag || '';
	saidEl.classList.remove('empty');
	meta([
		['Voice', d.voice],
		['First audio', `${d.ms} ms`],
		['Server', d.timings ? `${d.timings.totalMs} ms` : null],
		[d.cached ? 'Cached' : '', d.cached ? 'yes' : null],
	]);
});

el.addEventListener('speak-language-face', (e) => {
	const d = e.detail;
	const name = make('b', {}, d.source === 'a2f' ? 'Audio2Face-3D' : 'amplitude lipsync');
	if (d.handover) faceEl.replaceChildren('Face: ', name, ` took over at ${d.ms} ms`);
	else faceEl.replaceChildren('Face: ', name, ` from the first frame at ${d.ms} ms`);
	faceEl.hidden = false;
});

el.addEventListener('speak-language-end', () => setBusy(null));

el.addEventListener('speak-language-error', (e) => {
	setBusy(null);
	showSpeakError(e.detail);
});

async function speak(code) {
	const text = currentLine();
	const from = fromEl.value || 'en';
	lastRequest = { code, text, from };
	try {
		const answer = await el.speakIn(code, text, { from, keep: ['three.ws'] });
		if (answer?.check && typeof answer.check.score === 'number') {
			const s = make('span');
			s.append('Check ', make('b', {}, `${answer.check.score.toFixed(1)} / ${answer.check.threshold ?? threshold}`));
			metaEl.append(s);
		}
	} catch (err) {
		// The element already dispatched speak-language-error; the listener above
		// drew the state. Only a failure before the element could do so lands here.
		if (!(err instanceof SpeakLanguageError) && err?.code == null) {
			setBusy(null);
			showNotice('error', `The avatar could not speak: ${err?.message || 'unknown error'}.`, { retry: () => speak(code) });
		}
	}
}

// ── Export all languages ──────────────────────────────────────────────────────

let renderer = null;
let support = null;

async function loadRenderer() {
	if (!renderer) renderer = await import('../clip/clip-renderer.js');
	return renderer;
}

function syncExport() {
	if (exporting) return;
	const ready = support?.ok && languages.length && currentLine();
	exportBtn.disabled = !ready;
}

async function checkSupport() {
	try {
		const r = await loadRenderer();
		support = await r.clipSupport();
	} catch {
		support = { ok: false, reason: 'load' };
	}
	if (!support.ok) {
		const why = {
			webcodecs: 'This browser cannot encode video (no WebCodecs). Use a current Chrome, Edge or Safari to export clips.',
			'video-codec': 'This browser has no video encoder that can write an MP4 at clip size.',
			'audio-codec': 'This browser has no audio encoder that can write an MP4 soundtrack.',
			load: 'The clip renderer could not load. Reload the page to try again.',
		};
		exportHint.textContent = why[support.reason] || 'This browser cannot export clips.';
	}
	syncExport();
}

function fileSize(bytes) {
	return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} kB`;
}

async function exportAll() {
	if (exporting) {
		exporting.abort();
		return;
	}
	const text = currentLine();
	const from = fromEl.value || 'en';
	if (!text) return;
	const { renderClip, decodeAudio } = await loadRenderer();
	exporting = new AbortController();
	const { signal } = exporting;
	for (const a of exportList.querySelectorAll('a[href^="blob:"]')) URL.revokeObjectURL(a.href);
	exportList.replaceChildren();
	exportBtn.textContent = 'Cancel export';
	exportBtn.disabled = false;
	const glbUrl = new URL(el.getAttribute('src'), location.href).href;

	for (const l of languages) {
		if (signal.aborted) break;
		const row = make('li');
		const label = make('span');
		label.append(make('b', { lang: l.tag }, l.native), ` · `);
		const state = make('span', {}, 'Translating');
		label.append(state);
		const right = make('span');
		row.append(label, right);
		exportList.append(row);
		try {
			const answer = await client.line({ text, from, to: l.code, keep: ['three.ws'], signal });
			state.textContent = 'Animating the face';
			const track = await client.face({ base64: answer.audio.base64, emotionText: text, signal, full: true });
			if (!track) throw new Error('The face lane did not answer a track for this line.');
			state.textContent = 'Rendering';
			const speech = await decodeAudio(base64ToBytes(answer.audio.base64).buffer);
			const result = await renderClip({
				glbUrl,
				speech,
				track,
				captionText: answer.target.text,
				signal,
				onProgress: (p) => {
					state.textContent = p.total ? `Rendering ${Math.round((100 * p.done) / p.total)}%` : `Rendering (${p.stage})`;
				},
			});
			const url = URL.createObjectURL(result.blob);
			const ext = /webm/.test(result.mimeType) ? 'webm' : 'mp4';
			state.textContent = `${result.durationSec.toFixed(1)} s, ${fileSize(result.blob.size)}`;
			right.append(make('a', { href: url, download: `three-ws-${l.code}.${ext}` }, 'Download'));
		} catch (err) {
			if (signal.aborted || err?.code === 'aborted') {
				state.textContent = 'Cancelled';
				break;
			}
			row.classList.add('fail');
			state.textContent = err?.message || 'Failed';
		}
	}
	exporting = null;
	exportBtn.textContent = 'Export all languages';
	syncExport();
}

exportBtn.addEventListener('click', exportAll);

// ── Boot ──────────────────────────────────────────────────────────────────────

syncLine();
loadLanguages().then(syncExport);
checkSupport();
