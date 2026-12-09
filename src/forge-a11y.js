// Keyboard and screen reader support for the /forge result viewer.
//
// The page's <model-viewer> orbits with the arrow keys on its own. This module
// adds what it lacks, and what forge.js does not own:
//   - a visible line that says which keys work, and a Reset view button;
//   - + and - to zoom and 0 to reset while the viewer has focus;
//   - an Auto-rotate toggle (aria-pressed) that pauses the turntable;
//   - a text description of the model (the prompt, the options it was made
//     with, and its measured proportions), linked with aria-describedby and
//     mirrored onto the element focus actually lands on (see viewerInput);
//   - Reset view hands focus to the model so the keys work straight away;
//   - the viewer leaves the tab order while its load-error panel covers it;
//   - cinema mode makes everything outside the fullscreen result inert, so Tab
//     cannot wander behind the overlay, and hands focus back to the Cinema
//     button when it closes.
// Every fact in the description is read from the page or the loaded model.
// Every word it writes goes through the Forge i18n bridge (forge-i18n.js), and
// the controls and description are rewritten when the reader changes language.

import { t as ft, formatNumber, locale, onLocaleChange } from './forge-i18n.js';

const viewer = document.getElementById('viewer');
const shell = document.getElementById('viewer-shell');
const result = document.getElementById('state-result');
const cinemaBtn = document.getElementById('cinema');

const DEFAULT_ORBIT = '0deg 75deg 105%';
const ZOOM_STEP = 0.85;

