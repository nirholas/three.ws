// Turnaround views for multi-view reconstruction (synthesizeTurnaroundViews in
// api/_mcp3d/text-to-image.js). The painter used to run only on the Vertex
// edit lane, so with no Google Cloud project it returned nothing and every
// self-host job fell back to one view. Grok Imagine editing now paints the
// side and back views when Vertex is not configured, or first when
// FORGE_REF_IMAGE_PROVIDER=xai. Grok paints only for an account with an xAI
// key: its own saved key, or the platform key for internal accounts.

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

// The real rule in api/_lib/xai-access.js over a stand-in users table and
// saved-key store.
const access = vi.hoisted(() => ({ admin: true, ownKey: null }));
vi.mock('../api/_lib/agent-grok-key.js', () => ({ loadOwnerGrokKey: async () => access.ownKey }));
vi.mock('../api/_lib/db.js', () => ({ sql: async () => [{ id: 'user-1', wallet_address: null, is_admin: access.admin }] }));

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
const JOB = { count: 2, userId: 'user-1' };
const saved = process.env.FORGE_REF_IMAGE_PROVIDER;

beforeEach(() => {
	vertex.configured = false;
	vertex.calls.length = 0;
	xai.configured = true;
	xai.calls.length = 0;
	xai.fail.clear();
	stored.length = 0;
	access.admin = true;
	access.ownKey = null;
	delete process.env.FORGE_REF_IMAGE_PROVIDER;
});

afterEach(() => {
	if (saved === undefined) delete process.env.FORGE_REF_IMAGE_PROVIDER;
	else process.env.FORGE_REF_IMAGE_PROVIDER = saved;
});

describe('synthesizeTurnaroundViews', () => {
	it('paints the side and back views with Grok when Vertex is not configured', async () => {
		const views = await synthesizeTurnaroundViews(FRONT, JOB);
		expect(views).toEqual(['https://three.ws/cdn/forge/refs/grok-1.png', 'https://three.ws/cdn/forge/refs/grok-2.png']);
		expect(xai.calls).toHaveLength(2);
		expect(xai.calls[0].sources).toEqual([FRONT]);
		expect(xai.calls[0].prompt).toMatch(/left side profile/);
		expect(xai.calls[1].prompt).toMatch(/directly behind/);
		expect(xai.calls[0].opts.track).toMatchObject({ tool: 'forge_turnaround_view', userId: 'user-1' });
		expect(xai.calls[0].opts.apiKey).toBeUndefined();
		expect(stored.every((s) => s.opts?.generated === true)).toBe(true);
	});

	it('keeps the views that worked when one Grok edit is refused', async () => {
		xai.fail.add(1);
		const views = await synthesizeTurnaroundViews(FRONT, JOB);
		expect(views).toEqual(['https://three.ws/cdn/forge/refs/grok-1.png']);
	});

	it('still prefers Vertex when it is configured and no provider is chosen', async () => {
		vertex.configured = true;
		const views = await synthesizeTurnaroundViews(FRONT, JOB);
		expect(vertex.calls).toHaveLength(2);
		expect(xai.calls).toHaveLength(0);
		expect(views).toHaveLength(2);
	});

	it('uses Grok first when FORGE_REF_IMAGE_PROVIDER=xai, even with Vertex configured', async () => {
		vertex.configured = true;
		process.env.FORGE_REF_IMAGE_PROVIDER = 'xai';
		await synthesizeTurnaroundViews(FRONT, JOB);
		expect(xai.calls).toHaveLength(2);
		expect(vertex.calls).toHaveLength(0);
	});

	it('paints nothing on the platform key for an account that is not internal', async () => {
		access.admin = false;
		expect(await synthesizeTurnaroundViews(FRONT, JOB)).toEqual([]);
		expect(xai.calls).toHaveLength(0);
	});

	it('paints nothing with Grok for a job that has no account', async () => {
		expect(await synthesizeTurnaroundViews(FRONT, { count: 2 })).toEqual([]);
		expect(xai.calls).toHaveLength(0);
	});

	it("paints on the account's own saved xAI key, even with no platform key", async () => {
		access.admin = false;
		access.ownKey = 'xai-user-own-key';
		xai.configured = false;
		const views = await synthesizeTurnaroundViews(FRONT, JOB);
		expect(views).toHaveLength(2);
		expect(xai.calls.map((c) => c.opts.apiKey)).toEqual(['xai-user-own-key', 'xai-user-own-key']);
	});

	it('falls back to Vertex when FORGE_REF_IMAGE_PROVIDER=xai but the account has no xAI key', async () => {
		vertex.configured = true;
		access.admin = false;
		process.env.FORGE_REF_IMAGE_PROVIDER = 'xai';
		expect(await synthesizeTurnaroundViews(FRONT, JOB)).toHaveLength(2);
		expect(xai.calls).toHaveLength(0);
		expect(vertex.calls).toHaveLength(2);
	});

	it('returns no views when neither painter is configured', async () => {
		xai.configured = false;
		expect(await synthesizeTurnaroundViews(FRONT, JOB)).toEqual([]);
	});
});
