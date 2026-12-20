// Grok Voice tour guide on /anatomy: talk to Grok while it walks you through
// the machine.
//
// Grok speaks over the realtime socket (src/voice/grok-realtime.js), narrates
// each tour step, answers questions out loud (the visitor can interrupt at
// any point) and drives the page with three function tools: go_to_step moves
// the tour, show_parts frames parts on the model, end_tour closes the card.
// The instructions and tools are in src/anatomy/voice-guide-session.js.
//
// Which key pays, in order:
//   1. The visitor's own xAI key (the one /anatomy and /video-to-motion
//      already store, src/anatomy/grok.js). The browser mints the session's
//      short-lived secret at api.x.ai itself, so the key never reaches
//      three.ws.
//   2. three.ws's anatomy key, for a visitor who skips that: POST /api/anatomy
//      { action:'voice', id } mints it (saved machines only, rate limited, a
//      session ends after max_minutes).
//
// createVoiceGuide({ getApp, getDesign, anchor }) returns { start, stop,
// onStep, dispose, active }. The page passes start to the explorer as its
// guide button and onStep as its step hook.

import { GrokRealtime, GrokVoiceClientError } from '../voice/grok-realtime.js';
import { GROK_VOICE_MODEL, GROK_VOICE_PRICE_PER_MINUTE, GROK_VOICE_REALTIME_URL } from '../../api/_lib/chat-models.js';
import { XAI_BASE, forgetKey, loadKey, normalizeKey, saveKey } from './grok.js';
import { buildGuideSession, stepEventText } from './voice-guide-session.js';

const SECRET_TTL_S = 300;
const STATE_TEXT = {
	idle: 'Muted',
	connecting: 'Connecting to Grok',
	reconnecting: 'Reconnecting',
	listening: 'Listening',
	thinking: 'Thinking',
	speaking: 'Speaking',
	closed: 'Ended',
	error: 'Stopped',
};

function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k === 'html') node.innerHTML = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const c of children.flat()) if (c != null && c !== false) node.append(c);
	return node;
}

const GROK_MARK = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 4l16 16M20 4L4 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const MIC_ON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const MIC_OFF = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M4 4l16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const CLOSE = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/** Mint a realtime session on the visitor's own key, straight at api.x.ai. */
export async function mintOnOwnKey(key, spec, { fetchImpl = fetch } = {}) {
	let res;
	try {
		res = await fetchImpl(`${XAI_BASE}/realtime/client_secrets`, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
			body: JSON.stringify({ expires_after: { seconds: SECRET_TTL_S } }),
		});
	} catch {
		throw new GrokVoiceClientError('unreachable', 'Could not reach xAI. Check your connection and try again.');
	}
	if (res.status === 400 || res.status === 401 || res.status === 403) throw new GrokVoiceClientError('key', 'xAI did not accept that key. Check it at console.x.ai and paste it again.', res.status);
	if (res.status === 402) throw new GrokVoiceClientError('credits', 'Your xAI account is out of credits. Add some at console.x.ai, or use the free guide.', 402);
	if (res.status === 429) throw new GrokVoiceClientError('rate_limited', 'xAI is rate limiting your key. Wait a minute and try again.', 429);
	if (!res.ok) throw new GrokVoiceClientError('failed', `xAI did not start the voice session (${res.status}). Try again.`, res.status);
	const body = await res.json().catch(() => null);
	if (!body?.value || !Number(body.expires_at)) throw new GrokVoiceClientError('failed', 'xAI answered without a voice session. Try again.');
	return {
		client_secret: body.value,
		expires_at: Number(body.expires_at),
		ws_url: `${GROK_VOICE_REALTIME_URL}?model=${encodeURIComponent(GROK_VOICE_MODEL)}`,
		model: GROK_VOICE_MODEL,
		max_minutes: null,
		session: buildGuideSession(spec),
	};
}

/** Mint on three.ws's anatomy key (the backup for a visitor with no key). */
export async function mintOnPlatform(designId, { fetchImpl = fetch } = {}) {
	let res;
	try {
		res = await fetchImpl('/api/anatomy', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ action: 'voice', id: designId }),
		});
	} catch {
		throw new GrokVoiceClientError('unreachable', 'Could not reach three.ws. Check your connection and try again.');
	}
	const body = await res.json().catch(() => null);
	if (!res.ok) throw new GrokVoiceClientError(body?.error || `http_${res.status}`, body?.message || `The free guide did not start (${res.status}).`, res.status);
	return body;
}

