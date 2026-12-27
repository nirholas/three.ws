// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { loadModule, loadScript, moduleMirrors, parseCdnModuleUrl, selfHosted, vendorPath } from '../src/shared/load-module.js';

describe('vendorPath', () => {
	it('maps each CDN URL to one same-origin copy under /vendor/cdn', () => {
		expect(vendorPath('https://esm.sh/three@0.160.0')).toBe('/vendor/cdn/esm.sh/three@0.160.0.js');
		expect(vendorPath('https://esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js')).toBe(
			'/vendor/cdn/esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js',
		);
		expect(vendorPath('https://cdn.jsdelivr.net/npm/gsap@3.12.5/+esm')).toBe('/vendor/cdn/jsdelivr/npm/gsap@3.12.5/_esm.js');
		expect(vendorPath('https://unpkg.com/three@0.157.0/build/three.module.js')).toBe(
			'/vendor/cdn/unpkg/three@0.157.0/build/three.module.js',
		);
	});
	it('folds a query into the file name, since static hosting ignores it', () => {
		expect(vendorPath('https://esm.sh/@solana/web3.js@1.95.3?bundle')).toBe('/vendor/cdn/esm.sh/@solana/web3.js@1.95.3__bundle.js');
		expect(vendorPath('https://esm.sh/react-dom@18.3.1/client?dev&deps=react@18.3.1')).toBe(
			'/vendor/cdn/esm.sh/react-dom@18.3.1/client__dev_deps=react_18.3.1.js',
		);
	});
	it('returns null for anything that is not one of the three CDNs', () => {
		expect(vendorPath('/three/draco/gltf/decoder.js')).toBeNull();
		expect(vendorPath('https://example.com/x.js')).toBeNull();
		expect(vendorPath('http://esm.sh/x@1')).toBeNull();
		expect(selfHosted('https://example.com/x.js')).toBe('https://example.com/x.js');
	});
});
describe('moduleMirrors', () => {
	it('tries the vendored copy, then the CDN URL the caller named', () => {
		expect(moduleMirrors('https://esm.sh/qrcode@1.5.3')).toEqual(['/vendor/cdn/esm.sh/qrcode@1.5.3.js', 'https://esm.sh/qrcode@1.5.3']);
	});
	it('leaves non-CDN URLs alone', () => {
		expect(moduleMirrors('/three/draco/gltf/decoder.js')).toEqual(['/three/draco/gltf/decoder.js']);
		expect(parseCdnModuleUrl('https://example.com/x.js')).toBeNull();
	});
});
describe('loadModule', () => {
	it('loads the vendored copy and never reaches the CDN when it works', async () => {
		const importer = vi.fn(async (url) => ({ default: `ok:${url}` }));
		const mod = await loadModule('https://esm.sh/testpkg@1.0.0', { importer });
		expect(mod.default).toBe('ok:/vendor/cdn/esm.sh/testpkg@1.0.0.js');
		expect(importer).toHaveBeenCalledTimes(1);
	});
	it('falls back to the CDN URL where the copy is missing (a third-party page)', async () => {
		const importer = vi.fn(async (url) => {
			if (url.startsWith('/vendor/')) throw new TypeError('Failed to fetch dynamically imported module');
			return { default: `ok:${url}` };
		});
		const mod = await loadModule('https://esm.sh/elsewhere@1.0.0', { importer });
		expect(mod.default).toBe('ok:https://esm.sh/elsewhere@1.0.0');
		expect(importer).toHaveBeenCalledTimes(2);
	});
	it('puts each copy ahead of its URL in an explicit mirror list', async () => {
		const tried = [];
		const importer = vi.fn(async (url) => {
			tried.push(url);
			throw new Error('nope');
		});
		await loadModule(['https://esm.sh/x@1.0.0', 'https://cdn.jsdelivr.net/npm/x@1.0.0/+esm'], { importer }).catch(() => {});
		expect(tried).toEqual([
			'/vendor/cdn/esm.sh/x@1.0.0.js',
			'https://esm.sh/x@1.0.0',
			'/vendor/cdn/jsdelivr/npm/x@1.0.0/_esm.js',
			'https://cdn.jsdelivr.net/npm/x@1.0.0/+esm',
		]);
	});
	it('memoises per list so a second call does not re-import', async () => {
		const importer = vi.fn(async () => ({ v: 1 }));
		const a = loadModule(['https://esm.sh/memo@2.0.0'], { importer });
		const b = loadModule(['https://esm.sh/memo@2.0.0'], { importer });
		expect(a).toBe(b);
		await a;
		expect(importer).toHaveBeenCalledTimes(1);
	});
	it('rejects with a typed error naming everything it tried', async () => {
		const importer = vi.fn(async () => {
			throw new Error('nope');
		});
		const err = await loadModule('https://esm.sh/dead@9.9.9', { importer }).catch((e) => e);
		expect(err.code).toBe('module_unavailable');
		expect(err.hosts).toEqual(['/vendor/cdn/esm.sh/dead@9.9.9.js', 'esm.sh']);
		// A failed chain is not memoised: a retry tries again.
		const importer2 = vi.fn(async () => ({ ok: true }));
		await expect(loadModule('https://esm.sh/dead@9.9.9', { importer: importer2 })).resolves.toEqual({ ok: true });
	});
	it('treats a hung import as failed after the deadline and moves on', async () => {
		vi.useFakeTimers();
		const importer = vi.fn((url) => (url.startsWith('/vendor/') ? new Promise(() => {}) : Promise.resolve({ fast: url })));
		const p = loadModule('https://esm.sh/slow@1.0.0', { importer, timeoutMs: 50 });
		await vi.advanceTimersByTimeAsync(60);
		await expect(p).resolves.toEqual({ fast: 'https://esm.sh/slow@1.0.0' });
		vi.useRealTimers();
	});
});
describe('loadScript', () => {
	it('falls through to the next mirror on error and resolves the global', async () => {
		const p = loadScript(['https://a.example/x.js', 'https://b.example/x.js'], { globalName: 'TestGlobalX' });
		await Promise.resolve();
		const first = document.querySelector('script[src="https://a.example/x.js"]');
		expect(first).not.toBeNull();
		first.onerror();
		await Promise.resolve();
		await Promise.resolve();
		const second = document.querySelector('script[src="https://b.example/x.js"]');
		expect(second).not.toBeNull();
		globalThis.TestGlobalX = { ready: true };
		second.onload();
		await expect(p).resolves.toEqual({ ready: true });
		delete globalThis.TestGlobalX;
	});
	it('rejects with the hosts tried when every mirror errors', async () => {
		const p = loadScript(['https://c.example/y.js']);
		await Promise.resolve();
		document.querySelector('script[src="https://c.example/y.js"]').onerror();
		const err = await p.catch((e) => e);
		expect(err.code).toBe('module_unavailable');
		expect(err.hosts).toEqual(['c.example']);
	});
});
