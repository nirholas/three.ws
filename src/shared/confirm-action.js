/**
 * confirmAction: the one styled confirm dialog for three.ws, replacing the
 * browser's native confirm() on every destructive action.
 *
 * Built on the canonical <dialog> Modal (src/shared/modal.js), so it inherits
 * the native focus trap, Escape-to-cancel, top-layer stacking and the shared
 * enter/exit transition. Resolves `true` only when the person confirms; Escape,
 * the close button, the backdrop and Cancel all resolve `false`.
 *
 * Irreversible actions pass `hold: true`. The confirm button then has to be
 * pressed and held: a segmented bar fills over `holdMs` and the action runs
 * only when it completes. Letting go early drains the bar, so a stray click or
 * a reflexive Enter can no longer delete an agent. The hold works with a
 * pointer (mouse, touch, pen) and with the keyboard (hold Space or Enter).
 * Assistive tech that sends a bare click without a press (screen-reader
 * activation, switch access, voice control) gets an equivalent two-step path
 * instead of a timing gesture (WCAG 2.5.1): the first activation arms the
 * button and announces it, the second confirms.
 *
 *   if (!(await confirmAction({
 *     title: `Delete agent "${name}"?`,
 *     message: 'This is permanent.',
 *     confirmLabel: 'Delete agent',
 *     tone: 'danger',
 *     hold: true,
 *   }))) return;
 */

import { Modal } from './modal.js';

export const DEFAULT_HOLD_MS = 1200;
export const HOLD_SEGMENTS = 12;
/** How long an armed (first-activated) button waits for the second activation. */
export const ARM_WINDOW_MS = 6000;

const STYLE_ID = 'tws-confirm-styles';

function ensureStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = `
.tws-confirm .tws-modal-inner { --modal-width: 440px; }
.tws-confirm-message {
	margin: 0; line-height: 1.55; font-size: .94rem;
	color: var(--ink-dim, rgba(245, 247, 250, .7)); white-space: pre-line; overflow-wrap: anywhere;
}
.tws-confirm-hint {
	margin: 12px 0 0; font-size: .8rem; line-height: 1.4;
	color: var(--ink-faint, rgba(245, 247, 250, .5));
}
.tws-confirm-btn {
	position: relative; isolation: isolate; overflow: hidden;
	display: inline-flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 6px;
	min-height: 40px; min-width: 120px; padding: 9px 16px;
	font: inherit; font-size: .9rem; font-weight: 600; line-height: 1.2;
	border-radius: var(--radius-sm, 10px); cursor: pointer;
	border: 1px solid var(--modal-border, rgba(255, 255, 255, .14));
	background: var(--surface-2, rgba(255, 255, 255, .06)); color: var(--ink, #f5f7fa);
	transition: background .15s ease, border-color .15s ease, transform .1s ease, box-shadow .15s ease;
	-webkit-tap-highlight-color: transparent; touch-action: manipulation; user-select: none; -webkit-user-select: none;
}
.tws-confirm-btn:hover { background: var(--surface-3, rgba(255, 255, 255, .1)); }
.tws-confirm-btn:active { transform: scale(.98); }
.tws-confirm-btn:focus-visible { outline: 2px solid var(--accent, #a4f0bc); outline-offset: 2px; }
.tws-confirm-btn--primary {
	background: var(--ink, #f5f7fa); color: var(--bg, #0a0b12); border-color: transparent;
}
.tws-confirm-btn--primary:hover { background: color-mix(in srgb, var(--ink, #f5f7fa) 88%, transparent); }
.tws-confirm-btn--danger {
	background: color-mix(in srgb, var(--danger, #f87171) 16%, transparent);
	border-color: color-mix(in srgb, var(--danger, #f87171) 55%, transparent);
	color: var(--danger, #f87171);
}
.tws-confirm-btn--danger:hover { background: color-mix(in srgb, var(--danger, #f87171) 24%, transparent); }
.tws-confirm-btn--danger:focus-visible { outline-color: var(--danger, #f87171); }
.tws-confirm-btn[data-state="holding"], .tws-confirm-btn[data-state="armed"] {
	box-shadow: 0 0 0 4px color-mix(in srgb, var(--danger, #f87171) 18%, transparent);
}
.tws-confirm-btn[data-state="done"] { cursor: default; }
.tws-confirm-label { text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; }
.tws-confirm-bar { display: flex; gap: 3px; height: 4px; }
.tws-confirm-seg {
	flex: 1; border-radius: 2px;
	background: color-mix(in srgb, currentColor 22%, transparent);
	transition: background .12s ease, transform .12s ease;
}
.tws-confirm-seg[data-on] { background: currentColor; transform: scaleY(1.25); }
.tws-confirm-btn[data-state="done"] .tws-confirm-seg { background: currentColor; }
.tws-confirm-btn[data-nudge] { animation: tws-confirm-nudge .32s ease; }
@keyframes tws-confirm-nudge {
	20% { transform: translateX(-3px); } 40% { transform: translateX(3px); }
	60% { transform: translateX(-2px); } 80% { transform: translateX(2px); }
}
@media (prefers-reduced-motion: reduce) {
	.tws-confirm-btn, .tws-confirm-seg { transition: none; }
	.tws-confirm-btn[data-nudge] { animation: none; }
	.tws-confirm-seg[data-on] { transform: none; }
}
@media (max-width: 420px) {
	.tws-confirm .tws-modal-actions { flex-direction: column-reverse; }
	.tws-confirm .tws-confirm-btn { width: 100%; }
}
`;
	(document.head || document.documentElement).appendChild(style);
}

