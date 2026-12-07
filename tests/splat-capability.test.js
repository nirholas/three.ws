// A browser without WebGL2 downloaded the whole renderer and then told the
// visitor "That file isn't a valid splat". The page now checks first.
import { describe, expect, it, vi } from 'vitest';
import { detectSplatSupport, rememberForce3d } from '../src/splat-capability.js';

function fakeDoc(gl) {
	return { createElement: () => ({ getContext: (kind) => (kind === 'webgl2' ? gl : null) }) };
}
function memoryStorage() {
	const m = new Map();
	return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}

describe('detectSplatSupport', () => {
	it('reports no-webgl2 when the context is unavailable or throws', () => {
		expect(detectSplatSupport({ doc: fakeDoc(null), nav: {} })).toEqual({ ok: false, reason: 'no-webgl2' });
		const throwing = { createElement: () => ({ getContext: () => { throw new Error('blocked'); } }) };
		expect(detectSplatSupport({ doc: throwing, nav: {} })).toEqual({ ok: false, reason: 'no-webgl2' });
	});

	it('releases the probe context so it does not count against the page limit', () => {
		const loseContext = vi.fn();
		const gl = { getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext } : null) };
		expect(detectSplatSupport({ doc: fakeDoc(gl), nav: { deviceMemory: 8 } })).toEqual({ ok: true });
		expect(loseContext).toHaveBeenCalledOnce();
	});

	it('leads with the preview under 2 GB until the person opts into 3D for the tab', () => {
		const gl = { getExtension: () => null };
		const storage = memoryStorage();
		expect(detectSplatSupport({ doc: fakeDoc(gl), nav: { deviceMemory: 1 }, storage })).toEqual({ ok: false, reason: 'low-memory', deviceMemory: 1 });
		rememberForce3d(storage);
		expect(detectSplatSupport({ doc: fakeDoc(gl), nav: { deviceMemory: 1 }, storage })).toEqual({ ok: true });
		expect(detectSplatSupport({ doc: fakeDoc(gl), nav: {}, storage: memoryStorage() })).toEqual({ ok: true });
	});
});
