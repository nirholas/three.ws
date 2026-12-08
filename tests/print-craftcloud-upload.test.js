// Craftcloud's model upload, at the network boundary.
//
// On 2026-12-08 every "Get it printed" quote failed with a 502: Craftcloud's
// customer API had started answering /model/upload/initiate with
//   400 {"error":"[\"fileSizeBytes must be an integer number\"]"}
// because the adapter only sent { fileName, fileUnit }. The presigned S3 URL it
// hands back now signs `content-length;host`, so the size declared up front has
// to be the exact byte count that is PUT. These tests stand in for Craftcloud
// and S3 only (global fetch); the adapter code runs as it does in production.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadModel } from '../api/_lib/print/adapters/craftcloud.js';

const UPLOAD_URL = 'https://cc-model-uploads.s3.eu-west-1.amazonaws.com/u1?X-Amz-SignedHeaders=content-length%3Bhost';

function jsonResponse(status, body) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** A Craftcloud stand-in that enforces the 2026-12-08 contract. */
function craftcloudFetch(calls) {
	return vi.fn(async (url, init = {}) => {
		const u = String(url);
		calls.push({ url: u, init });
		if (u.endsWith('/model/upload/initiate')) {
			const body = JSON.parse(init.body);
			if (!Number.isInteger(body.fileSizeBytes)) {
				return jsonResponse(400, { timestamp: new Date().toISOString(), error: '["fileSizeBytes must be an integer number"]' });
			}
			return jsonResponse(201, { uploadId: 'u1', uploadUrl: UPLOAD_URL });
		}
		if (u === UPLOAD_URL) return new Response(null, { status: 200 });
		if (u.endsWith('/model/upload/confirm')) {
			return jsonResponse(201, [{ modelId: 'm1', isParsing: true }]);
		}
		return jsonResponse(404, { error: `unexpected ${u}` });
	});
}

describe('craftcloud uploadModel', () => {
	let calls;
	beforeEach(() => {
		calls = [];
		vi.stubGlobal('fetch', craftcloudFetch(calls));
	});
	afterEach(() => vi.unstubAllGlobals());

	it('declares the exact byte count Craftcloud now requires when it opens an upload', async () => {
		const bytes = Buffer.alloc(684, 7);
		const model = await uploadModel(bytes, 'mug.stl');
		expect(model.modelId).toBe('m1');

		const initiate = calls.find((c) => c.url.endsWith('/model/upload/initiate'));
		expect(JSON.parse(initiate.init.body)).toEqual({ fileName: 'mug.stl', fileUnit: 'mm', fileSizeBytes: 684 });
	});

	it('PUTs exactly the bytes it declared, so the signed content-length matches', async () => {
		const bytes = new Uint8Array(1234).fill(3);
		await uploadModel(bytes, 'part.stl', 'inch');

		const initiate = JSON.parse(calls.find((c) => c.url.endsWith('/model/upload/initiate')).init.body);
		const put = calls.find((c) => c.url === UPLOAD_URL);
		expect(put.init.method).toBe('PUT');
		expect(put.init.body.byteLength).toBe(initiate.fileSizeBytes);
		expect(initiate.fileUnit).toBe('inch');
	});

	it('refuses an empty file before it opens an upload Craftcloud would reject', async () => {
		await expect(uploadModel(Buffer.alloc(0), 'empty.stl')).rejects.toThrow(/empty/);
		expect(calls).toHaveLength(0);
	});
});
