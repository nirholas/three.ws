// "Talk" on /walk: ask Grok to walk you somewhere, by voice or by typing.
//
// A Talk button joins the HUD's action row. Pressing it opens a Grok Voice
// realtime session (src/voice/grok-realtime.js, loaded only now) with the walk
// tools from src/voice/walk-tools.js: walk_to, list_places, stop_walking,
// which run here in the page against the navmesh navigation in src/walk.js.
// "Type instead" sends the same request as a typed user turn on the same
// session (no microphone needed), which is also how the headless tests drive
// it.
//
// Honesty rules: walk_to answers "walking" with an eta and nothing more; the
// arrival (or why it did not happen) reaches Grok as a note from the page
// (GrokRealtime#reportEvent) only once the walk really ended. Without a configured xAI key the session broker
// answers 503 grok_voice_not_configured (no key of the visitor's own, see
// api/voice/grok/session.js) and the panel says how to bring one; nothing is
// faked.

import { createWalkTools, walkSettledNote, WALK_VOICE_INSTRUCTIONS } from './voice/walk-tools.js';

const SESSION_URL = '/api/voice/grok/session';
const STYLE_ID = 'walk-talk-styles';
const MAX_LINES = 8;

const CSS = `
#walk-talk-panel {
	position: fixed; right: 16px; bottom: calc(96px + env(safe-area-inset-bottom, 0)); z-index: 8;
	width: min(340px, calc(100vw - 32px)); max-height: min(60vh, 460px);
	display: flex; flex-direction: column; gap: 10px; padding: 14px;
	background: var(--panel, rgba(17,17,17,0.72)); color: var(--text, #fafafa);
	border: 1px solid var(--border, rgba(255,255,255,0.08)); border-radius: 16px;
	backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
	font-size: 13px; line-height: 1.45;
	opacity: 0; transform: translateY(8px); transition: opacity 160ms ease, transform 160ms ease;
}
#walk-talk-panel[data-open="true"] { opacity: 1; transform: none; }
#walk-talk-panel[hidden] { display: none; }
#walk-talk-panel header { display: flex; align-items: center; gap: 8px; }
#walk-talk-panel header h2 { font-size: 14px; font-weight: 600; margin: 0; flex: 1; }
.walk-talk-state { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border, rgba(255,255,255,0.08)); color: var(--text-2, #a3a3a3); }
.walk-talk-state[data-state="listening"], .walk-talk-state[data-state="speaking"] { color: var(--text, #fafafa); border-color: rgba(255,255,255,0.4); }
.walk-talk-x { appearance: none; border: 0; background: transparent; color: inherit; font-size: 18px; line-height: 1; padding: 4px 6px; border-radius: 8px; cursor: pointer; }
.walk-talk-x:hover { background: rgba(255,255,255,0.08); }
.walk-talk-x:focus-visible, .walk-talk-form input:focus-visible, .walk-talk-form button:focus-visible, .walk-talk-actions button:focus-visible { outline: 2px solid var(--accent, #fff); outline-offset: 2px; }
.walk-talk-log { list-style: none; margin: 0; padding: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
.walk-talk-log li { padding: 6px 10px; border-radius: 10px; background: rgba(255,255,255,0.05); }
.walk-talk-log li[data-role="user"] { align-self: flex-end; background: rgba(255,255,255,0.12); }
.walk-talk-log li[data-role="tool"] { font-size: 12px; color: var(--text-2, #a3a3a3); background: transparent; padding: 2px 4px; }
.walk-talk-note { margin: 0; color: var(--text-2, #a3a3a3); font-size: 12px; }
.walk-talk-note[data-tone="error"] { color: #fecaca; }
.walk-talk-note a { color: inherit; }
.walk-talk-form { display: flex; gap: 6px; }
.walk-talk-form label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.walk-talk-form input { flex: 1; min-width: 0; font: inherit; color: inherit; background: rgba(255,255,255,0.06); border: 1px solid var(--border, rgba(255,255,255,0.08)); border-radius: 10px; padding: 8px 10px; }
.walk-talk-form button, .walk-talk-actions button { appearance: none; font: inherit; font-weight: 500; color: inherit; background: rgba(255,255,255,0.1); border: 1px solid var(--border, rgba(255,255,255,0.08)); border-radius: 10px; padding: 8px 12px; cursor: pointer; transition: background 120ms ease, transform 120ms ease; }
.walk-talk-form button:hover, .walk-talk-actions button:hover { background: rgba(255,255,255,0.18); }
.walk-talk-form button:active, .walk-talk-actions button:active { transform: scale(0.97); }
.walk-talk-form button[disabled] { opacity: 0.5; cursor: not-allowed; }
.walk-talk-actions { display: flex; gap: 6px; flex-wrap: wrap; }
@media (prefers-reduced-motion: reduce) { #walk-talk-panel { transition: none; } }
`;

function ensureStyles() {
	if (document.getElementById(STYLE_ID)) return;
	const el = document.createElement('style');
	el.id = STYLE_ID;
	el.textContent = CSS;
	document.head.appendChild(el);
}

