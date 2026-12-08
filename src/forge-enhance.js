// Forge prompt enhancer — the one AI-powered authoring aid in the text composer.
//
// "Surprise me" and the prompt coach (src/forge-prompt-studio.js) are curated,
// client-side helpers. This is the opposite: it takes whatever the user actually
// typed and rewrites it with a real model into a sharper, single-subject prompt
// shaped for the FLUX → TRELLIS pipeline (material, lighting and background cues
// the reconstructor reads cleanly). It runs on the site's free-first LLM chain
// via POST /api/forge-enhance, so it costs the visitor nothing and needs no key.
// When no model can help, the endpoint's built-in rules still tighten the
// prompt, and the note says which helper wrote it.
//
// The rewrite lands in the box, so the user reads and edits it before Generate
// uses it, and Undo returns their original words until they Enhance again or
// clear the box, even after they edited the rewrite. Next to it sits the
// art-director switch (src/forge-director-pref.js): on, the server rewrites the
// prompt into a brief before painting the reference image and the page shows
// that brief after the run; off, Generate sends the user's exact words.
//
// Self-contained on purpose: it injects its own button into the existing
// #prompt-tools toolbar and owns its styles, so it composes with the rest of the
// composer without the page wiring it explicitly — the same pattern as
// forge-stylize.js and forge-optimize.js.

import { requestEnhance } from './forge-enhance-request.js';
import { directorEnabled, setDirectorEnabled } from './forge-director-pref.js';

const prompt = document.getElementById('prompt');
const tools = document.getElementById('prompt-tools');
const anchor = document.getElementById('surprise'); // insert right after "Surprise me"

