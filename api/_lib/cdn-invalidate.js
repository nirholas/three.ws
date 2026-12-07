// Cloud CDN cache invalidation for one Forge model.
//
// Production sits behind a Google Cloud load balancer with Cloud CDN on
// (url-map three-ws-lb, cache mode USE_ORIGIN_HEADERS). Stored objects under
// /cdn/ are served with s-maxage=2592000, so once an object is gone from the
// bucket the edge can still hand it out for up to 30 days. Whoever removes a
// model (the owner through DELETE /api/forge-creation, an operator through
// scripts/forge-takedown.mjs) has to ask the load balancer to drop it too.
//
//   modelCdnPaths({ id, keys })       every edge path that serves this model
//   ownerDeleteCdnPaths({ id, keys }) the same, for an owner delete
//   invalidateCdnPaths(paths)         POST urlMaps.invalidateCache per path
//
// Configuration: CDN_URL_MAP names the url-map (unset means no CDN in front,
// so nothing is sent). The project is CDN_PROJECT, else GOOGLE_CLOUD_PROJECT,
// else the metadata server's project id. The caller's identity is the Cloud
// Run runtime service account (metadata server), else GCP_SERVICE_ACCOUNT_JSON;
// it needs compute.urlMaps.invalidateCache on the url-map.

import { VARIANT_WIDTHS } from '../../src/shared/cdn-variant.js';
import { getGcpAccessToken, getRuntimeAccessToken } from './gcp-auth.js';

const RASTER = /\.(png|jpe?g|webp)$/i;
const DEFAULT_DEADLINE_MS = 4_000;

function cdnPath(key) {
	return `/cdn/${key.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Every edge-cached path that can still serve this one model: its pages, its
 * share page and social card, each stored object, and the resized copies the
 * /cdn/_v/<width>/ route makes of every raster. Paths, not URLs: Cloud CDN
 * matches the path (with an optional trailing `*`) and ignores the query.
 * @param {{ id: string, keys: string[] }} input
 * @returns {string[]}
 */
export function modelCdnPaths({ id, keys }) {
	const stored = [...new Set(keys || [])].filter((k) => k && !k.endsWith('.') && !k.endsWith('/'));
	const variants = stored
		.filter((k) => RASTER.test(k) && !k.startsWith('variants/'))
		.flatMap((k) => VARIANT_WIDTHS.map((w) => `/cdn/_v/${w}/${k.split('/').map(encodeURIComponent).join('/')}`));
	return [
		...new Set([
			`/m/${id}`,
			`/m/${id}/*`,
			`/forge/share/${id}`,
			`/api/forge/${id}/og`,
			...stored.map(cdnPath),
			...variants,
		]),
	];
}

/**
 * Paths to drop when an owner deletes their own model. Only this model's own
 * paths: the shared feeds (/api/forge-gallery, /api/explore, ...) expire on
 * their own within minutes, and invalidating them on every routine delete would
 * empty the cache for every visitor of every other model.
 */
export function ownerDeleteCdnPaths({ id, keys }) {
	return modelCdnPaths({ id, keys });
}

async function resolveProject(env, fetchImpl) {
	const configured = String(env.CDN_PROJECT || env.GOOGLE_CLOUD_PROJECT || '').trim();
	if (configured) return configured;
	const res = await fetchImpl('http://metadata.google.internal/computeMetadata/v1/project/project-id', {
		headers: { 'Metadata-Flavor': 'Google' },
		signal: AbortSignal.timeout(1_500),
	});
	if (!res.ok) throw new Error(`metadata project id answered HTTP ${res.status}`);
	return (await res.text()).trim();
}

async function accessToken() {
	try {
		return await getRuntimeAccessToken();
	} catch {
		return getGcpAccessToken();
	}
}

/**
 * Ask the load balancer to drop each path from every edge cache. Best effort
 * and bounded: a removal has already happened by the time this runs, so a
 * failure here is reported, never thrown, and the whole step gives up after
 * `deadlineMs` so the caller's response is never held for long.
 * @param {string[]} paths
 * @param {{ env?: Record<string, string|undefined>, fetchImpl?: typeof fetch, deadlineMs?: number }} [opts]
 * @returns {Promise<{ status: 'unconfigured' } | { status: 'sent', requested: number, failed: string[] } | { status: 'error', error: string }>}
 */
export async function invalidateCdnPaths(paths, { env = process.env, fetchImpl = globalThis.fetch, deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
	const urlMap = String(env.CDN_URL_MAP || '').trim();
	if (!urlMap) return { status: 'unconfigured' };
	const unique = [...new Set(paths)].filter(Boolean);
	if (!unique.length) return { status: 'sent', requested: 0, failed: [] };

	const run = async () => {
		const [project, token] = await Promise.all([resolveProject(env, fetchImpl), accessToken()]);
		const endpoint = `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(project)}/global/urlMaps/${encodeURIComponent(urlMap)}/invalidateCache`;
		const results = await Promise.allSettled(
			unique.map(async (path) => {
				const res = await fetchImpl(endpoint, {
					method: 'POST',
					headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
					body: JSON.stringify({ path }),
				});
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
			}),
		);
		const failed = unique.filter((_, i) => results[i].status === 'rejected');
		return { status: 'sent', requested: unique.length, failed };
	};

	let timer;
	const deadline = new Promise((resolve) => {
		timer = setTimeout(() => resolve({ status: 'error', error: `gave up after ${deadlineMs} ms` }), deadlineMs);
	});
	try {
		return await Promise.race([run(), deadline]);
	} catch (err) {
		return { status: 'error', error: err?.message || String(err) };
	} finally {
		clearTimeout(timer);
	}
}
