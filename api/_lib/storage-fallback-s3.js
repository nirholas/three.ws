// The fallback bucket on an S3-compatible store (Oracle Object Storage, MinIO, a
// second R2 account). storage-fallback.js uses this instead of Google Cloud
// Storage when STORAGE_FALLBACK_S3_ENDPOINT is set:
//
//   STORAGE_FALLBACK_BUCKET                 bucket name (shared with the GCS mode)
//   STORAGE_FALLBACK_S3_ENDPOINT            https://<host>, path-style addressing
//   STORAGE_FALLBACK_S3_REGION              signing region, e.g. us-sanjose-1
//   STORAGE_FALLBACK_S3_ACCESS_KEY_ID
//   STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY
//
// Requests are signed here (AWS Signature Version 4) rather than through the S3
// SDK because storage-fallback.js works with fetch Responses: it streams them to
// clients, tees them while copying, and reads their headers directly.

import { createHash, createHmac } from 'node:crypto';

const UNSIGNED = 'UNSIGNED-PAYLOAD';
const value = (name) => String(process.env[name] ?? '').trim();

/**
 * The configured store, or null when the fallback is Google Cloud Storage. An
 * endpoint without credentials throws: falling through to GCS would report a
 * missing Google credential for what is an unfinished S3 setup.
 * @returns {{ origin: string, host: string, region: string, accessKeyId: string, secretAccessKey: string } | null}
 */
export function s3FallbackConfig() {
	const endpoint = value('STORAGE_FALLBACK_S3_ENDPOINT');
	if (!endpoint) return null;
	const url = new URL(endpoint);
	const config = {
		origin: url.origin,
		host: url.host,
		region: value('STORAGE_FALLBACK_S3_REGION') || 'auto',
		accessKeyId: value('STORAGE_FALLBACK_S3_ACCESS_KEY_ID'),
		secretAccessKey: value('STORAGE_FALLBACK_S3_SECRET_ACCESS_KEY'),
	};
	if (!config.accessKeyId || !config.secretAccessKey) {
		throw new Error('STORAGE_FALLBACK_S3_ENDPOINT is set but its access key id or secret is missing');
	}
	return config;
}

// RFC 3986 unreserved characters only; encodeURIComponent leaves !'()* bare.
export function strictEncode(text) {
	return encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

const objectPath = (bucket, key) => `/${strictEncode(bucket)}${key ? `/${key.split('/').map(strictEncode).join('/')}` : ''}`;

const canonicalQuery = (query) =>
	Object.keys(query)
		.sort()
		.map((k) => `${strictEncode(k)}=${strictEncode(String(query[k]))}`)
		.join('&');

const stampOf = (now) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();

function signature(config, { method, path, query, headers, stamp, payload }) {
	const names = Object.keys(headers).sort();
	const signedHeaders = names.join(';');
	const canonical = [
		method,
		path,
		query,
		...names.map((n) => `${n}:${String(headers[n]).trim().replace(/\s+/g, ' ')}`),
		'',
		signedHeaders,
		payload,
	].join('\n');
	const day = stamp.slice(0, 8);
	const scope = `${day}/${config.region}/s3/aws4_request`;
	const text = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
	const key = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), 's3'), 'aws4_request');
	return { scope, signedHeaders, hex: createHmac('sha256', key).update(text).digest('hex') };
}

/**
 * The URL and headers for one signed request. Pure apart from the clock.
 * @param {NonNullable<ReturnType<typeof s3FallbackConfig>>} config
 * @param {{ method: string, bucket: string, key?: string, query?: Record<string, string>, headers?: Record<string, string>, payload?: string, now?: Date }} request
 */
export function signS3Request(config, { method, bucket, key = '', query = {}, headers = {}, payload = UNSIGNED, now = new Date() }) {
	const path = objectPath(bucket, key);
	const search = canonicalQuery(query);
	const stamp = stampOf(now);
	const sent = { ...headers, 'x-amz-content-sha256': payload, 'x-amz-date': stamp };
	// Sign what the store acts on. Range and Content-Length travel unsigned,
	// which SigV4 allows and which keeps a proxy that rewrites them harmless.
	const signed = { host: config.host };
	for (const [name, v] of Object.entries(sent)) {
		const n = name.toLowerCase();
		if (n.startsWith('x-amz-') || n === 'content-type' || n === 'content-md5' || n.startsWith('if-')) signed[n] = v;
	}
	const sig = signature(config, { method, path, query: search, headers: signed, stamp, payload });
	return {
		url: `${config.origin}${path}${search ? `?${search}` : ''}`,
		headers: {
			...sent,
			authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${sig.scope}, SignedHeaders=${sig.signedHeaders}, Signature=${sig.hex}`,
		},
	};
}

/** A URL a browser can PUT one object to, bound to the content type it was minted for. */
export function presignS3Put(config, { bucket, key, contentType, expiresIn = 300, now = new Date() }) {
	const path = objectPath(bucket, key);
	const stamp = stampOf(now);
	const query = {
		'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
		'X-Amz-Credential': `${config.accessKeyId}/${stamp.slice(0, 8)}/${config.region}/s3/aws4_request`,
		'X-Amz-Date': stamp,
		'X-Amz-Expires': String(expiresIn),
		'X-Amz-SignedHeaders': 'content-type;host',
	};
	const search = canonicalQuery(query);
	const sig = signature(config, {
		method: 'PUT',
		path,
		query: search,
		headers: { 'content-type': contentType, host: config.host },
		stamp,
		payload: UNSIGNED,
	});
	return `${config.origin}${path}?${search}&X-Amz-Signature=${sig.hex}`;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text) =>
	text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_m, hex, dec, name) =>
		name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)),
	);

/** A ListObjectsV2 answer in the lister's shape. Pure. */
export function parseS3List(xml) {
	const tag = (block, name) => {
		const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(block);
		return m ? unescapeXml(m[1]) : null;
	};
	const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, block]) => {
		const modified = tag(block, 'LastModified');
		return { key: tag(block, 'Key'), size: Number(tag(block, 'Size') || 0), lastModified: modified ? new Date(modified) : null };
	});
	const rest = xml.replace(/<Contents>[\s\S]*?<\/Contents>/g, '');
	return { objects, nextToken: tag(rest, 'IsTruncated') === 'true' ? tag(rest, 'NextContinuationToken') : null };
}