function node(tag, className, text) {
	const el = document.createElement(tag);
	if (className) el.className = className;
	if (text != null) el.textContent = text;
	return el;
}

/** Number of lit segments for a hold progress in [0, 1]. */
export function litSegments(progress, segments = HOLD_SEGMENTS) {
	const p = Math.min(1, Math.max(0, Number(progress) || 0));
	return p >= 1 ? segments : Math.floor(p * segments);
}

/** Seconds left on a hold, one decimal, never negative. */
export function holdSecondsLeft(progress, holdMs = DEFAULT_HOLD_MS) {
	const p = Math.min(1, Math.max(0, Number(progress) || 0));
	return (Math.max(0, (1 - p) * holdMs) / 1000).toFixed(1);
}

/**
 * Wire hold-to-confirm onto `button`. Calls `onComplete` once, when a hold
 * finishes or an armed button is activated a second time.
 * Exported so it can be tested without a dialog.
 */
export function attachHold(button, { label, holdMs = DEFAULT_HOLD_MS, segments = HOLD_SEGMENTS, onComplete, announce = () => {} }) {
	const labelEl = node('span', 'tws-confirm-label', `Hold to ${label.toLowerCase()}`);
	const bar = node('span', 'tws-confirm-bar');
	bar.setAttribute('aria-hidden', 'true');
	const segs = Array.from({ length: segments }, () => bar.appendChild(node('span', 'tws-confirm-seg')));
	button.replaceChildren(labelEl, bar);

	let state = 'idle'; // idle | holding | armed | done
	let progress = 0;
	let startedAt = 0;
	let raf = 0;
	let armTimer = 0;
	// Set by a real press (pointerdown / keydown) so the click that follows it is
	// not mistaken for an assistive-tech activation.
	let pressed = false;

	const paint = () => {
		const lit = litSegments(progress, segments);
		segs.forEach((s, i) => s.toggleAttribute('data-on', i < lit));
		button.dataset.state = state;
	};
	const idleLabel = () => { labelEl.textContent = `Hold to ${label.toLowerCase()}`; };

	const finish = () => {
		if (state === 'done') return;
		cancelAnimationFrame(raf);
		clearTimeout(armTimer);
		state = 'done';
		progress = 1;
		labelEl.textContent = label;
		button.setAttribute('aria-disabled', 'true');
		paint();
		onComplete();
	};

	const tick = (now) => {
		if (state !== 'holding') return;
		progress = Math.min(1, (now - startedAt) / holdMs);
		labelEl.textContent = `Keep holding ${holdSecondsLeft(progress, holdMs)}s`;
		paint();
		if (progress >= 1) finish();
		else raf = requestAnimationFrame(tick);
	};

	const start = () => {
		if (state === 'done' || state === 'holding') return;
		clearTimeout(armTimer);
		state = 'holding';
		startedAt = performance.now() - progress * holdMs;
		raf = requestAnimationFrame(tick);
	};

	// Letting go early drains the bar back to empty instead of snapping, so the
	// person sees how far they got.
	const release = () => {
		// The click a press produces (if any) is dispatched in the same task as the
		// pointerup/keyup, so clearing the flag on the next task lets that click be
		// swallowed while a later assistive-tech click still counts.
		setTimeout(() => { pressed = false; }, 0);
		if (state !== 'holding') return;
		cancelAnimationFrame(raf);
		state = 'idle';
		const from = progress;
		const drainStart = performance.now();
		const drain = (now) => {
			if (state !== 'idle') return;
			progress = Math.max(0, from - (now - drainStart) / 300);
			paint();
			if (progress > 0) raf = requestAnimationFrame(drain);
			else idleLabel();
		};
		if (from < 0.15) nudge();
		raf = requestAnimationFrame(drain);
	};

	const nudge = () => {
		button.removeAttribute('data-nudge');
		void button.offsetWidth;
		button.setAttribute('data-nudge', '');
		labelEl.textContent = `Hold to ${label.toLowerCase()}`;
		announce(`Press and hold to ${label.toLowerCase()}.`);
	};

	const arm = () => {
		state = 'armed';
		progress = 0;
		labelEl.textContent = `Activate again to ${label.toLowerCase()}`;
		paint();
		announce(`Armed. Activate again within ${ARM_WINDOW_MS / 1000} seconds to ${label.toLowerCase()}.`);
		armTimer = setTimeout(() => {
			if (state !== 'armed') return;
			state = 'idle';
			idleLabel();
			paint();
		}, ARM_WINDOW_MS);
	};

	button.addEventListener('pointerdown', (e) => {
		if (e.button !== 0 || state === 'done') return;
		pressed = true;
		// Capture throws NotFoundError when the pointer is no longer active (a press
		// dispatched by script, or one already lifted). The hold must start anyway.
		try {
			button.setPointerCapture?.(e.pointerId);
		} catch {
			// Without capture, pointerup still lands on the button for a normal press.
		}
		start();
	});
	button.addEventListener('pointerup', release);
	button.addEventListener('pointercancel', release);
	button.addEventListener('lostpointercapture', release);
	button.addEventListener('contextmenu', (e) => e.preventDefault());

	button.addEventListener('keydown', (e) => {
		if (e.key !== ' ' && e.key !== 'Enter') return;
		e.preventDefault();
		e.stopPropagation();
		if (e.repeat) return;
		pressed = true;
		start();
	});
	button.addEventListener('keyup', (e) => {
		if (e.key !== ' ' && e.key !== 'Enter') return;
		e.preventDefault();
		release();
	});
	button.addEventListener('blur', release);

	button.addEventListener('click', (e) => {
		e.preventDefault();
		if (state === 'done') return;
		if (pressed) { pressed = false; return; }
		if (state === 'armed') finish();
		else arm();
	});

	paint();
	return {
		get state() { return state; },
		get progress() { return progress; },
		destroy() { cancelAnimationFrame(raf); clearTimeout(armTimer); },
	};
}