// No text composer on this render (page markup changed, or module loaded on the
// wrong page) — degrade to nothing rather than throw.
if (prompt && tools) {
	injectStyles();

	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'ptool ptool--ai';
	btn.id = 'enhance';
	btn.setAttribute('aria-label', 'Enhance: rewrite your prompt into a sharper, model-ready description');
	btn.title = 'Rewrite your prompt into a sharper, model-ready description';
	btn.innerHTML = `
		<svg class="enhance-spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<path d="M12 2.5l1.9 5 5 1.9-5 1.9-1.9 5-1.9-5-5-1.9 5-1.9 1.9-5zM19 14l.85 2.15L22 17l-2.15.85L19 20l-.85-2.15L16 17l2.15-.85L19 14zM5.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z"/>
		</svg>
		<span class="enhance-label">Enhance</span>`;

	const undo = document.createElement('button');
	undo.type = 'button';
	undo.className = 'ptool ptool--undo is-hidden';
	undo.id = 'enhance-undo';
	undo.textContent = 'Undo';
	undo.title = 'Restore the prompt you wrote before Enhance';
	undo.setAttribute('aria-label', 'Undo: restore the prompt you wrote before Enhance');

	// The art-director switch. A real toggle button (aria-pressed), so keyboard
	// and screen-reader users get it for free.
	const director = document.createElement('button');
	director.type = 'button';
	director.className = 'ptool ptool--switch';
	director.id = 'director-toggle';
	director.innerHTML = `<span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span><span class="switch-label">Art director</span>`;
	function paintDirector() {
		const on = directorEnabled();
		director.setAttribute('aria-pressed', String(on));
		director.title = on
			? 'Art director on: before painting the reference image, an AI tightens your prompt into a single-subject brief. You see what it used after the run. Click to send your exact words instead.'
			: 'Art director off: Generate sends your exact words. Click to let an AI tighten them into a brief first.';
		director.setAttribute('aria-label', on ? 'Art director: on' : 'Art director: off, your exact words are sent');
	}
	paintDirector();
	director.addEventListener('click', () => {
		const on = !directorEnabled();
		setDirectorEnabled(on);
		paintDirector();
		showNote(
			on
				? 'Art director on: your prompt is tightened into a brief before the image is painted.'
				: 'Art director off: Generate sends your exact words.',
			'tip',
		);
	});

	const note = document.createElement('p');
	note.className = 'enhance-note is-hidden';
	note.id = 'enhance-note';
	note.setAttribute('role', 'status');
	note.setAttribute('aria-live', 'polite');

	// The page ships hidden stand-ins of the same size so the toolbar does not
	// re-wrap when these buttons land.
	document.getElementById('enhance-skel')?.remove();
	document.getElementById('director-skel')?.remove();

	// Order: Surprise me → Enhance → Undo → Art director, then the rest of the toolbar.
	if (anchor && anchor.parentNode === tools) {
		anchor.after(btn, undo, director);
	} else {
		tools.prepend(director);
		tools.prepend(undo);
		tools.prepend(btn);
	}
	tools.after(note);

	let prevPrompt = null; // the user's words before the first enhance, for Undo
	let busy = false;
	let selfEdit = false; // true while WE write to the textarea, so the input
	// listener below doesn't mistake our programmatic write for the user editing
	let noteTimer = null;

	function showNote(msg, kind = 'tip') {
		note.textContent = msg;
		note.dataset.kind = kind;
		note.classList.remove('is-hidden');
		clearTimeout(noteTimer);
		// Keep errors up a touch longer than neutral tips; never permanent.
		noteTimer = setTimeout(() => note.classList.add('is-hidden'), kind === 'error' ? 5200 : 3600);
	}

	function hideNote() {
		clearTimeout(noteTimer);
		note.classList.add('is-hidden');
	}

	// Write into the textarea and let the rest of the composer (coach + counter in
	// forge-prompt-studio.js, the submit guard in forge.js) react as if the user
	// typed it — one input event keeps every dependent feature in sync.
	function setPrompt(value, { flash = false } = {}) {
		selfEdit = true;
		prompt.value = value;
		prompt.dispatchEvent(new Event('input', { bubbles: true }));
		selfEdit = false;
		prompt.focus();
		try {
			prompt.setSelectionRange(value.length, value.length);
		} catch {
			/* setSelectionRange throws on some inputs — caret position is cosmetic */
		}
		if (flash) {
			prompt.classList.remove('enhance-flash');
			void prompt.offsetWidth; // restart the animation
			prompt.classList.add('enhance-flash');
		}
	}

	function setBusy(on) {
		busy = on;
		btn.disabled = on;
		btn.classList.toggle('is-working', on);
		btn.querySelector('.enhance-label').textContent = on ? 'Enhancing…' : 'Enhance';
		prompt.classList.toggle('is-enhancing', on);
		prompt.setAttribute('aria-busy', String(on));
	}

	async function enhance() {
		if (busy) return;
		const raw = prompt.value.trim();
		if (raw.length < 3) {
			prompt.focus();
			showNote('Describe the object in a few words first, then enhance it.', 'tip');
			return;
		}

		setBusy(true);
		hideNote();
		try {
			// requestEnhance always settles (it ends a stalled request at its own
			// timeout) and hands back the user's words unless a usable rewrite landed.
			const out = await requestEnhance(raw);
			if (out.kind !== 'rewritten') {
				showNote(out.message, out.kind === 'unchanged' ? 'tip' : 'error');
				return;
			}
			// Enhancing a rewrite again keeps the ORIGINAL words for Undo: the
			// user's own prompt is what Undo promises to bring back.
			if (prevPrompt == null) prevPrompt = raw;
			setPrompt(out.prompt, { flash: true });
			undo.classList.remove('is-hidden');
			showNote(out.message, 'strong');
		} finally {
			setBusy(false);
		}
	}

	btn.addEventListener('click', enhance);

	undo.addEventListener('click', () => {
		if (prevPrompt == null) return;
		setPrompt(prevPrompt);
		prevPrompt = null;
		undo.classList.add('is-hidden');
		hideNote();
	});

	// Undo outlives hand edits to the rewrite: tweaking one word must not cost
	// the user their original prompt. It retires only when there is nothing to
	// restore: the box is cleared, or it already holds their original words.
	prompt.addEventListener('input', () => {
		if (selfEdit || prevPrompt == null) return;
		const now = prompt.value.trim();
		if (!now || now === prevPrompt) {
			prevPrompt = null;
			undo.classList.add('is-hidden');
		}
	});

	// ⌘/Ctrl+E enhances without leaving the keyboard — pairs with the existing
	// ⌘/Ctrl+Enter to generate.
	prompt.addEventListener('keydown', (e) => {
		if ((e.metaKey || e.ctrlKey) && (e.key === 'e' || e.key === 'E')) {
			e.preventDefault();
			enhance();
		}
	});
}

