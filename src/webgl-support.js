// Shared WebGL availability preflight + guarded renderer factory.
//
// Every 3D surface on three.ws constructs a `THREE.WebGLRenderer`. That
// constructor THROWS — `Error: Error creating WebGL context.` — whenever the
// browser can't grant a WebGL/WebGL2 context: no GPU, a driver on the browser's
// blocklist, a headless/automation UA, or (most commonly on mobile Safari) the
// per-tab live-context budget already spent by other canvases on the page. An
// unguarded `new WebGLRenderer()` therefore crashes the whole entry module — for
// the many surfaces that build the renderer at module top-level, that blanks the
// entire page on import.
//
// This module centralises the two things every surface needs:
//   1. `isWebGLAvailable()` — a cheap, cached probe that creates a throwaway
//      context, confirms it's real, and immediately releases it so the probe
//      never counts against the browser's context budget. Mirrors the canonical
//      probe in app.js (`_webglAvailable`).
//   2. `createRenderer(opts, { fallback, dismiss })`: preflights, then constructs
//      the renderer inside a try/catch. On either the preflight failing OR the
//      constructor throwing, it hides the stage's loading overlay (`dismiss`),
//      mounts a designed "3D unavailable" panel where `fallback` stood, and
//      throws a typed `WebGLUnavailableError`. Callers in an init function catch
//      it and bail to their own UI; callers that build at module top-level let it
//      propagate. The throw halts the rest of that module's initialisation
//      cleanly (so no cascade of "renderer is undefined" secondary errors) and
//      the error reporter recognises the typed signal as a benign device
//      limitation and suppresses it (public/error-reporter.js).
//
// The net effect: no 3D surface can white-screen or spam the console on a device
// that simply can't do WebGL — it shows a friendly, on-brand fallback instead.

import { WebGLRenderer } from 'three';

let _cached;

// Cached WebGL-capability probe. Creates a context, verifies it's usable, then
// releases it via WEBGL_lose_context so the probe itself doesn't consume one of
// the browser's scarce live contexts.
export function isWebGLAvailable() {
	if (typeof _cached === 'boolean') return _cached;
	let ok = false;
	try {
		// A worker has no document; it renders through an OffscreenCanvas and is
		// just as able to hold a context, so probe with what this scope has.
		const canvas =
			typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
		const gl =
			canvas.getContext('webgl2') ||
			canvas.getContext('webgl') ||
			canvas.getContext('experimental-webgl');
		ok = !!(globalThis.WebGLRenderingContext && gl && typeof gl.getParameter === 'function');
		const lose = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
		if (lose) lose.loseContext();
	} catch {
		ok = false;
	}
	_cached = ok;
	return ok;
}

// Typed, expected signal that a surface could not start WebGL on this device.
// It is NOT a code bug — it is a device/browser capability limit — so the error
// reporter suppresses it by name/message (see IGNORED_WEBGL in error-reporter).
export class WebGLUnavailableError extends Error {
	constructor(cause) {
		super('webgl_unavailable');
		this.name = 'WebGLUnavailableError';
		this.webglUnavailable = true;
		if (cause !== undefined) this.cause = cause;
	}
}

// The panel is a viewport state: it explains why the main thing on screen is
// missing. Two kinds of target are decoration instead, and for them a full
// "3D preview unavailable" card would be louder than the thing it replaces, so
// the dead canvas is hidden and nothing is said:
//   - anything under this size (a guide avatar, a thumbnail, an axes gizmo);
//   - anything the page made untouchable with `pointer-events: none`, which is
//     how a backdrop or an ambient overlay is built at any size.
// A target with no box yet (not laid out, display:none) still gets the panel,
// because nothing proves it is small.
const MIN_PANEL_WIDTH = 200;
const MIN_PANEL_HEIGHT = 120;

function computedStyleOf(el) {
	try {
		return el?.ownerDocument?.defaultView?.getComputedStyle?.(el) ?? null;
	} catch {
		return null;
	}
}

function isDecoration(el, style) {
	if (style?.pointerEvents === 'none') return true;
	const box = el?.getBoundingClientRect?.();
	if (!box || !(box.width > 0) || !(box.height > 0)) return false;
	return box.width < MIN_PANEL_WIDTH || box.height < MIN_PANEL_HEIGHT;
}

