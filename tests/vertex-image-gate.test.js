// The Oracle server has GOOGLE_CLOUD_PROJECT and no GCP credential. The Vertex
// text-to-image rung used to switch on for the project alone, fail its token
// exchange on real prompts and sit in health as a tripped breaker
// (`image_rung:vertex`, production, 2026-12-27). Without a credential it is
// unconfigured everywhere: the ladder, the health view and the lane report.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const token = vi.fn(async () => {
	throw new Error('No GCP credentials found');
});
vi.mock('../api/_lib/gcp-auth.js', () => ({ getGcpAccessToken: (...a) => token(...a), gcpAuthConfigured: () => false }));
vi.mock('../api/_lib/redis.js', () => ({ getRedis: () => null }));

const { vertexImageConfigured } = await import('../api/_lib/gcp-credentials.js');
const { describeImageLadder, resetImageRungBreakers } = await import('../api/_lib/image-rung-breaker.js');
const { imageLaneConfig, imageLaneHealth } = await import('../api/_lib/ai-image-lanes.js');
const { textToImage } = await import('../api/_mcp3d/text-to-image.js');
const { healthVerdict } = await import('../api/_lib/forge-health.js');

const KEYS = ['GOOGLE_CLOUD_PROJECT', 'GCP_SERVICE_ACCOUNT_JSON', 'GOOGLE_APPLICATION_CREDENTIALS', 'K_SERVICE', 'GCE_METADATA_HOST', 'VERTEX_IMAGEN_ENABLED', 'VERTEX_IMAGEN_FIRST', 'NVIDIA_API_KEY', 'HF_TOKEN', 'REPLICATE_API_TOKEN', 'HOME', 'USERPROFILE'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;

beforeEach(async () => {
	for (const k of KEYS) delete process.env[k];
	process.env.HOME = '/nonexistent';
	process.env.GOOGLE_CLOUD_PROJECT = 'three-ws';
	token.mockClear();
	await resetImageRungBreakers();
});
afterEach(() => {
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	globalThis.fetch = realFetch;
});

const vertexRung = async () => (await describeImageLadder()).find((r) => r.rung === 'vertex');

describe('a GCP project with no credential', () => {
	it('is not a Vertex image rung anywhere', async () => {
		globalThis.fetch = vi.fn(async () => new Response(null, { status: 200 }));
		expect(vertexImageConfigured()).toBe(false);
		expect(imageLaneConfig().vertex).toBe(false);
		expect((await imageLaneHealth()).lanes.vertex).toMatchObject({ configured: false, status: 'unconfigured', detail: expect.stringMatching(/GCP_SERVICE_ACCOUNT_JSON not set/) });
		expect(await vertexRung()).toMatchObject({ configured: false, state: 'unconfigured' });
	});

	it('is never asked for an image, so no breaker opens and health has no Vertex reason', async () => {
		globalThis.fetch = vi.fn(async () => new Response('down', { status: 500 }));
		await textToImage('a red chair').catch(() => null);
		expect(token).not.toHaveBeenCalled();
		const imageLadder = await describeImageLadder();
		expect(imageLadder.find((r) => r.rung === 'vertex').state).toBe('unconfigured');
		expect(healthVerdict({ imageLadder }).reasons.map((r) => r.component)).not.toContain('image_rung:vertex');
	});
});

describe('with a credential', () => {
	beforeEach(() => {
		process.env.GCP_SERVICE_ACCOUNT_JSON = '{"client_email":"a@b","private_key":"k"}';
	});

	it('is a rung again', async () => {
		expect(vertexImageConfigured()).toBe(true);
		expect(await vertexRung()).toMatchObject({ configured: true, state: 'closed' });
	});

	it('VERTEX_IMAGEN_ENABLED=0 still turns it off', () => {
		process.env.VERTEX_IMAGEN_ENABLED = '0';
		expect(vertexImageConfigured()).toBe(false);
		expect(imageLaneConfig().vertex).toBe(false);
	});
});