/** Whether this server can run the guide on its own key. */
export async function platformGuideAvailable({ fetchImpl = fetch } = {}) {
	try {
		const res = await fetchImpl('/api/anatomy?voice=status');
		return res.ok ? Boolean((await res.json())?.platform) : false;
	} catch {
		return false;
	}
}

function micMessage(err) {
	switch (err?.code) {
		case 'permission-denied':
			return 'Grok Voice needs your microphone. Allow it in the address bar, then start again.';
		case 'no-mic':
			return 'No microphone was found. Plug one in, then start again.';
		case 'unsupported':
			return 'This browser cannot capture the microphone. Try Chrome, Edge, Safari or Firefox.';
		default:
			return null;
	}
}

function formatClock(ms) {
	const s = Math.max(0, Math.round(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function createVoiceGuide({ getApp, getDesign }) {
	const panel = el('section', { class: 'anp-voice', 'aria-label': 'Grok voice guide', hidden: true });
	let rt = null;
	let source = null; // 'own' | 'platform'
	let startedAt = 0;
	let maxMs = 0;
	let tick = 0;
	let guideMoving = false;
	let muted = false;
	let platformOk = null;
	let lastLine = { role: null, text: '' };

	const spec = () => getApp()?.spec || getDesign()?.spec || null;

	function mount() {
		const host = getApp()?.root?.querySelector('.anx-stage');
		if (host && panel.parentElement !== host) host.append(panel);
		panel.hidden = false;
	}

	function header(extra = []) {
		return el(
			'div',
			{ class: 'anp-voice__head' },
			el('span', { class: 'anp-voice__title', html: GROK_MARK }, el('span', { text: 'Grok Voice guide' })),
			...extra,
			el('button', { type: 'button', class: 'anp-voice__icon', 'aria-label': 'Close the voice guide', html: CLOSE, onclick: () => stop() }),
		);
	}

	// ── setup: choose a key ─────────────────────────────────────────────────

	async function renderSetup(message = '') {
		mount();
		const design = getDesign();
		const input = el('input', { type: 'password', class: 'anp-voice__key', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste your xAI API key (xai-...)', 'aria-label': 'Your xAI API key' });
		const remember = el('input', { type: 'checkbox' });
		const err = el('p', { class: 'anp-voice__error', role: 'alert', hidden: !message, text: message });
		const own = el('button', {
			type: 'button',
			class: 'anp-btn anp-btn--primary',
			text: 'Start on my key',
			onclick: () => {
				const key = normalizeKey(input.value);
				if (!key) {
					err.hidden = false;
					err.textContent = input.value.trim() ? 'That does not look like an xAI key. It starts with xai-.' : 'Paste your xAI key first, or use the free guide below.';
					input.focus();
					return;
				}
				saveKey(key, remember.checked);
				connect('own');
			},
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				own.click();
			}
		});
		const free = el('button', { type: 'button', class: 'anp-btn', text: 'Use the free guide', hidden: true, onclick: () => connect('platform') });
		const freeNote = el('p', { class: 'anp-voice__fine', hidden: true });
		panel.replaceChildren(
			header(),
			el('p', { class: 'anp-voice__lead', text: 'Grok talks you through this machine, moves the tour and shows the parts it mentions. Ask questions out loud and interrupt any time.' }),
			el('div', { class: 'anp-voice__keyrow' }, input, own),
			el('label', { class: 'anp-voice__remember' }, remember, el('span', { text: 'Remember on this device' })),
			el('p', { class: 'anp-voice__fine', html: 'Your key stays in this browser and goes only to api.x.ai. About $0.08 a minute on your account. <a href="https://console.x.ai" target="_blank" rel="noopener">Get a key</a>' }),
			err,
			el('div', { class: 'anp-voice__alt' }, free, freeNote),
		);
		input.focus({ preventScroll: true });
		if (platformOk === null) platformOk = await platformGuideAvailable();
		if (!platformOk) return;
		if (design?.id) {
			free.hidden = false;
			freeNote.hidden = false;
			freeNote.textContent = 'No key? three.ws covers up to 10 minutes.';
		} else {
			freeNote.hidden = false;
			freeNote.textContent = 'The free guide works once this machine is saved. With your own key it works right away.';
		}
	}

	// ── live session ────────────────────────────────────────────────────────

	const statusDot = el('span', { class: 'anp-voice__dot', 'aria-hidden': 'true' });
	const statusText = el('span', { class: 'anp-voice__state', text: '' });
	const meter = el('span', { class: 'anp-voice__meter' });
	const caption = el('p', { class: 'anp-voice__caption', 'aria-live': 'polite' });
	const you = el('p', { class: 'anp-voice__you' });
	const typed = el('input', { type: 'text', class: 'anp-voice__type', maxlength: '400', placeholder: 'Or type a question', 'aria-label': 'Type a question for Grok' });
	const muteBtn = el('button', { type: 'button', class: 'anp-voice__icon anp-voice__mute', 'aria-pressed': 'false', 'aria-label': 'Mute microphone', title: 'Mute microphone', html: MIC_ON });
	const endBtn = el('button', { type: 'button', class: 'anp-btn anp-btn--sm', text: 'End', onclick: () => stop() });
	muteBtn.addEventListener('click', () => setMuted(!muted));
	typed.addEventListener('keydown', (e) => {
		if (e.key !== 'Enter' || !typed.value.trim()) return;
		e.preventDefault();
		if (rt?.sendText(typed.value)) typed.value = '';
	});

	function setMuted(next) {
		muted = next;
		rt?.setMode(muted ? 'ptt' : 'open');
		muteBtn.setAttribute('aria-pressed', String(muted));
		muteBtn.setAttribute('aria-label', muted ? 'Unmute microphone' : 'Mute microphone');
		muteBtn.title = muted ? 'Unmute microphone' : 'Mute microphone';
		muteBtn.innerHTML = muted ? MIC_OFF : MIC_ON;
		panel.classList.toggle('is-muted', muted);
	}

	function renderLive() {
		mount();
		panel.replaceChildren(
			header([el('span', { class: 'anp-voice__status' }, statusDot, statusText)]),
			caption,
			you,
			el('div', { class: 'anp-voice__controls' }, muteBtn, typed, endBtn),
			meter,
		);
	}

	function setState(state) {
		panel.dataset.state = state;
		statusText.textContent = muted && (state === 'idle' || state === 'listening') ? 'Muted' : STATE_TEXT[state] || state;
	}

	function updateMeter() {
		const elapsed = Date.now() - startedAt;
		if (source === 'platform' && maxMs) {
			const left = maxMs - elapsed;
			meter.textContent = `Free guide, ${formatClock(left)} left`;
			if (left <= 0) {
				const keep = 'The free guide ends after 10 minutes. Paste your own xAI key to keep talking.';
				teardown();
				renderSetup(keep);
			}
		} else {
			const usd = (elapsed / 60_000) * GROK_VOICE_PRICE_PER_MINUTE;
			meter.textContent = `Your key, about ${usd < 0.01 ? 'under 1 cent' : `$${usd.toFixed(2)}`}`;
		}
	}

	function onTranscript(e) {
		const { role, text, final, delta } = e.detail || {};
		if (role === 'assistant') {
			if (lastLine.role !== 'assistant' || (final && !delta)) lastLine = { role: 'assistant', text: '' };
			lastLine.text = delta ? lastLine.text + text : text;
			caption.textContent = lastLine.text;
			caption.scrollTop = caption.scrollHeight;
			if (final) lastLine = { role: null, text: '' };
		} else if (role === 'user' && text) {
			you.textContent = `You: ${text}`;
		}
	}

	// The three tools Grok may call (src/anatomy/voice-guide-session.js).
	function runTool(name, args) {
		const app = getApp();
		const s = spec();
		if (!app || !s) return { error: 'The machine is not on screen any more.' };
		if (name === 'go_to_step') {
			const n = Number(args?.step);
			if (!Number.isInteger(n) || n < 1 || n > s.steps.length) return { error: `There is no step ${args?.step}. The tour has ${s.steps.length} steps.` };
			guideMoving = true;
			try {
				app.setStep(n - 1);
			} finally {
				guideMoving = false;
			}
			app.stopNarration();
			const step = s.steps[n - 1];
			return { step: n, of: s.steps.length, title: step.title, text: step.body };
		}
		if (name === 'show_parts') {
			const all = new Map([...s.parts, ...s.effects, ...s.flows].map((x) => [x.id, x]));
			const wanted = Array.isArray(args?.ids) ? args.ids.map(String) : [];
			const ids = wanted.filter((id) => all.has(id));
			const fallback = app.step >= 0 ? s.steps[app.step]?.focus : null;
			app.viewer.setFocus(ids.length ? ids : fallback?.length ? fallback : null);
			return { showing: [...new Set(ids.map((id) => all.get(id).name || id))], unknown: wanted.filter((id) => !all.has(id)) };
		}
		if (name === 'end_tour') {
			guideMoving = true;
			try {
				app.setStep(-1);
			} finally {
				guideMoving = false;
			}
			return { ok: true };
		}
		return { error: `Unknown tool ${name}.` };
	}

	async function connect(which) {
		const s = spec();
		const design = getDesign();
		if (!s) return;
		teardown();
		source = which;
		lastLine = { role: null, text: '' };
		caption.textContent = '';
		you.textContent = '';
		meter.textContent = '';
		setMuted(false);
		renderLive();
		getApp()?.stopNarration();
		const key = loadKey().key;
		const client = new GrokRealtime({
			mint: which === 'own' ? () => mintOnOwnKey(key, s) : () => mintOnPlatform(design.id),
			tools: buildGuideSession(s).tools,
			onToolCall: (name, args) => runTool(name, args),
		});
		rt = client;
		client.addEventListener('state', (e) => client === rt && setState(e.detail?.state));
		client.addEventListener('transcript', (e) => client === rt && onTranscript(e));
		client.addEventListener('error', (e) => {
			if (client !== rt) return;
			const d = e.detail || {};
			fail(d);
		});
		setState('connecting');
		try {
			await client.connect();
		} catch (err) {
			if (client !== rt) return;
			fail(err);
			return;
		}
		if (client !== rt) return;
		startedAt = Date.now();
		maxMs = which === 'platform' && client.session?.max_minutes ? client.session.max_minutes * 60_000 : 0;
		updateMeter();
		tick = setInterval(updateMeter, 1000);
		panel.classList.add('is-live');
		const app = getApp();
		if (s.steps.length) {
			const at = app.step >= 0 ? app.step : 0;
			if (app.step !== at) {
				guideMoving = true;
				try {
					app.setStep(at);
				} finally {
					guideMoving = false;
				}
			}
			client.reportEvent(`The guide just started and the visitor is on step ${at + 1} of ${s.steps.length}: ${s.steps[at].title}. Greet them in one short sentence, then narrate this step.`);
		} else {
			client.reportEvent('The guide just started. Greet the visitor in one short sentence, say what this machine is, and ask what they would like to know.');
		}
		typed.focus({ preventScroll: true });
	}

	function fail(err) {
		const code = err?.code;
		const ownKeyBad = source === 'own' && (code === 'key' || err?.status === 401 || err?.status === 403);
		if (ownKeyBad) forgetKey();
		const message = micMessage(err) || err?.message || 'Grok Voice stopped. Start it again.';
		teardown();
		if (ownKeyBad || code === 'credits' || (source === 'platform' && (err?.status === 429 || code === 'voice_not_configured'))) {
			renderSetup(message);
			return;
		}
		mount();
		panel.replaceChildren(
			header(),
			el('p', { class: 'anp-voice__error', role: 'alert', text: message }),
			el('div', { class: 'anp-voice__alt' }, el('button', { type: 'button', class: 'anp-btn anp-btn--primary', text: 'Try again', onclick: () => connect(source || 'own') }), el('button', { type: 'button', class: 'anp-btn', text: 'Change key', onclick: () => renderSetup() })),
		);
	}

	function teardown() {
		clearInterval(tick);
		tick = 0;
		const client = rt;
		rt = null;
		client?.close();
		panel.classList.remove('is-live', 'is-muted');
	}

	function start() {
		if (rt) {
			mount();
			return;
		}
		if (loadKey().key) connect('own');
		else renderSetup();
	}

	function stop() {
		teardown();
		source = null;
		panel.hidden = true;
		delete panel.dataset.state;
	}

	return {
		start,
		stop,
		get active() {
			return Boolean(rt);
		},
		/** The explorer's step hook: tell Grok when the visitor moved the tour themselves. */
		onStep(i) {
			if (!rt || guideMoving) return;
			getApp()?.stopNarration();
			const s = spec();
			if (i < 0) rt.reportEvent(stepEventText(s, -1), { respond: false });
			else rt.reportEvent(stepEventText(s, i));
		},
		dispose() {
			stop();
			panel.remove();
		},
	};
}