// A canvas laid out of flow (the usual full-bleed stage: `position: fixed;
// inset: 0`) leaves no room behind it, so a panel in normal flow would land at
// the end of the page or under the page's own overlays. The panel takes the
// canvas's box instead. Returns the extra declarations, or null for a canvas in
// normal flow.
function outOfFlowBox(canvas, style) {
	const position = style?.position;
	if (position !== 'fixed' && position !== 'absolute') return null;
	const box = [`position:${position}`];
	const frame = position === 'fixed' ? null : canvas.offsetParent;
	const frameWidth = frame ? frame.clientWidth : canvas.ownerDocument.documentElement.clientWidth;
	const frameHeight = frame ? frame.clientHeight : canvas.ownerDocument.documentElement.clientHeight;
	const fills =
		!(canvas.offsetWidth > 0) ||
		(Math.abs(canvas.offsetWidth - frameWidth) <= 2 && Math.abs(canvas.offsetHeight - frameHeight) <= 2);
	if (fills) box.push('inset:0');
	else {
		box.push(
			`left:${canvas.offsetLeft}px`, `top:${canvas.offsetTop}px`,
			`width:${canvas.offsetWidth}px`, `height:${canvas.offsetHeight}px`,
		);
	}
	if (style.zIndex && style.zIndex !== 'auto') box.push(`z-index:${style.zIndex}`);
	// Full-bleed, so the card edge goes: no outline, no rounded corners.
	box.push('min-height:0', 'border:0', 'border-radius:0');
	return box;
}

// True when nothing else in `host` takes room in normal flow: every other child
// is hidden or an overlay (a HUD, a hint, a loader laid over the stage). The
// stage was all viewport, so the panel fills it; next to in-flow content it
// stays a card and leaves that content its room.
const NEVER_RENDERED = new Set(['NOSCRIPT', 'SCRIPT', 'STYLE', 'TEMPLATE', 'LINK']);

function stageIsAllViewport(host, canvas) {
	for (const child of host.children) {
		if (child === canvas || NEVER_RENDERED.has(child.tagName)) continue;
		const style = computedStyleOf(child);
		if (!style) return false;
		const outOfFlow = style.display === 'none' || style.position === 'absolute' || style.position === 'fixed';
		if (!outOfFlow) return false;
	}
	return true;
}

// Hide the loading overlay a stage put up while its renderer was starting. The
// renderer is not coming, so a spinner left over the panel would say otherwise.
function dismissLoaders(dismiss) {
	for (const el of [].concat(dismiss || [])) {
		try {
			if (!el?.style) continue;
			el.hidden = true;
			el.style.display = 'none';
		} catch {
			/* a loader that cannot be hidden must not mask the real error */
		}
	}
}

// The panel's own copy. Each line is annotated with its key in the `common`
// section of public/locales/en.json, which every page loads, so the site's
// translation runtime (src/i18n.js watches for injected `data-i18n` nodes) puts
// it in the visitor's language. Where no runtime is on the page (the <agent-3d>
// embed, a standalone demo) the English below is what shows. Copy a caller
// passes in is the caller's to translate and carries no key, or the runtime
// would replace it with the generic line. tests/webgl-support.test.js fails if
// this English and the catalog drift apart.
// i18n-exempt: the English source of the two keys above, translated on the page through data-i18n
const OWN_COPY = {
	title: {
		attr: ' data-i18n="common.webgl_unavailable_title"',
		english: '3D preview unavailable',
	},
	hint: {
		attr: ' data-i18n="common.webgl_unavailable_hint"',
		english:
			"This browser or device couldn't start a 3D (WebGL) view. Try reloading, or open three.ws on a device with hardware graphics enabled.",
	},
};

