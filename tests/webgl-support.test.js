// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The real constructor needs a GPU. The factory's job is everything around it:
// the probe, the designed panel and the typed error.
const built = [];
let constructorThrows = false;
vi.mock('three', () => ({
	WebGLRenderer: class {
		constructor(options) {
			if (constructorThrows) throw new Error('Error creating WebGL context.');
			built.push(options);
		}
	},
}));

function fakeContext() {
	const lose = vi.fn();
	return { gl: { getParameter() {}, getExtension: (name) => (name === 'WEBGL_lose_context' ? { loseContext: lose } : null) }, lose };
}

async function freshModule() {
	vi.resetModules();
	return import('../src/webgl-support.js');
}

/** Give an element a laid-out box, which jsdom never computes. */
function sized(el, width, height) {
	el.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height });
	return el;
}

let host;
beforeEach(() => {
	built.length = 0;
	constructorThrows = false;
	host = document.createElement('div');
	document.body.appendChild(host);
});
afterEach(() => {
	host.remove();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('isWebGLAvailable', () => {
	it('is true when a context can be created, and releases the probe context', async () => {
		const { gl, lose } = fakeContext();
		vi.stubGlobal('WebGLRenderingContext', class {});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((kind) => (kind === 'webgl2' ? gl : null));
		const { isWebGLAvailable } = await freshModule();
		expect(isWebGLAvailable()).toBe(true);
		expect(lose).toHaveBeenCalledTimes(1);
	});

	it('is false when the browser grants no context', async () => {
		vi.stubGlobal('WebGLRenderingContext', class {});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
		const { isWebGLAvailable } = await freshModule();
		expect(isWebGLAvailable()).toBe(false);
	});

	it('probes through an OffscreenCanvas in a worker, where there is no document', async () => {
		const { gl } = fakeContext();
		vi.stubGlobal('WebGLRenderingContext', class {});
		vi.stubGlobal('OffscreenCanvas', class { getContext(kind) { return kind === 'webgl2' ? gl : null; } });
		vi.stubGlobal('document', undefined);
		vi.stubGlobal('window', undefined);
		const { isWebGLAvailable } = await freshModule();
		expect(isWebGLAvailable()).toBe(true);
	});
});

describe('createRenderer', () => {
	async function withWebGL(available) {
		const { gl } = fakeContext();
		vi.stubGlobal('WebGLRenderingContext', class {});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => (available ? gl : null));
		return freshModule();
	}

	it('hands the options to the constructor when WebGL works', async () => {
		const { createRenderer } = await withWebGL(true);
		createRenderer({ antialias: true }, { fallback: host });
		expect(built).toEqual([{ antialias: true }]);
		expect(host.querySelector('.webgl-fallback')).toBeNull();
	});

	it('mounts the panel and throws the typed error when WebGL is unavailable', async () => {
		const { createRenderer, WebGLUnavailableError } = await withWebGL(false);
		expect(() => createRenderer({}, { fallback: host })).toThrow(WebGLUnavailableError);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.getAttribute('role')).toBe('status');
		expect(panel.textContent).toContain('3D preview unavailable');
	});

	it('does the same when the probe passes but the constructor still throws', async () => {
		const { createRenderer } = await withWebGL(true);
		constructorThrows = true;
		let caught;
		try {
			createRenderer({}, { fallback: host });
		} catch (err) {
			caught = err;
		}
		expect(caught.webglUnavailable).toBe(true);
		expect(caught.cause.message).toBe('Error creating WebGL context.');
		expect(host.querySelector('.webgl-fallback')).not.toBeNull();
	});

	it('takes the loading overlay of the stage down with it, so the panel is not left under a spinner', async () => {
		const { createRenderer } = await withWebGL(false);
		const loader = document.createElement('div');
		const bar = document.createElement('div');
		document.body.append(loader, bar);
		expect(() => createRenderer({}, { fallback: host, dismiss: [loader, bar, null] })).toThrow('webgl_unavailable');
		expect(loader.style.display).toBe('none');
		expect(loader.hidden).toBe(true);
		expect(bar.style.display).toBe('none');
		const single = document.createElement('div');
		document.body.appendChild(single);
		expect(() => createRenderer({}, { dismiss: single })).toThrow('webgl_unavailable');
		expect(single.style.display).toBe('none');
		loader.remove();
		bar.remove();
		single.remove();
	});

	it('leaves the loading overlay alone when the renderer starts', async () => {
		const { createRenderer } = await withWebGL(true);
		const loader = document.createElement('div');
		createRenderer({}, { fallback: host, dismiss: loader });
		expect(loader.style.display).toBe('');
		expect(loader.hidden).toBe(false);
	});

	it('throws without touching the page when no fallback target is given', async () => {
		const { createRenderer } = await withWebGL(false);
		expect(() => createRenderer()).toThrow('webgl_unavailable');
		expect(document.querySelector('.webgl-fallback')).toBeNull();
	});
});