/**
 * Show a styled confirm dialog.
 *
 * @param {object} opts
 * @param {string} opts.title             the question, e.g. `Delete "Nova"?`
 * @param {string} [opts.message]         the consequence, plain text (never HTML)
 * @param {string} [opts.confirmLabel]    verb for the confirm button, e.g. "Delete agent"
 * @param {string} [opts.cancelLabel]
 * @param {'default'|'danger'} [opts.tone]
 * @param {boolean} [opts.hold]           require press-and-hold (irreversible actions)
 * @param {number} [opts.holdMs]
 * @returns {Promise<boolean>}
 */
export function confirmAction({
	title,
	message = '',
	confirmLabel = 'Confirm',
	cancelLabel = 'Cancel',
	tone = 'default',
	hold = false,
	holdMs = DEFAULT_HOLD_MS,
} = {}) {
	ensureStyles();
	return new Promise((resolve) => {
		let confirmed = false;
		let holdCtl = null;

		const body = document.createDocumentFragment();
		if (message) body.appendChild(node('p', 'tws-confirm-message', message));
		const live = node('p', 'tws-confirm-hint');
		live.setAttribute('aria-live', 'polite');
		if (hold) live.textContent = 'Press and hold to confirm, or activate the button twice.';
		body.appendChild(live);

		const actions = document.createDocumentFragment();
		const cancelBtn = actions.appendChild(node('button', 'tws-confirm-btn', cancelLabel));
		cancelBtn.type = 'button';
		cancelBtn.dataset.act = 'cancel';
		const okBtn = actions.appendChild(node('button', `tws-confirm-btn tws-confirm-btn--${tone === 'danger' ? 'danger' : 'primary'}`, confirmLabel));
		okBtn.type = 'button';
		okBtn.dataset.act = 'confirm';

		const modal = new Modal({
			title,
			body,
			actions,
			onClose: () => {
				holdCtl?.destroy();
				modal.destroy();
				resolve(confirmed);
			},
		});
		modal.el.classList.add('tws-confirm');
		if (tone === 'danger') modal.el.setAttribute('role', 'alertdialog');

		const confirm = () => {
			if (confirmed) return;
			confirmed = true;
			modal.close();
		};

		if (hold) {
			holdCtl = attachHold(okBtn, {
				label: confirmLabel,
				holdMs,
				onComplete: confirm,
				announce: (text) => { live.textContent = text; },
			});
		} else {
			okBtn.addEventListener('click', confirm);
		}
		cancelBtn.addEventListener('click', () => modal.close());

		modal.open();
		// Destructive dialogs open on Cancel so a reflexive Enter backs out.
		(tone === 'danger' ? cancelBtn : okBtn).focus();
	});
}