// Mount a designed, dependency-free "3D unavailable" panel for `target`: an
// element to mount into, or a canvas whose place the panel takes. Idempotent: it
// won't stack multiple panels, and it hides the dead canvas so the layout doesn't
// show a blank rectangle. Safe to call with a missing target (no-op).
export function mountWebglFallback(target, { title, hint } = {}) {
	try {
		if (!target) return;
		const isCanvas = target.tagName === 'CANVAS';
		// Read the layout before the canvas is hidden: a hidden element has no box.
		const style = computedStyleOf(target);
		const decoration = isDecoration(target, style);
		const takenBox = isCanvas ? outOfFlowBox(target, style) : null;
		const host = isCanvas ? target.parentElement || document.body : target;
		if (isCanvas) target.style.display = 'none';
		if (!host || decoration) return;
		if (host.querySelector?.(':scope > .webgl-fallback')) return; // already shown

		const panel = document.createElement('div');
		panel.className = 'webgl-fallback';
		panel.setAttribute('role', 'status');
		// A viewport state, so it is painted from the stage and on-scrim tokens
		// (docs/3d-standards.md): the panel stands where the canvas would have
		// been and keeps the same dark, theme-invariant ground. Every var() has a
		// literal fallback because the <agent-3d> embed runs on third-party pages
		// that never loaded tokens.css.
		const declarations = [
			'display:flex', 'flex-direction:column', 'align-items:center',
			'justify-content:center', 'gap:var(--space-sm,10px)', 'width:100%',
			'padding:var(--space-lg,26px) var(--space-md,16px)', 'box-sizing:border-box', 'text-align:center',
			"font-family:var(--font-body,'Inter',system-ui,sans-serif)", 'color:var(--on-scrim,rgba(255,255,255,.82))',
			'background:radial-gradient(120% 120% at 50% 0%,var(--stage-glow,#242424) 0%,var(--stage,#0a0a0a) 70%)',
			// i18n-exempt: a CSS declaration, which the Forge copy scanner reads as a sentence
			'border:1px solid var(--on-scrim-stroke,rgba(255,255,255,.16))',
			'border-radius:var(--radius-lg,14px)',
		];
		// A stage that was all viewport is filled: the percentage covers a host
		// with a definite height, the flex growth a host that is a flex column,
		// and where neither resolves the 180px floor applies.
		if (stageIsAllViewport(host, isCanvas ? target : null)) declarations.push('min-height:max(180px,100%)', 'flex:1 1 auto');
		else declarations.push('min-height:180px');
		panel.style.cssText = declarations.concat(takenBox || []).join(';');
		panel.innerHTML = `
			<div aria-hidden="true" style="font-size:var(--text-xl,26px);line-height:1;color:var(--on-scrim-dim,rgba(255,255,255,.64))">◆</div>
			<div${title ? '' : OWN_COPY.title.attr} style="font-size:var(--text-ui,14px);font-weight:var(--weight-semibold,600);color:var(--on-scrim-bright,#fff)">${
				title || OWN_COPY.title.english
			}</div>
			<div${hint ? '' : OWN_COPY.hint.attr} style="font-size:var(--text-sm,12px);line-height:var(--leading-normal,1.6);max-width:340px;color:var(--on-scrim-dim,rgba(255,255,255,.64))">${
				hint || OWN_COPY.hint.english
			}</div>`;
		// Beside the canvas, not at the end of its parent: the panel keeps the
		// canvas's place in the stacking order, under the page's own overlays.
		if (isCanvas && target.parentElement) target.insertAdjacentElement('afterend', panel);
		else host.appendChild(panel);
	} catch {
		/* A fallback that throws would defeat its own purpose, so never propagate. */
	}
}

/**
 * Construct a WebGLRenderer with a guaranteed-graceful failure path.
 *
 * @param {object} options            Passed straight to `new WebGLRenderer(options)`.
 * @param {{ fallback?: Element, dismiss?: Element | Array<Element | null> }} [guard]
 *   `fallback`: the canvas, or the container, the "3D unavailable" panel stands in for.
 *   Leave it out when the surface draws its own no-WebGL state from the thrown error.
 *   `dismiss`: the loading overlay (or overlays) this stage put up, hidden when the
 *   renderer cannot start so the panel is not left under a spinner.
 * @returns {import('three').WebGLRenderer}
 * @throws {WebGLUnavailableError} when WebGL is unavailable or the context fails.
 */
export function createRenderer(options = {}, { fallback, dismiss } = {}) {
	const unavailable = (cause) => {
		dismissLoaders(dismiss);
		mountWebglFallback(fallback);
		return new WebGLUnavailableError(cause);
	};
	if (!isWebGLAvailable()) throw unavailable();
	try {
		return new WebGLRenderer(options);
	} catch (err) {
		throw unavailable(err);
	}
}
