// Turnaround views for multi-view reconstruction (synthesizeTurnaroundViews in
// api/_mcp3d/text-to-image.js). The painter used to run only on the Vertex
// edit lane, so with no Google Cloud project it returned nothing and every
// self-host job fell back to one view. Grok Imagine editing now paints the
// side and back views when Vertex is not configured, or first when
// FORGE_REF_IMAGE_PROVIDER=xai.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const vertex = { configured: false, calls: [] };
vi.mock('../api/_mcp3d/vertex-imagen.js', () => ({
	isConfigured: () => vertex.configured,
	editImage: async (url, instruction) => {
		vertex.calls.push({ url, instruction });
		return { imageUrl: `https://three.ws/cdn/forge/refs/vertex-${vertex.calls.length}.png` };
	},
}));

const xai = { configured: true, calls: [], fail: new Set() };
vi.mock('../api/_lib/xai-image.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		xaiImageConfigured: () => xai.configured,
		editXaiImage: async (prompt, sources, opts) => {
			xai.calls.push({ prompt, sources, opts });
			if (xai.fail.has(xai.calls.length)) throw new real.XaiImageError('refused', 'filtered');
			// A real 1x1 PNG: the persist step stores genuine image bytes.
			const bytes = Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
				'base64',
			);
			return { bytes, b64: bytes.toString('base64'), mime: 'image/png', model: 'grok-imagine-image-2.0' };
		},
	};
});

const stored = [];
vi.mock('../api/_lib/image-persist.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		persistImageBytes: async (bytes, opts) => {
			stored.push({ bytes, opts });
			return `https://three.ws/cdn/forge/refs/grok-${stored.length}.png`;
		},
	};
});

const { synthesizeTurnaroundViews } = await import('../api/_mcp3d/text-to-image.js');

const FRONT = 'https://three.ws/cdn/forge/refs/front.png';
const saved = process.env.FORGE_REF_IMAGE_PROVIDER;

beforeEach(() => {
	vertex.configured = false;
	vertex.calls.length = 0;
	xai.configured = true;
	xai.calls.length = 0;
	xai.fail.clear();
	stored.length = 0;
	delete process.env.FORGE_REF_IMAGE_PROVIDER;
});

afterEach(() => {
	if (saved === undefined) delete process.env.FORGE_REF_IMAGE_PROVIDER;
	else process.env.FORGE_REF_IMAGE_PROVIDER = saved;
});

describe('synthesizeTurnaroundViews', () => {
	it('paints the side and back views with Grok when Vertex is not configured', async () => {
		const views = await synthesizeTurnaroundViews(FRONT, { count: 2 });
		expect(views).toEqual(['https://three.ws/cdn/forge/refs/grok-1.png', 'https://three.ws/cdn/forge/refs/grok-2.png']);
		expect(xai.calls).toHaveLength(2);
		expect(xai.calls[0].sources).toEqual([FRONT]);
		expect(xai.calls[0].prompt).toMatch(/left side profile/);
		expect(xai.calls[1].prompt).toMatch(/directly behind/);
		expect(xai.calls[0].opts.track).toMatchObject({ tool: 'forge_turnaround_view' });
		expect(stored.every((s) => s.opts?.generated === true)).toBe(true);
	});

	it('keeps the views that worked when one Grok edit is refused', async () => {
		xai.fail.add(1);
		const views = await synthesizeTurnaroundViews(FRONT, { count: 2 });
		expect(views).toEqual(['https://three.ws/cdn/forge/refs/grok-1.png']);
	});

	it('still prefers Vertex when it is configured and no provider is chosen', async () => {
		vertex.configured = true;
		const views = await synthesizeTurnaroundViews(FRONT, { count: 2 });
		expect(vertex.calls).toHaveLength(2);
		expect(xai.calls).toHaveLength(0);
		expect(views).toHaveLength(2);
	});

	it('uses Grok first when FORGE_REF_IMAGE_PROVIDER=xai, even with Vertex configured', async () => {
		vertex.configured = true;
		process.env.FORGE_REF_IMAGE_PROVIDER = 'xai';
		await synthesizeTurnaroundViews(FRONT, { count: 2 });
		expect(xai.calls).toHaveLength(2);
		expect(vertex.calls).toHaveLength(0);
	});

	it('returns no views when neither painter is configured', async () => {
		xai.configured = false;
		expect(await synthesizeTurnaroundViews(FRONT, { count: 2 })).toEqual([]);
	});
});