describe('mountWebglFallback', () => {
	it('hides a dead canvas and puts the panel beside it', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = sized(document.createElement('canvas'), 640, 360);
		host.appendChild(canvas);
		mountWebglFallback(canvas);
		expect(canvas.style.display).toBe('none');
		expect(host.querySelectorAll('.webgl-fallback')).toHaveLength(1);
	});

	it('never stacks a second panel', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host);
		mountWebglFallback(host);
		expect(host.querySelectorAll('.webgl-fallback')).toHaveLength(1);
	});

	it('paints from the stage and on-scrim tokens, each with a literal fallback', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host);
		const css = host.querySelector('.webgl-fallback').getAttribute('style');
		expect(css).toContain('var(--stage-glow,#242424)');
		expect(css).toContain('var(--stage,#0a0a0a)');
		expect(css).toContain('var(--on-scrim,');
		expect(css).not.toMatch(/#161a24|#0b0d13|#cdd3e0/);
	});

	it('leaves a decoration-sized canvas simply hidden: no panel for a thumbnail or a gizmo', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = sized(document.createElement('canvas'), 96, 96);
		host.appendChild(canvas);
		mountWebglFallback(canvas);
		expect(canvas.style.display).toBe('none');
		expect(host.querySelector('.webgl-fallback')).toBeNull();
	});

	it('says nothing for a canvas the page made untouchable, whatever its size: a backdrop is decoration', async () => {
		const { mountWebglFallback } = await freshModule();
		const backdrop = sized(document.createElement('canvas'), 1280, 800);
		backdrop.style.pointerEvents = 'none';
		host.appendChild(backdrop);
		mountWebglFallback(backdrop);
		expect(backdrop.style.display).toBe('none');
		expect(host.querySelector('.webgl-fallback')).toBeNull();
	});

	it('fills an empty stage container, and stays a card in a container that holds other things', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host);
		expect(host.querySelector('.webgl-fallback').style.cssText).toContain('min-height: max(180px, 100%)');
		const busy = document.createElement('div');
		busy.appendChild(document.createElement('nav'));
		document.body.appendChild(busy);
		mountWebglFallback(busy);
		expect(busy.querySelector('.webgl-fallback').style.minHeight).toBe('180px');
		busy.remove();
	});

	it('fills a stage whose other children are only overlays, for a canvas or a container target', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = document.createElement('canvas');
		const hint = document.createElement('div');
		hint.style.cssText = 'position:absolute;left:0;bottom:0';
		const loader = document.createElement('div');
		loader.style.display = 'none';
		// A browser with scripting on reports <noscript> as inline, yet draws nothing for it.
		const noscript = document.createElement('noscript');
		const realStyle = window.getComputedStyle.bind(window);
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el) =>
			el === noscript ? { display: 'inline', position: 'static' } : realStyle(el),
		);
		host.append(canvas, hint, loader, noscript);
		mountWebglFallback(canvas);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.style.cssText).toContain('min-height: max(180px, 100%)');
		expect(panel.style.flex).toContain('1 1');

		const stage = document.createElement('div');
		const badge = document.createElement('span');
		badge.style.position = 'absolute';
		stage.appendChild(badge);
		document.body.appendChild(stage);
		mountWebglFallback(stage);
		expect(stage.querySelector('.webgl-fallback').style.cssText).toContain('min-height: max(180px, 100%)');
		stage.remove();
	});

	it('stays a card beside in-flow content, which needs the room', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = document.createElement('canvas');
		host.append(canvas, document.createElement('p'));
		mountWebglFallback(canvas);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.style.minHeight).toBe('180px');
		expect(panel.style.flex).toBe('');
	});

	it('stands where the canvas stood, ahead of the overlays written after it', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = document.createElement('canvas');
		const hud = document.createElement('div');
		host.append(canvas, hud);
		mountWebglFallback(canvas);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.previousElementSibling).toBe(canvas);
		expect(panel.nextElementSibling).toBe(hud);
	});

	it('fills the box of a canvas that was laid out of flow, so a full-bleed stage stays full-bleed', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = document.createElement('canvas');
		canvas.style.cssText = 'position:fixed;inset:0;z-index:3';
		host.appendChild(canvas);
		mountWebglFallback(canvas);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.style.position).toBe('fixed');
		expect(panel.style.inset).toBe('0px');
		expect(panel.style.zIndex).toBe('3');
		expect(panel.style.borderRadius).toBe('0px');
	});

	it('keeps the card shape for a canvas in normal flow', async () => {
		const { mountWebglFallback } = await freshModule();
		const canvas = document.createElement('canvas');
		host.appendChild(canvas);
		mountWebglFallback(canvas);
		const panel = host.querySelector('.webgl-fallback');
		expect(panel.style.position).toBe('');
		expect(panel.style.borderRadius).toContain('--radius-lg');
	});

	it('still mounts in a target that has not been laid out yet', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(sized(host, 0, 0));
		expect(host.querySelector('.webgl-fallback')).not.toBeNull();
	});

	it('uses the caller title and hint', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host, { title: 'The club needs 3D', hint: 'Open it on a desktop browser.' });
		expect(host.textContent).toContain('The club needs 3D');
		expect(host.textContent).toContain('Open it on a desktop browser.');
	});

	it('annotates its own copy for the translation runtime, in English that matches the catalog', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host);
		const catalog = JSON.parse(readFileSync(resolve(process.cwd(), 'public/locales/en.json'), 'utf8'));
		for (const key of ['webgl_unavailable_title', 'webgl_unavailable_hint']) {
			const el = host.querySelector(`[data-i18n="common.${key}"]`);
			expect(el, key).not.toBeNull();
			expect(catalog.common[key], key).toBe(el.textContent);
		}
	});

	it('leaves caller copy unannotated, so the runtime cannot replace it with the generic line', async () => {
		const { mountWebglFallback } = await freshModule();
		mountWebglFallback(host, { title: 'The club needs 3D', hint: 'Open it on a desktop browser.' });
		expect(host.querySelector('[data-i18n]')).toBeNull();
	});

	it('is a no-op without a target', async () => {
		const { mountWebglFallback } = await freshModule();
		expect(() => mountWebglFallback(null)).not.toThrow();
	});
});
