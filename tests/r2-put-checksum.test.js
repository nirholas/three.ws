/**
 * A finished Forge model is only "done" once storage has verified the bytes it
 * stored are the bytes we sent (work order 172, task 2).
 *
 * putObject({ verify: true }) sends the body's MD5 as Content-MD5. R2 (S3) and
 * the GCS fallback bucket both recompute it on receipt and refuse the write on a
 * mismatch (S3 BadDigest, GCS 400), so a write that resolves is a write whose
 * checksum storage confirmed. Without `verify` the request is unchanged.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';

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
		S3_ACCESS_KEY_ID: 'key',
		S3_SECRET_ACCESS_KEY: 'secret',
	});
});

const r2mod = await import('../api/_lib/r2.js');
const { putObject } = r2mod;

const BODY = Buffer.from('glTF model bytes that must arrive intact');
const MD5 = createHash('md5').update(BODY).digest('base64');

function unauthorized() {
	const err = new Error('Unauthorized');
	err.name = 'Unauthorized';
	err.$metadata = { httpStatusCode: 401 };
	return err;
}

let gcsCalls;
beforeEach(() => {
	send.mockReset();
	r2mod.resetR2CredentialCooldown();
	gcsCalls = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
			gcsCalls.push({ url: String(url), method: init.method, headers });
			// GCS checks a supplied Content-MD5 against the body it received.
			if (headers['content-md5']) {
				const got = createHash('md5').update(Buffer.from(await new Response(init.body).arrayBuffer())).digest('base64');
				if (got !== headers['content-md5']) return new Response('BadDigest', { status: 400 });
			}
			return new Response('', { status: 200 });
		}),
	);
	process.env.STORAGE_FALLBACK_BUCKET = 'fallback-bucket';
});
afterEach(() => {
	vi.unstubAllGlobals();
	delete process.env.STORAGE_FALLBACK_BUCKET;
});

describe('putObject({ verify: true }) asks storage to check the checksum', () => {
	it('sends the body MD5 to R2', async () => {
		send.mockResolvedValue({});
		await putObject({ key: 'forge/abc/m.glb', body: BODY, contentType: 'model/gltf-binary', verify: true });
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0][0].input.ContentMD5).toBe(MD5);
	});

	it('sends the same MD5 to the GCS fallback when R2 refuses the credential', async () => {
		send.mockRejectedValue(unauthorized());
		await putObject({ key: 'forge/abc/m.glb', body: BODY, contentType: 'model/gltf-binary', verify: true });
		const put = gcsCalls.find((c) => c.method === 'PUT');
		expect(put.headers['content-md5']).toBe(MD5);
	});

	it('rejects when storage reports a checksum mismatch, so the caller never records the copy', async () => {
		const bad = new Error('The Content-MD5 you specified did not match what was received.');
		bad.name = 'BadDigest';
		bad.$metadata = { httpStatusCode: 400 };
		send.mockRejectedValue(bad);
		await expect(putObject({ key: 'forge/abc/m.glb', body: BODY, contentType: 'model/gltf-binary', verify: true })).rejects.toThrow('Content-MD5');
		expect(gcsCalls).toHaveLength(0);
	});

	it('leaves an ordinary write unchanged', async () => {
		send.mockResolvedValue({});
		await putObject({ key: 'forge/abc/m.glb', body: BODY, contentType: 'model/gltf-binary' });
		expect(send.mock.calls[0][0].input.ContentMD5).toBeUndefined();
	});
});
