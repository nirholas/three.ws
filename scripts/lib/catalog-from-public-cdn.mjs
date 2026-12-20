// Local live runs only (scripts/grok-world-local-server.mjs): api/_lib/r2.js as
// the asset catalog sees it, except that its public manifests are read from
// production's public CDN copies (https://three.ws/cdn/<key>) instead of R2,
// because a local server has no storage. Every other export is the real module.
// The manifests are public CC0 catalog data; nothing is written anywhere.

export * from '../../api/_lib/r2.js';

const CDN = process.env.CATALOG_CDN_BASE || 'https://three.ws/cdn';

export async function getPublicObjectBuffer(key) {
	const res = await fetch(`${CDN}/${key}`);
	if (!res.ok) {
		const err = new Error(`HTTP ${res.status} for ${key}`);
		err.$metadata = { httpStatusCode: res.status };
		if (res.status === 404) err.name = 'NoSuchKey';
		throw err;
	}
	return Buffer.from(await res.arrayBuffer());
}