function injectStyles() {
	if (document.getElementById('forge-enhance-styles')) return;
	const style = document.createElement('style');
	style.id = 'forge-enhance-styles';
	style.textContent = `
		.ptool--ai {
			color: var(--accent);
			border-color: color-mix(in srgb, var(--accent) 45%, var(--stroke));
			background: color-mix(in srgb, var(--accent) 8%, transparent);
		}
		.ptool--ai:hover {
			color: var(--accent);
			border-color: var(--accent);
			background: var(--accent-soft);
		}
		.ptool--ai .enhance-spark { width: 14px; height: 14px; }
		.ptool--ai.is-working { cursor: progress; }
		.ptool--ai.is-working .enhance-spark { animation: enhance-spin 0.9s linear infinite; transform-origin: 50% 50%; }
		.ptool--undo { color: var(--ink-dim); }
		.ptool--undo:active, .ptool--ai:active, .ptool--switch:active { transform: translateY(1px); }
		.ptool--switch .switch-track {
			position: relative;
			width: 22px; height: 12px;
			border-radius: 999px;
			background: var(--stroke-strong);
			transition: background var(--duration-fast);
			flex: none;
		}
		.ptool--switch .switch-knob {
			position: absolute; top: 2px; left: 2px;
			width: 8px; height: 8px; border-radius: 50%;
			background: var(--ink);
			transition: transform var(--duration-fast);
		}
		.ptool--switch[aria-pressed='true'] { color: var(--ink); }
		.ptool--switch[aria-pressed='true'] .switch-track { background: var(--accent); }
		.ptool--switch[aria-pressed='true'] .switch-knob { transform: translateX(10px); }
		.enhance-note {
			margin: var(--space-xs) 0 0;
			font-size: var(--text-xs);
			line-height: 1.45;
			color: var(--ink-dim);
			display: flex;
			align-items: center;
			gap: 0.45rem;
		}
		.enhance-note::before {
			content: '';
			width: 6px; height: 6px; border-radius: 50%;
			background: var(--accent); flex: none;
		}
		.enhance-note[data-kind='strong'] { color: var(--success); }
		.enhance-note[data-kind='strong']::before { background: var(--success); box-shadow: 0 0 8px var(--success); }
		.enhance-note[data-kind='error'] { color: var(--danger); }
		.enhance-note[data-kind='error']::before { background: var(--danger); }
		.enhance-note.is-hidden { display: none; }
		#prompt.is-enhancing {
			background-image: linear-gradient(
				100deg,
				transparent 30%,
				color-mix(in srgb, var(--accent) 14%, transparent) 50%,
				transparent 70%
			);
			background-size: 220% 100%;
			background-repeat: no-repeat;
			animation: enhance-sheen 1.15s linear infinite;
			border-radius: var(--radius-sm);
		}
		#prompt.enhance-flash { animation: enhance-flash 0.7s ease; }
		@keyframes enhance-spin { to { transform: rotate(360deg); } }
		@keyframes enhance-sheen { to { background-position: -220% 0; } }
		@keyframes enhance-flash {
			0% { box-shadow: 0 0 0 0 var(--accent-soft); }
			40% { box-shadow: 0 0 0 4px var(--accent-soft); }
			100% { box-shadow: 0 0 0 0 transparent; }
		}
		@media (prefers-reduced-motion: reduce) {
			.ptool--ai.is-working .enhance-spark,
			.ptool--switch .switch-knob,
			#prompt.is-enhancing,
			#prompt.enhance-flash { animation: none; }
		}
	`;
	document.head.appendChild(style);
}
