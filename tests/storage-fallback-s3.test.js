/**
 * The storage fallback on an S3-compatible bucket.
 *
 * R2 has refused the production credential since 2026-11-14 and the GCS fallback
 * went with the Google Cloud account on 2026-12-10, so finished Forge models had
 * nowhere to go. The fallback now also speaks S3. The signer is checked against
 * the AWS SDK, which is the reference every S3-compatible store is built for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { SignatureV4 } from '@smithy/signature-v4';
import {
	fallbackCanPresign,
	fallbackCopy,
	fallbackGet,
	fallbackHead,
	fallbackList,
	fallbackPresignPut,
	fallbackPut,
	fallbackPutIfGeneration,
} from '../api/_lib/storage-fallback.js';
import { parseS3List, presignS3Put, s3FallbackConfig, signS3Request } from '../api/_lib/storage-fallback-s3.js';

// The hash the SDK signer takes as a dependency, on node:crypto.
class Sha256 {
	constructor(secret) {
		this.hash = secret ? createHmac('sha256', secret) : createHash('sha256');
	}
	update(chunk) {
		this.hash.update(chunk);
	}
	async digest() {
		return this.hash.digest();
	}
}

const ENV = {
	STORAGE_FALLBACK_BUCKET: 'models',
	STORAGE_FALLBACK_S3_ENDPOINT: 'https://store.example.com',
	STORAGE_FALLBACK_S3_REGION: 'us-sanjose-1',
	STORAGE_FALLBACK_S3_ACCESS_KEY_ID: 'test-key-id',
	STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY: 'test-secret',
	GCP_SERVICE_ACCOUNT_JSON: '',
};
const NOW = new Date('2026-12-15T18:00:00.000Z');

let fetchSpy;
beforeEach(() => {
	for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
	fetchSpy = vi.fn(async () => new Response('', { status: 200, headers: { etag: '"v1"' } }));
	vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe('signing', () => {
	it.each(['forge/a.glb', "u/it's (1)/a b+c!.glb", 'models/é.glb'])('presigns %s exactly as the AWS SDK signer does', async (key) => {
		const signer = new SignatureV4({
			service: 's3',
			region: 'us-sanjose-1',
			credentials: { accessKeyId: 'test-key-id', secretAccessKey: 'test-secret' },
			sha256: Sha256,
			uriEscapePath: false,
			applyChecksum: false,
		});
		const ours = new URL(presignS3Put(s3FallbackConfig(), { bucket: 'models', key, contentType: 'model/gltf-binary', now: NOW }));
		const reference = await signer.presign(
			{
				method: 'PUT',
				protocol: 'https:',
				hostname: 'store.example.com',
				path: ours.pathname,
				query: {},
				headers: { host: 'store.example.com', 'content-type': 'model/gltf-binary', 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
			},
			{ expiresIn: 300, signingDate: NOW, signableHeaders: new Set(['host', 'content-type']), unsignableHeaders: new Set(['x-amz-content-sha256']), unhoistableHeaders: new Set(['x-amz-content-sha256']) },
		);
		expect(ours.searchParams.get('X-Amz-SignedHeaders')).toBe(reference.query['X-Amz-SignedHeaders']);
		expect(ours.searchParams.get('X-Amz-Signature')).toBe(reference.query['X-Amz-Signature']);
	});

	it('signs object calls exactly as the AWS SDK signer does', async () => {
		const signer = new SignatureV4({
			service: 's3',
			region: 'us-sanjose-1',
			credentials: { accessKeyId: 'test-key-id', secretAccessKey: 'test-secret' },
			sha256: Sha256,
			uriEscapePath: false,
			applyChecksum: false,
		});
		const headers = { 'content-type': 'model/gltf-binary', 'content-md5': 'abc=', 'x-amz-meta-job': 'j  1' };
		const query = { 'list-type': '2', prefix: "it's/a b", 'continuation-token': 'p=1&2' };
		const ours = signS3Request(s3FallbackConfig(), { method: 'GET', bucket: 'models', query, headers, now: NOW });
		const reference = await signer.sign(
			{
				method: 'GET',
				protocol: 'https:',
				hostname: 'store.example.com',
				path: '/models',
				query,
				headers: { ...headers, host: 'store.example.com', 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
			},
			{ signingDate: NOW },
		);
		expect(ours.headers.authorization).toBe(reference.headers.authorization);
	});

	it('signs the headers the store acts on and never sends the secret', () => {
		const { url, headers } = signS3Request(s3FallbackConfig(), {
			method: 'PUT',
			bucket: 'models',
			key: 'a.glb',
			headers: { 'content-type': 'model/gltf-binary', 'content-md5': 'q==', 'x-amz-meta-owner': 'u1', range: 'bytes=0-1' },
			now: NOW,
		});
		expect(url).toBe('https://store.example.com/models/a.glb');
		expect(headers.authorization).toContain('SignedHeaders=content-md5;content-type;host;x-amz-content-sha256;x-amz-date;x-amz-meta-owner,');
		expect(JSON.stringify({ url, headers })).not.toContain('test-secret');
	});

	it('says what is missing instead of falling through to Google credentials', async () => {
		vi.stubEnv('STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY', '');
		await expect(fallbackPut({ key: 'a', body: 'x', contentType: 'text/plain' })).rejects.toThrow(/STORAGE_FALLBACK_S3_ENDPOINT/);
		expect(await fallbackCanPresign()).toBe(false);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('can presign without any Google identity', async () => {
		expect(await fallbackCanPresign()).toBe(true);
		expect(await fallbackPresignPut({ key: 'up/x.glb', contentType: 'model/gltf-binary' })).toMatch(/^https:\/\/store\.example\.com\/models\/up\/x\.glb\?X-Amz-/);
	});
});

describe('object calls', () => {
	const sent = () => {
		const [url, init] = fetchSpy.mock.calls.at(-1);
		return { url, method: init.method, headers: init.headers };
	};

	it('stores the type, checksum and metadata under S3 names', async () => {
		await fallbackPut({ key: 'forge/a.glb', body: Buffer.from('glTF'), contentType: 'model/gltf-binary', metadata: { Job: 'j1' }, contentMd5: 'abc=' });
		expect(sent()).toMatchObject({
			url: 'https://store.example.com/models/forge/a.glb',
			method: 'PUT',
			headers: { 'content-type': 'model/gltf-binary', 'content-md5': 'abc=', 'x-amz-meta-job': 'j1' },
		});
		expect(Object.keys(sent().headers).some((h) => h.startsWith('x-goog'))).toBe(false);
	});

	it('reads metadata and the version back', async () => {
		fetchSpy.mockResolvedValue(new Response('{}', { status: 200, headers: { etag: '"v7"', 'x-amz-meta-job': 'j1', 'content-type': 'application/json' } }));
		expect(await fallbackGet('k')).toMatchObject({ metadata: { job: 'j1' }, generation: '"v7"', contentType: 'application/json' });
		fetchSpy.mockResolvedValue(new Response(null, { status: 404 }));
		expect(await fallbackHead('k')).toBeNull();
	});

	it('turns generation preconditions into ETag preconditions', async () => {
		expect(await fallbackPutIfGeneration({ key: 'k', body: '{}', ifGenerationMatch: '0' })).toBe('"v1"');
		expect(sent().headers['if-none-match']).toBe('*');
		await fallbackPutIfGeneration({ key: 'k', body: '{}', ifGenerationMatch: '"v1"' });
		expect(sent().headers['if-match']).toBe('"v1"');
		for (const status of [412, 409]) {
			fetchSpy.mockResolvedValue(new Response('', { status }));
			expect(await fallbackPutIfGeneration({ key: 'k', body: '{}', ifGenerationMatch: '"v1"' })).toBeNull();
		}
	});

	it('copies inside the bucket', async () => {
		await fallbackCopy({ fromKey: 'a b.glb', toKey: 'c.glb' });
		expect(sent().headers['x-amz-copy-source']).toBe('/models/a%20b.glb');
	});

	it('lists pages', async () => {
		const xml =
			'<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>n&amp;1</NextContinuationToken>' +
			'<Contents><Key>forge/a&amp;b.glb</Key><LastModified>2026-12-15T10:00:00.000Z</LastModified><Size>12</Size></Contents></ListBucketResult>';
		fetchSpy.mockResolvedValue(new Response(xml));
		const page = await fallbackList({ prefix: 'forge/', pageToken: 'p=1' });
		expect(page).toEqual({ objects: [{ key: 'forge/a&b.glb', size: 12, lastModified: new Date('2026-12-15T10:00:00.000Z') }], nextToken: 'n&1' });
		expect(sent().url).toContain('continuation-token=p%3D1');
		expect(parseS3List('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>')).toEqual({ objects: [], nextToken: null });
	});
});
