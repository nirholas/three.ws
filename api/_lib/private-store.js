// Storage for files that must not be public: the originals of models people sell.
//
// The main bucket (S3_BUCKET) is readable by anyone through its public domain,
// and /cdn serves any key in it, so no key prefix there can be private. These
// objects live in a second bucket, S3_PRIVATE_BUCKET, that has no public domain.
//
// Two rules follow, and both fail closed:
//   - No private bucket configured, or the same bucket named twice, means every
//     call here throws `storage_unavailable`. Nothing falls back to S3_BUCKET.
//   - Calls use the raw client, never r2.js's putObject: that one diverts writes
//     to the GCS fallback bucket during an R2 outage, and that bucket is public.

import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { r2Unguarded } from './r2.js';

const value = (name) => String(process.env[name] ?? '').trim();

export function privateStorageConfigured() {
	const bucket = value('S3_PRIVATE_BUCKET');
	return (
		Boolean(bucket && value('S3_ENDPOINT') && value('S3_ACCESS_KEY_ID') && value('S3_SECRET_ACCESS_KEY')) &&
		bucket !== value('S3_BUCKET')
	);
}

function bucket() {
	if (!privateStorageConfigured()) {
		throw Object.assign(new Error('Private file storage is not set up on this server.'), {
			code: 'storage_unavailable',
			status: 503,
		});
	}
	return value('S3_PRIVATE_BUCKET');
}

export async function putPrivate(key, body, contentType) {
	await r2Unguarded().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
}

/** Size in bytes, or null when the object does not exist. */
export async function privateSize(key) {
	try {
		const head = await r2Unguarded().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
		return Number(head.ContentLength);
	} catch (err) {
		if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null;
		throw err;
	}
}

export async function getPrivate(key) {
	const { Body } = await r2Unguarded().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
	return Buffer.from(await Body.transformToByteArray());
}

export async function deletePrivate(key) {
	await r2Unguarded().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

export function presignPrivateUpload(key, contentType, expiresIn = 900) {
	return getSignedUrl(r2Unguarded(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn });
}

/** A link that downloads one private object under `filename` until it expires. */
export function presignPrivateDownload(key, { filename, expiresIn = 3600 } = {}) {
	const safe = String(filename || 'model').replace(/[^\w.-]+/g, '-').slice(0, 100);
	return getSignedUrl(
		r2Unguarded(),
		new GetObjectCommand({ Bucket: bucket(), Key: key, ResponseContentDisposition: `attachment; filename="${safe}"` }),
		{ expiresIn },
	);
}
