import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgeHref, isBuilderOffline, isFileMissing } from '../src/cad/offline.js';

afterEach(() => vi.unstubAllGlobals());

describe('CAD Forge while its builder is offline', () => {
	it('carries the typed prompt to Forge', () => {
		const url = new URL(forgeHref({ prompt: '  Knob & 6 mm shaft ', photos: 2 }), 'https://three.ws');
		expect(url.pathname).toBe('/forge');
		expect(url.searchParams.get('prompt')).toBe('Knob & 6 mm shaft');
	});

	it('opens the photo tab when there are only photos, and plain Forge when there is nothing', () => {
		expect(forgeHref({ prompt: ' ', photos: 1 })).toBe('/forge?mode=image');
		expect(forgeHref()).toBe('/forge');
	});

	it('knows the two codes the API uses for a missing builder', () => {
		expect(isBuilderOffline({ code: 'cad_unavailable' })).toBe(true);
		expect(isBuilderOffline({ code: 'unconfigured' })).toBe(true);
		expect(isBuilderOffline({ code: 'writer_unavailable' })).toBe(false);
		expect(isBuilderOffline(new Error('network'))).toBe(false);
	});
});

describe('stored part files', () => {
	const answer = (impl) => vi.stubGlobal('fetch', vi.fn(impl));

	it('calls a file missing only on a 404', async () => {
		answer(async () => ({ status: 404 }));
		expect(await isFileMissing('/cdn/cad/x/part.step')).toBe(true);
		expect(fetch).toHaveBeenCalledWith('/cdn/cad/x/part.step', { method: 'HEAD' });
		for (const status of [200, 429, 503]) {
			answer(async () => ({ status }));
			expect(await isFileMissing('/f')).toBe(false);
		}
	});

	it('keeps the link when the check itself fails', async () => {
		answer(async () => {
			throw new TypeError('offline');
		});
		expect(await isFileMissing('/f')).toBe(false);
	});
});
