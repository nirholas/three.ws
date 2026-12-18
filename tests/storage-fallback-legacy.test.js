/**
 * The retired primary bucket's public domain as the last read rung.
 *
 * On 2026-12-18 the platform moved to a new R2 bucket on another Cloudflare
 * account. Objects written before the move live only in the old bucket, which
 * still serves them on its public r2.dev domain. A key that neither the new
 * bucket nor the fallback bucket holds must resolve from there, and nothing but
 * reads may ever touch it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fallbackGet, fallbackHead, fallbackPut, legacyPublicDomain } from '../api/_lib/storage-fallback.js';

const LEGACY = 'https://pub-old.r2.dev';
const ENV = {
	STORAGE_FALLBACK_BUCKET: 'models',
	STORAGE_FALLBACK_S3_ENDPOINT: 'https://store.example.com',
	STORAGE_FALLBACK_S3_REGION: 'us-sanjose-1',
	STORAGE_FALLBACK_S3_ACCESS_KEY_ID: 'test-key-id',
	STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY: 'test-secret',
	GCP_SERVICE_ACCOUNT_JSON: '',
	STORAGE_LEGACY_PUBLIC_DOMAIN: `${LEGACY}/`,
};

let calls;
function stubFetch(routes) {
	calls = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input, init = {}) => {
			const url = typeof input === 'string' ? input : input.url;
			calls.push({ url, method: init.method || 'GET' });
			for (const [prefix, respond] of routes) if (url.startsWith(prefix)) return respond(url, init);
			return new Response('', { status: 404 });
		}),
	);
}

beforeEach(() => {
	for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe('legacy public domain', () => {
	it('normalizes the configured domain and ignores a non-https one', () => {
		expect(legacyPublicDomain()).toBe(LEGACY);
		vi.stubEnv('STORAGE_LEGACY_PUBLIC_DOMAIN', 'http://pub-old.r2.dev');
		expect(legacyPublicDomain()).toBeNull();
		vi.stubEnv('STORAGE_LEGACY_PUBLIC_DOMAIN', '');
		expect(legacyPublicDomain()).toBeNull();
	});

	it('serves a key the fallback bucket lacks from the old public domain', async () => {
		stubFetch([[LEGACY, () => new Response('glb-bytes', { status: 200, headers: { 'content-type': 'model/gltf-binary' } })]]);
		const out = await fallbackGet('u/a b/model.glb');
		expect(out.body.toString()).toBe('glb-bytes');
		expect(out.contentType).toBe('model/gltf-binary');
		expect(calls.map((c) => c.url)).toEqual(['https://store.example.com/models/u/a%20b/model.glb', `${LEGACY}/u/a%20b/model.glb`]);
	});

	it('answers a HEAD from the old domain with the object size', async () => {
		stubFetch([[LEGACY, () => new Response(null, { status: 200, headers: { 'content-length': '42', 'content-type': 'image/png' } })]]);
		const head = await fallbackHead('thumb/x.png');
		expect(head.ContentLength).toBe(42);
		expect(calls.at(-1)).toEqual({ url: `${LEGACY}/thumb/x.png`, method: 'HEAD' });
	});

	it('stays a miss when the old domain lacks the key too', async () => {
		stubFetch([]);
		expect(await fallbackGet('gone.glb')).toBeNull();
	});

	it('never consults the old domain when the fallback bucket holds the key', async () => {
		stubFetch([['https://store.example.com/', () => new Response('fresh', { status: 200 })]]);
		const out = await fallbackGet('forge/new.glb');
		expect(out.body.toString()).toBe('fresh');
		expect(calls.some((c) => c.url.startsWith(LEGACY))).toBe(false);
	});

	it('is off when unset', async () => {
		vi.stubEnv('STORAGE_LEGACY_PUBLIC_DOMAIN', '');
		stubFetch([[LEGACY, () => new Response('old', { status: 200 })]]);
		expect(await fallbackGet('u/model.glb')).toBeNull();
		expect(calls.some((c) => c.url.startsWith(LEGACY))).toBe(false);
	});

	it('never writes to the old domain', async () => {
		stubFetch([['https://store.example.com/', () => new Response('', { status: 200, headers: { etag: '"v1"' } })]]);
		await fallbackPut({ key: 'forge/n.glb', body: Buffer.from('x'), contentType: 'model/gltf-binary' });
		expect(calls.some((c) => c.url.startsWith(LEGACY))).toBe(false);
	});
});
