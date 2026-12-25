// The Forge "This browser" engine (src/forge-browser-engine.js): whether a
// device is offered it, what the wait meter may claim, and that every way it can
// fail has words.
import { describe, expect, it, vi } from 'vitest';
import {
	browserDownloadText,
	browserErrorCopy,
	browserProblemText,
	browserProgress,
	createBrowserEngine,
} from '../src/forge-browser-engine.js';
import { SUPPORT_COPY } from '../src/forge-local/copy.js';

const TOTAL = 485_000_000;

function parts(overrides = {}) {
	return {
		detectSupport: async () => null,
		buildOnDevice: async () => ({ glb: new Uint8Array([1, 2, 3]).buffer, triangles: 12, timings: {} }),
		savedModelBytes: async () => 0,
		totalBytes: TOTAL,
		availableQualities: () => ['low', 'medium', 'high'],
		preparePhoto: async () => ({ cutout: new Blob(['cut']) }),
		...overrides,
	};
}

describe('createBrowserEngine', () => {
	it('is offered until the device is known not to run it, then says why', async () => {
		const onChange = vi.fn();
		const engine = createBrowserEngine({ onChange, load: async () => parts({ detectSupport: async () => 'gpu_small' }) });
		expect(engine.available).toBe(true);
		await expect(engine.check()).resolves.toBe('gpu_small');
		expect(engine.available).toBe(false);
		expect(onChange).toHaveBeenCalled();
	});

	it('asks the device once however often it is checked', async () => {
		const detectSupport = vi.fn(async () => null);
		const engine = createBrowserEngine({ load: async () => parts({ detectSupport }) });
		await Promise.all([engine.check(), engine.check()]);
		await engine.check();
		expect(detectSupport).toHaveBeenCalledTimes(1);
		expect(engine.problem).toBeNull();
	});

	it('counts a graphics adapter that never answers as no usable card', async () => {
		const engine = createBrowserEngine({ load: async () => parts({ detectSupport: () => new Promise(() => {}) }), supportWaitMs: 10 });
		await expect(engine.check()).resolves.toBe('gpu');
	});

	it('does not blame the device when its own code failed to load, and tries again', async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(parts());
		const engine = createBrowserEngine({ load });
		await expect(engine.check()).resolves.toBeUndefined();
		expect(engine.available).toBe(true);
		await expect(engine.check()).resolves.toBeNull();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it('names a photo with no object instead of building from nothing', async () => {
		const engine = createBrowserEngine({ load: async () => parts({ preparePhoto: async () => ({ cutout: null }) }) });
		await expect(engine.cutOut(new Blob(['x']))).rejects.toMatchObject({ code: 'no_subject' });
	});

	it('returns a GLB blob and re-reads what is saved after a build', async () => {
		let saved = 0;
		const engine = createBrowserEngine({
			load: async () =>
				parts({
					savedModelBytes: async () => saved,
					buildOnDevice: async () => {
						saved = TOTAL;
						return { glb: new Uint8Array([1, 2, 3]).buffer, triangles: 12, timings: {} };
					},
				}),
		});
		const { blob, triangles } = await engine.build(new Blob(['cut']));
		expect(blob.type).toBe('model/gltf-binary');
		expect(blob.size).toBe(3);
		expect(triangles).toBe(12);
		await vi.waitFor(() => expect(engine.savedBytes).toBe(TOTAL));
	});

	it('builds at the quality picked in the composer', async () => {
		const buildOnDevice = vi.fn(async () => ({ glb: new ArrayBuffer(1), triangles: 1, timings: {} }));
		const engine = createBrowserEngine({ load: async () => parts({ buildOnDevice }) });
		for (const tier of ['draft', 'standard', 'high']) await engine.build(new Blob(['cut']), { tier });
		expect(buildOnDevice.mock.calls.map(([, opts]) => opts.quality)).toEqual(['low', 'medium', 'high']);
	});

	it('offers only the tiers the device can hold', async () => {
		const engine = createBrowserEngine({ load: async () => parts({ availableQualities: () => ['low', 'medium'] }) });
		expect(engine.tiers).toEqual(['draft', 'standard', 'high']);
		await engine.check();
		expect(engine.tiers).toEqual(['draft', 'standard']);
	});

	it('does not start a build that was stopped while the engine loaded', async () => {
		const buildOnDevice = vi.fn();
		const engine = createBrowserEngine({ load: async () => parts({ buildOnDevice }) });
		const stop = new AbortController();
		stop.abort();
		await expect(engine.build(new Blob(['cut']), { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
		expect(buildOnDevice).not.toHaveBeenCalled();
	});
});

describe('words', () => {
	it('explains every reason a device can be turned away for', () => {
		for (const reason of Object.keys(SUPPORT_COPY)) expect(browserProblemText(reason), reason).not.toBe('');
		expect(browserProblemText(null)).toBe('');
		expect(browserProblemText(undefined)).toBe('');
	});

	it('says what the first build downloads, and that a saved engine downloads nothing', () => {
		expect(browserDownloadText({ savedBytes: 0, totalBytes: TOTAL })).toMatch(/once \(485 MB\)/);
		expect(browserDownloadText({ savedBytes: 85_000_000, totalBytes: TOTAL })).toMatch(/remaining 400 MB/);
		expect(browserDownloadText({ savedBytes: TOTAL, totalBytes: TOTAL })).toMatch(/already downloaded/);
		expect(browserDownloadText({})).toBe('');
	});

	it('shows a percent only for a step that measures one', () => {
		expect(browserProgress({ stage: 'download', loaded: TOTAL / 2, total: TOTAL, network: true })).toMatchObject({ pct: 50 });
		expect(browserProgress({ stage: 'surface', loaded: 0.25, total: 1 }).pct).toBe(25);
		expect(browserProgress({ stage: 'paint', loaded: 0.5, total: 1 })).toEqual({ step: 'Painting the texture', pct: 50 });
		for (const stage of ['photo', 'start', 'shape']) expect(browserProgress({ stage }).pct, stage).toBeNull();
	});

	it('suggests a lower quality only where that could help', () => {
		expect(browserErrorCopy('worker_crashed', { lighter: true }).message).toMatch(/lower quality/);
		expect(browserErrorCopy('worker_crashed').message).not.toMatch(/lower quality/);
		expect(browserErrorCopy('no_subject', { lighter: true }).message).not.toMatch(/lower quality/);
	});

	it('has a title and a next step for every failure', () => {
		const codes = ['engine_load', 'model_download', 'model_checksum', 'no_subject', 'empty_surface', 'prep_timeout', 'worker_crashed', 'run_failed', undefined];
		for (const code of codes) {
			const copy = browserErrorCopy(code);
			expect(copy.title, String(code)).toBeTruthy();
			expect(copy.message, String(code)).toBeTruthy();
		}
	});
});
