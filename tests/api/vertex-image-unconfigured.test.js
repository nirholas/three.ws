// A server with GOOGLE_CLOUD_PROJECT set and no Google credential (production on
// Oracle since 2026-12-10) has no Vertex image lane. Until 2026-12-28 the image
// ladder still tried it, failed the token exchange, opened the breaker, and
// forge health read `image_rung:vertex: breaker open after repeated failures`.
// The chat chain got this gate in 8d8e9fcc03; this pins it for every image gate.

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('../../api/_lib/gcp-auth.js', async (orig) => ({
	...(await orig()),
	getGcpAccessToken: vi.fn(async () => {
		throw new Error('No GCP credentials found');
	}),
}));
vi.mock('../../api/_lib/image-persist.js', async (orig) => ({
	...(await orig()),
	persistImageBytes: vi.fn(async () => 'https://cdn.example/out.jpg'),
	persistImageBase64: vi.fn(async () => 'https://cdn.example/out.jpg'),
}));

const KEYS = [
	'GOOGLE_CLOUD_PROJECT', 'GCP_SERVICE_ACCOUNT_JSON', 'GOOGLE_APPLICATION_CREDENTIALS', 'K_SERVICE', 'GCE_METADATA_HOST', 'HOME',
	'USERPROFILE', 'VERTEX_IMAGEN_ENABLED', 'VERTEX_IMAGEN_FIRST', 'NVIDIA_API_KEY', 'HF_TOKEN', 'REPLICATE_API_TOKEN', 'LIVEPEER_FEDERATION_ENABLED',
];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const ORIGINAL_FETCH = globalThis.fetch;

const { getGcpAccessToken } = await import('../../api/_lib/gcp-auth.js');
const { vertexImageConfigured } = await import('../../api/_lib/gcp-credentials.js');
const { describeImageLadder, IMAGE_RUNG_KEYS } = await import('../../api/_lib/image-rung-breaker.js');
const { markProviderCooldown, clearProviderCooldown, providerCooldownUntil } = await import('../../api/_lib/provider-health.js');
const { textToImage } = await import('../../api/_mcp3d/text-to-image.js');
const vertex = await import('../../api/_mcp3d/vertex-imagen.js');
const { imageLaneConfig } = await import('../../api/_lib/ai-image-lanes.js');

let hosts = [];
beforeEach(async () => {
	for (const k of KEYS) delete process.env[k];
	process.env.HOME = '/nonexistent-home';
	process.env.GOOGLE_CLOUD_PROJECT = 'three-ws';
	getGcpAccessToken.mockClear();
	await clearProviderCooldown(IMAGE_RUNG_KEYS.vertex);
	hosts = [];
	globalThis.fetch = vi.fn(async (url) => {
		hosts.push(new URL(String(url)).host);
		return new Response('{}', { status: 503 });
	});
});
afterAll(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

const vertexRung = async () => (await describeImageLadder()).find((r) => r.rung === 'vertex');

describe('the Vertex image rung with a project and no credential', () => {
	it('is unconfigured on every surface that gates or reports it', async () => {
		expect(vertexImageConfigured()).toBe(false);
		expect(vertex.isConfigured()).toBe(false);
		expect(imageLaneConfig().vertex).toBe(false);
		expect(await vertexRung()).toMatchObject({ configured: false, state: 'unconfigured' });
	});

	it('is skipped by the ladder: no token exchange, no call, no breaker trip', async () => {
		for (let i = 0; i < 4; i += 1) await textToImage('a red teapot').catch(() => null);
		expect(getGcpAccessToken).not.toHaveBeenCalled();
		expect(hosts.filter((h) => /googleapis/.test(h))).toEqual([]);
		// The ladder itself still ran.
		expect(hosts.length).toBeGreaterThan(0);
		expect(await providerCooldownUntil(IMAGE_RUNG_KEYS.vertex)).toBeFalsy();
		expect(await vertexRung()).toMatchObject({ state: 'unconfigured' });
	});

	it('called directly, refuses as unconfigured without tripping the breaker', async () => {
		await expect(vertex.generateImage('a red teapot')).rejects.toMatchObject({ code: 'unconfigured' });
		await expect(vertex.editImage('data:image/png;base64,AAAA', 'blue')).rejects.toMatchObject({ code: 'unconfigured' });
		expect(getGcpAccessToken).not.toHaveBeenCalled();
		expect(await providerCooldownUntil(IMAGE_RUNG_KEYS.vertex)).toBeFalsy();
	});

	it('reads unconfigured even while a breaker opened before the gate is still standing', async () => {
		await markProviderCooldown(IMAGE_RUNG_KEYS.vertex, 1800, 'auth');
		expect(await vertexRung()).toMatchObject({ configured: false, state: 'unconfigured' });
	});
});

describe('the gate itself', () => {
	it('opens with a credential, and VERTEX_IMAGEN_ENABLED=0 still closes it', () => {
		process.env.GCP_SERVICE_ACCOUNT_JSON = '{"type":"service_account"}';
		expect(vertexImageConfigured()).toBe(true);
		for (const off of ['0', 'false', 'no', 'OFF']) {
			process.env.VERTEX_IMAGEN_ENABLED = off;
			expect(vertexImageConfigured()).toBe(false);
		}
		process.env.VERTEX_IMAGEN_ENABLED = '1';
		expect(vertexImageConfigured()).toBe(true);
	});

	it('an empty or "" credential value is not a credential', () => {
		for (const blank of ['', '  ', '""']) {
			process.env.GCP_SERVICE_ACCOUNT_JSON = blank;
			expect(vertexImageConfigured()).toBe(false);
		}
	});
});