// public/corner-stack.js MODAL_CLASS: the <body> class that hides the stack.
const CORNER_MODAL_CLASS = 'tws-modal-open';

const STATE_LABEL = {
	idle: 'Ready',
	connecting: 'Connecting',
	listening: 'Listening',
	thinking: 'Thinking',
	speaking: 'Speaking',
	reconnecting: 'Reconnecting',
	closed: 'Ended',
	error: 'Stopped',
};

/**
 * Mount the Talk control. `deps` is { startWalk, stopWalking, listPlaces,
 * position, worldName } from src/walk.js (see createWalkTools).
 */
// Talk goes first in the actions column: on narrow and touch screens the
// on-screen action cluster covers the lower end of that column.
export function mountWalkTalk(deps, { actionsEl = document.querySelector('.walk-actions'), beforeEl = actionsEl?.firstElementChild || null } = {}) {
	if (!actionsEl) return null;
	ensureStyles();

	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'walk-btn';
	button.id = 'walk-talk-btn';
	button.title = 'Ask Grok to walk you somewhere';
	button.setAttribute('aria-expanded', 'false');
	button.setAttribute('aria-controls', 'walk-talk-panel');
	button.innerHTML =
		'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/></svg><span data-label>Talk</span>';
	actionsEl.insertBefore(button, beforeEl && beforeEl.parentNode === actionsEl ? beforeEl : null);

	const panel = document.createElement('section');
	panel.id = 'walk-talk-panel';
	panel.hidden = true;
	panel.setAttribute('aria-label', 'Walk with Grok');
	panel.innerHTML = `
		<header>
			<h2>Walk with Grok</h2>
			<span class="walk-talk-state" data-state="idle" aria-live="polite">Ready</span>
			<button type="button" class="walk-talk-x" aria-label="Close and end the conversation">&times;</button>
		</header>
		<p class="walk-talk-note">Say or type where to go, like <em>walk to the old shade tree</em>. Grok plans a path around obstacles.</p>
		<ol class="walk-talk-log" aria-live="polite" aria-label="Conversation"></ol>
		<div class="walk-talk-actions">
			<button type="button" data-act="mic">Start talking</button>
			<button type="button" data-act="end" hidden>End</button>
		</div>
		<form class="walk-talk-form" autocomplete="off">
			<label for="walk-talk-input">Type instead</label>
			<input id="walk-talk-input" name="text" type="text" maxlength="280" placeholder="Type instead" />
			<button type="submit">Send</button>
		</form>`;
	document.body.appendChild(panel);

	const stateEl = panel.querySelector('.walk-talk-state');
	const noteEl = panel.querySelector('.walk-talk-note');
	const logEl = panel.querySelector('.walk-talk-log');
	const micBtn = panel.querySelector('[data-act="mic"]');
	const endBtn = panel.querySelector('[data-act="end"]');
	const form = panel.querySelector('form');
	const input = panel.querySelector('input');
	const sendBtn = form.querySelector('button');

	let grok = null;
	let connecting = null;
	let assistantLine = null;

	const tools = createWalkTools({
		...deps,
		onWalkSettled: (e) => {
			addLine('tool', e.ok ? `Arrived${e.place ? ` at ${e.place}` : ''} (${e.distance_m} m)` : e.code === 'stuck' ? 'Stopped: something is in the way' : 'Walk stopped');
			grok?.reportEvent(walkSettledNote(e), { respond: e.reason !== 'stopped' });
		},
	});

	function addLine(role, text) {
		const li = document.createElement('li');
		li.dataset.role = role;
		li.textContent = text;
		logEl.appendChild(li);
		while (logEl.children.length > MAX_LINES) logEl.firstElementChild.remove();
		logEl.scrollTop = logEl.scrollHeight;
		return li;
	}

	function setNote(text, tone = null, html = false) {
		if (html) noteEl.innerHTML = text;
		else noteEl.textContent = text;
		if (tone) noteEl.dataset.tone = tone;
		else delete noteEl.dataset.tone;
	}

	function setState(state) {
		stateEl.dataset.state = state;
		stateEl.textContent = STATE_LABEL[state] || state;
		const live = !!grok && !['closed', 'error'].includes(state);
		endBtn.hidden = !live;
		micBtn.hidden = live && grok.microphone;
		button.setAttribute('aria-pressed', live ? 'true' : 'false');
	}

	// The shared corner stack (public/corner-stack.js) renders above every page
	// layer, so the language switcher and "Getting started" covered the open
	// panel's latest lines. Its modal flag hides it while the panel is open;
	// the flag is given back only if this panel set it.
	let heldCornerFlag = false;

	function open() {
		panel.hidden = false;
		requestAnimationFrame(() => (panel.dataset.open = 'true'));
		button.setAttribute('aria-expanded', 'true');
		if (!document.body.classList.contains(CORNER_MODAL_CLASS)) {
			document.body.classList.add(CORNER_MODAL_CLASS);
			heldCornerFlag = true;
		}
		input.focus({ preventScroll: true });
	}

	function close() {
		end();
		panel.dataset.open = 'false';
		panel.hidden = true;
		button.setAttribute('aria-expanded', 'false');
		if (heldCornerFlag) document.body.classList.remove(CORNER_MODAL_CLASS);
		heldCornerFlag = false;
		button.focus({ preventScroll: true });
	}

	function end() {
		const g = grok;
		grok = null;
		connecting = null;
		assistantLine = null;
		g?.close();
		setState('idle');
	}

	function describeError({ code, status, message }) {
		if (code === 'grok_voice_not_configured' || status === 503) {
			return {
				html: true,
				text: "Grok voice is not switched on for everyone here yet, but it runs on your own xAI key: sign in, save it under Provider keys in <a href=\"/dashboard/account\">account settings</a>, then press Talk again. Sessions are billed to your xAI account and the key never reaches the browser. You can still walk anywhere: tap the map (M), or drive the avatar from your own code with the <a href=\"/docs/navmesh\">walk control API</a>.",
			};
		}
		if (code === 'unauthorized' || status === 401) {
			const next = encodeURIComponent(location.pathname + location.search);
			return { html: true, text: `Sign in to talk to Grok. <a href="/login?next=${next}">Sign in</a>, then press Talk again.` };
		}
		if (code === 'rate_limited' || code === 'grok_voice_rate_limited' || status === 429) {
			return { text: 'Grok is busy right now. Wait a minute and try again.' };
		}
		if (code === 'no-mic' || code === 'permission-denied' || code === 'NotAllowedError') {
			return { text: 'The microphone is not available. Type below instead; Grok still answers out loud.' };
		}
		return { text: `${message || 'The conversation stopped.'} Press Start talking or type to try again.` };
	}

	async function start({ microphone }) {
		if (grok && (microphone ? grok.microphone : true)) return connecting || grok;
		if (grok) end();
		setNote('Connecting to Grok...');
		const { GrokRealtime } = await import('./voice/grok-realtime.js');
		const g = new GrokRealtime({
			sessionUrl: SESSION_URL,
			mode: 'open',
			mouth: null,
			microphone,
			tools: tools.schemas,
			onToolCall: (name, args) => tools.run(name, args),
		});
		grok = g;
		g.addEventListener('state', (e) => {
			if (grok === g) setState(e.detail.state);
		});
		g.addEventListener('transcript', (e) => {
			if (grok !== g) return;
			const { role, text, final, delta } = e.detail;
			if (role === 'user') {
				if (final && text) addLine('user', text);
				return;
			}
			// The reply streams into a line added empty, so follow it down as it
			// grows, unless the visitor scrolled up to reread an earlier line.
			const following = !assistantLine || logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 24;
			if (!assistantLine) assistantLine = addLine('assistant', '');
			assistantLine.textContent = delta ? assistantLine.textContent + text : text;
			if (following) logEl.scrollTop = logEl.scrollHeight;
			if (final) assistantLine = null;
		});
		g.addEventListener('tool', (e) => {
			if (grok !== g) return;
			const { name, status, result } = e.detail;
			if (status === 'running') return;
			if (name === 'walk_to' && result?.status === 'walking') addLine('tool', `Walking to ${result.place || `(${result.target.x}, ${result.target.z})`}, about ${result.eta_s} s`);
			else if (name === 'walk_to' && result?.message) addLine('tool', result.message);
			else if (name === 'stop_walking') addLine('tool', result?.stopped ? 'Stopped' : 'Already standing still');
		});
		g.addEventListener('error', (e) => {
			if (grok !== g) return;
			const d = describeError(e.detail);
			setNote(d.text, 'error', d.html);
		});
		setState('connecting');
		connecting = g
			.connect()
			.then(() => {
				if (grok !== g) return null;
				g.injectContext(`${WALK_VOICE_INSTRUCTIONS} The world is "${deps.worldName()}".`, { respond: false });
				setNote(microphone ? 'Listening. Say where to go.' : 'Connected. Type where to go.');
				return g;
			})
			.catch(() => {
				// The error event already explained why; a typed retry starts fresh.
				if (grok === g) grok = null;
				setState('error');
				return null;
			})
			.finally(() => {
				if (grok === g || !grok) connecting = null;
			});
		return connecting;
	}

	button.addEventListener('click', () => (panel.hidden ? open() : close()));
	panel.querySelector('.walk-talk-x').addEventListener('click', close);
	micBtn.addEventListener('click', () => start({ microphone: true }));
	endBtn.addEventListener('click', () => {
		end();
		setNote('Conversation ended. Press Start talking or type to begin again.');
	});
	form.addEventListener('submit', async (e) => {
		e.preventDefault();
		const text = input.value.trim();
		if (!text) return;
		sendBtn.disabled = true;
		try {
			const g = grok && !connecting ? grok : await start({ microphone: false });
			if (g && g.sendText(text)) input.value = '';
		} finally {
			sendBtn.disabled = false;
		}
	});
	panel.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			close();
		}
	});
	window.addEventListener('pagehide', end);

	return { button, panel, open, close, end, get grok() { return grok; } };
}