if (viewer && shell && result) {
	injectStyles();

	const desc = document.createElement('p');
	desc.id = 'viewer-desc';
	desc.className = 'viewer-desc';
	shell.insertBefore(desc, viewer.nextSibling);
	viewer.setAttribute('aria-describedby', 'viewer-desc viewer-keys');

	const bar = document.createElement('div');
	bar.className = 'viewer-controls';
	bar.innerHTML = `
		<button type="button" class="viewer-ctl" id="viewer-autorotate" aria-pressed="true">
			<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/></svg>
			<span data-ctl-label></span>
		</button>
		<button type="button" class="viewer-ctl" id="viewer-reset">
			<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2.5M8 12v2.5M1.5 8H4M12 8h2.5"/></svg>
			<span data-ctl-label></span>
		</button>
		<p class="viewer-keys" id="viewer-keys"></p>`;
	shell.appendChild(bar);

	const rotateBtn = bar.querySelector('#viewer-autorotate');
	const resetBtn = bar.querySelector('#viewer-reset');
	const keysLine = bar.querySelector('#viewer-keys');

	function labelControls() {
		rotateBtn.querySelector('[data-ctl-label]').textContent = ft('forge.ui.viewer_autorotate', 'Auto-rotate');
		resetBtn.querySelector('[data-ctl-label]').textContent = ft('forge.ui.viewer_reset', 'Reset view');
		keysLine.textContent = ft(
			'forge.ui.viewer_keys',
			'Keys: select the model, then arrows orbit, + and - zoom, 0 resets.',
		);
	}
	labelControls();

	// ── Auto-rotate ────────────────────────────────────────────────────────
	// forge.js removes auto-rotate for prefers-reduced-motion on every result;
	// the toggle mirrors the attribute rather than keeping its own copy.
	const syncRotate = () => rotateBtn.setAttribute('aria-pressed', String(viewer.hasAttribute('auto-rotate')));
	syncRotate();
	rotateBtn.addEventListener('click', () => {
		viewer.toggleAttribute('auto-rotate', !viewer.hasAttribute('auto-rotate'));
	});

	// ── Camera ─────────────────────────────────────────────────────────────
	function resetView() {
		viewer.cameraTarget = 'auto auto auto';
		viewer.fieldOfView = 'auto';
		viewer.cameraOrbit = DEFAULT_ORBIT;
	}

	function zoom(factor) {
		const orbit = viewer.getCameraOrbit?.();
		if (!orbit) return;
		viewer.cameraOrbit = `${orbit.theta}rad ${orbit.phi}rad ${orbit.radius * factor}m`;
	}

	// What takes focus in a <model-viewer> is its div.userInput, inside an open
	// shadow root (tabindex 0, role img, the alt as its name). The host has no
	// tabindex and does not delegate focus, so viewer.focus() is a no-op, and an
	// aria-describedby on the host never reaches the element a screen reader
	// lands on. Before the element upgrades there is no shadow root: fall back
	// to the host.
	const viewerInput = () => viewer.shadowRoot?.querySelector('.userInput') || null;

	resetBtn.addEventListener('click', () => {
		resetView();
		(viewerInput() || viewer).focus({ preventScroll: true });
	});

	viewer.addEventListener('keydown', (e) => {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.key === '+' || e.key === '=') zoom(ZOOM_STEP);
		else if (e.key === '-' || e.key === '_') zoom(1 / ZOOM_STEP);
		else if (e.key === '0') resetView();
		else return;
		e.preventDefault();
	});

	// ── Description ────────────────────────────────────────────────────────
	const text = (id) => {
		const el = document.getElementById(id);
		return el && !el.classList.contains('is-hidden') ? el.textContent.replace(/\s+/g, ' ').trim() : '';
	};
	// Whole units from 10 up, two decimals below, in the reader's own digits and
	// decimal separator (0.12 / 0,12 / ٠٫١٢).
	const round = (n) => {
		try {
			return new Intl.NumberFormat(locale(), { maximumFractionDigits: n >= 10 ? 0 : 2 }).format(n);
		} catch {
			return formatNumber(n >= 10 ? Math.round(n) : Math.round(n * 100) / 100);
		}
	};

	function describe() {
		const parts = [];
		const label = text('result-label');
		parts.push(label ? ft('forge.ui.viewer_desc_label', '3D model of {{label}}.', { label }) : ft('forge.ui.viewer_desc_unlabeled', '3D model.'));
		const made = text('result-made');
		if (made) parts.push(ft('forge.ui.viewer_desc_made', 'Made with {{engine}}.', { engine: made }));
		const quality = text('result-quality');
		if (quality) parts.push(ft('forge.ui.viewer_desc_quality', 'Quality check: {{quality}}.', { quality }));
		const dims = viewer.loaded ? viewer.getDimensions?.() : null;
		if (dims && dims.x > 0 && dims.y > 0 && dims.z > 0) {
			parts.push(
				ft('forge.ui.viewer_desc_dims', 'Proportions, in model units: {{x}} wide, {{y}} tall, {{z}} deep.', {
					x: round(dims.x),
					y: round(dims.y),
					z: round(dims.z),
				}),
			);
		}
		desc.textContent = parts.join(' ');
		const keys = keysLine.textContent.trim();
		viewerInput()?.setAttribute('aria-description', keys ? `${desc.textContent} ${keys}` : desc.textContent);
	}

	viewer.addEventListener('load', describe);
	document.addEventListener('forge:model-ready', () => queueMicrotask(describe));
	onLocaleChange(() => {
		labelControls();
		describe();
	});

	// ── Attribute and class watchers ───────────────────────────────────────
	new MutationObserver(syncRotate).observe(viewer, { attributes: true, attributeFilter: ['auto-rotate'] });

	// The load-error panel covers the viewer; its hidden canvas must not take focus.
	const syncLoadError = () => {
		viewer.inert = shell.classList.contains('has-load-error');
	};
	syncLoadError();
	new MutationObserver(syncLoadError).observe(shell, { attributes: true, attributeFilter: ['class'] });

	// Cinema: the fullscreen result is modal while it is open.
	let inerted = [];
	let wasCinema = false;
	const keepLive = (el) =>
		el.tagName === 'DIALOG' ||
		el.tagName === 'SCRIPT' ||
		el.tagName === 'STYLE' ||
		el.matches('[aria-live], [role="status"], [role="alert"], [role="log"]');

	function enterCinema() {
		for (let node = result; node && node !== document.body; node = node.parentElement) {
			for (const sibling of node.parentElement?.children || []) {
				if (sibling === node || sibling.inert || keepLive(sibling)) continue;
				sibling.inert = true;
				inerted.push(sibling);
			}
		}
	}

	function leaveCinema() {
		for (const el of inerted) el.inert = false;
		inerted = [];
		const active = document.activeElement;
		if (cinemaBtn && (!active || active === document.body || result.contains(active))) cinemaBtn.focus();
	}

	new MutationObserver(() => {
		const on = result.classList.contains('is-cinema');
		if (on === wasCinema) return;
		wasCinema = on;
		if (on) enterCinema();
		else leaveCinema();
	}).observe(result, { attributes: true, attributeFilter: ['class'] });
}

