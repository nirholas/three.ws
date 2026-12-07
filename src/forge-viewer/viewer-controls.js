// The Forge viewer's own controls, layered on <model-viewer>'s orbit/zoom/pan
// (mouse drag, touch, arrow keys, PageUp/PageDown, shift+arrows):
//
//   - the starting orbit follows the model's shape (src/forge-viewer/framing.js),
//     so a flat model opens looking at its face rather than edge-on;
//   - a Reset view button, and 0 or Home while the viewer has focus, put the
//     camera back exactly where the model opened (model-viewer has no reset).
//     R stays the page's Reel shortcut (src/forge-reel.js). When the page
//     already has its own control row and Reset view button (src/forge-a11y.js
//     on /forge), these tools join that row, the duplicate button hides, and
//     the page's button and 0 key land on the framed view, not the default;
//   - a model with animation clips gets play/pause and, with more than one
//     clip, a chooser. It starts on an idle clip when there is one, and never
//     starts moving on its own under prefers-reduced-motion.

import { t as ft, onLocaleChange } from '../forge-i18n.js';
import { framingOrbitFor, DEFAULT_PHI_DEG } from './framing.js';

const homes = new WeakMap();

/**
 * The polar angle the camera should settle at after the materialize reveal:
 * the framed angle for a model whose shape needs one, otherwise the angle the
 * reveal handed over (so the turntable continues seamlessly).
 */
export function homePolarFor(viewer, fallbackDeg) {
	const home = homes.get(viewer);
	return home && home.phiDeg !== DEFAULT_PHI_DEG ? home.phiDeg : fallbackDeg;
}

const ICON_RESET =
	'<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/></svg>';
const ICON_PLAY =
	'<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z"/></svg>';
const ICON_PAUSE =
	'<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';

function pickStartClip(clips) {
	return clips.find((c) => /idle/i.test(c)) || clips[0];
}

/**
 * @param {{ viewer: Element, shell: Element, win?: Window, reducedMotion?: boolean }} opts
 * @returns {{ reset: () => void, destroy: () => void }}
 */
export function attachViewerControls({ viewer, shell, win, reducedMotion = false }) {
	if (!viewer || !shell) return null;
	const doc = viewer.ownerDocument;
	win = win || doc.defaultView;

	const bar = doc.createElement('div');
	bar.className = 'viewer-tools';
	bar.hidden = true;
	bar.innerHTML = `
		<button type="button" class="viewer-tool viewer-tool-reset">${ICON_RESET}</button>
		<div class="viewer-anim" hidden>
			<button type="button" class="viewer-tool viewer-anim-toggle" aria-pressed="false"></button>
			<select class="viewer-anim-clip" hidden></select>
		</div>`;
	shell.appendChild(bar);
	const resetBtn = bar.querySelector('.viewer-tool-reset');
	const anim = bar.querySelector('.viewer-anim');
	const toggle = bar.querySelector('.viewer-anim-toggle');
	const clipSelect = bar.querySelector('.viewer-anim-clip');

	let src = viewer.getAttribute('src') || '';

	function label() {
		const resetText = ft('forge.ui.viewer_reset_view', 'Reset view (0)');
		resetBtn.setAttribute('aria-label', resetText);
		resetBtn.title = resetText;
		clipSelect.setAttribute('aria-label', ft('forge.ui.viewer_animation_clip', 'Animation clip'));
		paintToggle();
	}

	function paintToggle() {
		const playing = viewer.paused === false;
		toggle.setAttribute('aria-pressed', String(playing));
		toggle.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
		const text = playing ? ft('forge.ui.viewer_pause_animation', 'Pause animation') : ft('forge.ui.viewer_play_animation', 'Play animation');
		toggle.setAttribute('aria-label', text);
		toggle.title = text;
	}

	function reset() {
		const home = homes.get(viewer) || framingOrbitFor(null);
		viewer.cameraTarget = 'auto auto auto';
		viewer.fieldOfView = 'auto';
		viewer.cameraOrbit = home.orbit;
		viewer.resetTurntableRotation?.(0);
		if (reducedMotion) viewer.jumpCameraToGoal?.();
	}

	function setupAnimations() {
		const clips = Array.isArray(viewer.availableAnimations) ? viewer.availableAnimations.filter(Boolean) : [];
		clipSelect.replaceChildren();
		if (!clips.length) {
			anim.hidden = true;
			return;
		}
		const start = pickStartClip(clips);
		for (const name of clips) {
			const opt = doc.createElement('option');
			opt.value = name;
			opt.textContent = name.replace(/[_-]+/g, ' ');
			clipSelect.appendChild(opt);
		}
		clipSelect.value = start;
		clipSelect.hidden = clips.length < 2;
		anim.hidden = false;
		viewer.animationName = start;
		if (!reducedMotion) viewer.play?.();
		paintToggle();
	}

	function onLoad() {
		src = viewer.getAttribute('src') || '';
		const home = framingOrbitFor(viewer.getDimensions?.());
		homes.set(viewer, home);
		if (home.phiDeg !== DEFAULT_PHI_DEG || home.thetaDeg !== 0) {
			viewer.cameraOrbit = home.orbit;
			viewer.jumpCameraToGoal?.();
		}
		setupAnimations();
		const pageRow = shell.querySelector('.viewer-controls');
		if (pageRow && bar.parentElement !== pageRow) pageRow.insertBefore(bar, pageRow.querySelector('.viewer-keys'));
		resetBtn.hidden = !!pageResetButton();
		bar.hidden = resetBtn.hidden && anim.hidden;
	}

	function pageResetButton() {
		return shell.querySelector('#viewer-reset');
	}

	function onSrcChange() {
		const next = viewer.getAttribute('src') || '';
		if (next === src) return;
		src = next;
		bar.hidden = true;
		anim.hidden = true;
		homes.delete(viewer);
	}

	// On the shell, so it runs after any handler on the viewer itself and the
	// framed view is the one that sticks.
	function onKey(e) {
		if (e.ctrlKey || e.metaKey || e.altKey || !homes.has(viewer)) return;
		if (e.target !== viewer && !viewer.contains(e.target)) return;
		if (e.key === '0' || e.key === 'Home') {
			e.preventDefault();
			reset();
		}
	}

	function onShellClick(e) {
		const btn = pageResetButton();
		if (btn && homes.has(viewer) && btn.contains(e.target)) reset();
	}

	const onToggle = () => {
		if (viewer.paused === false) viewer.pause?.();
		else viewer.play?.();
		paintToggle();
	};
	const onClip = () => {
		viewer.animationName = clipSelect.value;
		viewer.play?.();
		paintToggle();
	};

	resetBtn.addEventListener('click', reset);
	toggle.addEventListener('click', onToggle);
	clipSelect.addEventListener('change', onClip);
	viewer.addEventListener('load', onLoad);
	shell.addEventListener('keydown', onKey);
	shell.addEventListener('click', onShellClick);
	viewer.addEventListener('play', paintToggle);
	viewer.addEventListener('pause', paintToggle);
	const observer = new win.MutationObserver(onSrcChange);
	observer.observe(viewer, { attributes: true, attributeFilter: ['src'] });
	const offLocale = onLocaleChange(label);
	label();

	return {
		reset,
		destroy() {
			observer.disconnect();
			viewer.removeEventListener('load', onLoad);
			shell.removeEventListener('keydown', onKey);
			shell.removeEventListener('click', onShellClick);
			viewer.removeEventListener('play', paintToggle);
			viewer.removeEventListener('pause', paintToggle);
			if (typeof offLocale === 'function') offLocale();
			bar.remove();
		},
	};
}
