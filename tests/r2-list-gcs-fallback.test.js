/**
 * Prefix listings must see the GCS fallback bucket.
 *
 * Since 2026-11-14 Cloudflare rejects every R2 credential we hold, and writes
 * land in the GCS fallback bucket (STORAGE_FALLBACK_BUCKET). Every read helper
 * in r2.js falls back, but listObjectsPage() only ever asked R2. Each prefix
 * sweep therefore threw `Unauthorized` and saw nothing the outage had written:
 * `npm run pq:backfill -- --prod-env` died on the provenance/ listing
 * (2026-12-08), the forge purge drain never reached a diverted object, and the
 * anon-upload sweep listed nothing.
 *
 * The listing now walks R2 first, then the fallback bucket, with the store
 * carried in the continuation token. A refusal from R2 hides only R2's half.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const send = vi.fn();
vi.mock('@aws-sdk/client-s3', () => {
	class Cmd {
		constructor(input) {
			this.input = input;
			this.kind = this.constructor.name;
		}
	}
	class GetObjectCommand extends Cmd {}
	class PutObjectCommand extends Cmd {}
	class DeleteObjectCommand extends Cmd {}
	class HeadObjectCommand extends Cmd {}
	class CopyObjectCommand extends Cmd {}
	class ListObjectsV2Command extends Cmd {}
	return {
		S3Client: class {
			send(...a) {
				return send(...a);
			}
		},
		GetObjectCommand,
		PutObjectCommand,
		DeleteObjectCommand,
		HeadObjectCommand,
		CopyObjectCommand,
		ListObjectsV2Command,
	};
});
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async () => 'https://signed.example/x' }));
vi.mock('../api/_lib/gcp-auth.js', () => ({ getGcpAccessToken: async () => 'test-token' }));

beforeAll(() => {
	Object.assign(process.env, {
		S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
		S3_BUCKET: 'test-bucket',
		S3_PUBLIC_DOMAIN: 'https://pub-example.r2.dev',
		S3_ACCESS_KEY_ID: 'revoked-key',
		S3_SECRET_ACCESS_KEY: 'revoked-secret',
	});
});

const { listObjectsPage, resetR2CredentialCooldown } = await import('../api/_lib/r2.js');

function unauthorized() {
	const err = new Error('Unauthorized');
	err.name = 'Unauthorized';
	err.Code = 'Unauthorized';
	err.$metadata = { httpStatusCode: 401 };
	return err;
}

/** A GCS JSON-API listing response. */
function gcsPage(names, nextPageToken) {
	return new Response(
		JSON.stringify({
			items: names.map((name) => ({ name, size: '10', updated: '2026-12-01T00:00:00Z' })),
			...(nextPageToken ? { nextPageToken } : {}),
		}),
		{ status: 200, headers: { 'content-type': 'application/json' } },
	);
}

async function walk(prefix) {
	const keys = [];
	let token;
	for (let i = 0; i < 20; i++) {
		const page = await listObjectsPage({ prefix, continuationToken: token });
		for (const o of page.objects) keys.push(o.key);
		token = page.nextToken;
		if (!token) break;
	}
	return keys;
}

let fetchMock;
beforeEach(() => {
	send.mockReset();
	resetR2CredentialCooldown();
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	process.env.STORAGE_FALLBACK_BUCKET = 'three-ws-storage-fallback';
});
afterEach(() => {
	vi.unstubAllGlobals();
	delete process.env.STORAGE_FALLBACK_BUCKET;
});

describe('listObjectsPage with a GCS fallback bucket', () => {
	it('lists the fallback bucket when R2 refuses the credential', async () => {
		send.mockRejectedValue(unauthorized());
		fetchMock.mockResolvedValueOnce(gcsPage(['provenance/a.json'], 'g2')).mockResolvedValueOnce(gcsPage(['provenance/b.json']));

		expect(await walk('provenance/')).toEqual(['provenance/a.json', 'provenance/b.json']);
		const url = new URL(fetchMock.mock.calls[0][0]);
		expect(url.pathname).toBe('/storage/v1/b/three-ws-storage-fallback/o');
		expect(url.searchParams.get('prefix')).toBe('provenance/');
		expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('pageToken')).toBe('g2');
	});

	it('walks every R2 page, then the fallback bucket, so diverted objects are swept too', async () => {
		send
			.mockResolvedValueOnce({ Contents: [{ Key: 'forge/x/1.glb', Size: 5 }], IsTruncated: true, NextContinuationToken: 'r2' })
			.mockResolvedValueOnce({ Contents: [{ Key: 'forge/x/2.glb', Size: 5 }], IsTruncated: false });
		fetchMock.mockResolvedValueOnce(gcsPage(['forge/x/3.glb']));

		expect(await walk('forge/x/')).toEqual(['forge/x/1.glb', 'forge/x/2.glb', 'forge/x/3.glb']);
		expect(send.mock.calls[1][0].input.ContinuationToken).toBe('r2');
	});

	it('still throws when neither store can list, so a sweep reports the outage', async () => {
		send.mockRejectedValue(unauthorized());
		fetchMock.mockResolvedValue(new Response('denied', { status: 403 }));
		await expect(listObjectsPage({ prefix: 'p/' })).rejects.toThrow(/Unauthorized/);
	});
});

describe('listObjectsPage without a fallback bucket', () => {
	it('lists R2 alone and propagates its refusal, exactly as before', async () => {
		delete process.env.STORAGE_FALLBACK_BUCKET;
		send.mockResolvedValueOnce({ Contents: [{ Key: 'k', Size: 1 }], IsTruncated: false });
		expect(await listObjectsPage({ prefix: '' })).toEqual({ objects: [{ key: 'k', size: 1, lastModified: null }], nextToken: null });

		send.mockRejectedValueOnce(unauthorized());
		await expect(listObjectsPage({ prefix: '' })).rejects.toThrow(/Unauthorized/);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