function injectStyles() {
	if (document.getElementById('forge-a11y-styles')) return;
	const style = document.createElement('style');
	style.id = 'forge-a11y-styles';
	style.textContent = `
		.viewer-desc {
			position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
			clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
		}
		.viewer-controls {
			position: absolute; left: 10px; bottom: 10px; z-index: 2;
			display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
			max-width: calc(100% - 20px);
			transition: opacity var(--duration-base, 0.2s) var(--ease-standard, ease);
		}
		.viewer-ctl {
			display: inline-flex; align-items: center; gap: 6px;
			min-height: 32px; padding: 0 10px;
			border: 1px solid rgba(255, 255, 255, 0.22); border-radius: 999px;
			background: rgba(12, 13, 16, 0.82); color: #f2f3f5;
			font: inherit; font-size: 12.5px; line-height: 1; cursor: pointer;
			transition: background 0.15s ease, border-color 0.15s ease;
		}
		.viewer-ctl:hover { background: rgba(32, 34, 40, 0.92); border-color: rgba(255, 255, 255, 0.4); }
		.viewer-ctl:active { transform: translateY(1px); }
		.viewer-ctl:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.viewer-ctl[aria-pressed='false'] { border-style: dashed; }
		.viewer-keys {
			margin: 0; padding: 6px 10px; border-radius: 8px;
			background: rgba(12, 13, 16, 0.82); color: #e4e6ea;
			font-size: 12px; line-height: 1.35;
		}
		html[data-theme='light'] .viewer-ctl {
			background: rgba(255, 255, 255, 0.92); color: #15161a; border-color: rgba(0, 0, 0, 0.18);
		}
		html[data-theme='light'] .viewer-ctl:hover { background: #fff; border-color: rgba(0, 0, 0, 0.36); }
		html[data-theme='light'] .viewer-keys { background: rgba(255, 255, 255, 0.92); color: #2a2c31; }
		.viewer-shell.has-load-error .viewer-controls,
		.viewer-shell.is-loading .viewer-controls { display: none; }
		.result.is-cinema .viewer-controls { top: 14px; left: 16px; bottom: auto; opacity: 0; }
		.result.is-cinema .viewer-controls:hover,
		.result.is-cinema .viewer-controls:focus-within { opacity: 1; }
		@media (hover: none) and (pointer: coarse) {
			.viewer-keys { display: none; }
			/* A finger needs a 44px target; 32px is a pointer-sized pill. */
			.viewer-ctl { min-height: 44px; padding: 0 14px; }
			/* Touch has no hover to reveal them, so in cinema they would be
			   invisible yet still tappable over the model. Cinema on touch keeps
			   only its own exit. */
			.result.is-cinema .viewer-controls { display: none; }
		}
		@media (prefers-reduced-motion: reduce) {
			.viewer-controls, .viewer-ctl { transition: none; }
			.viewer-ctl:active { transform: none; }
		}
	`;
	document.head.appendChild(style);
}
