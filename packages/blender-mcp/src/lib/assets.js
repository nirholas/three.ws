// Asset libraries the session tools can search and import from.
//
//   three.ws   the three.ws CC0 catalog: props/objects and rigged characters,
//              one web GLB each (https://three.ws/api/catalog, no key).
//   polyhaven  Poly Haven's public API: CC0 models, PBR textures and HDRIs.
//              Its terms ask clients to send a User-Agent naming the software
//              and to credit the source, so every result carries the credit.
//
// Downloads land in ASSET_DIR (beside the session scene) rather than a job's
// scratch directory, because the scene keeps referencing texture files by path.
// A file already on disk at the expected size is reused, not fetched again.

import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { ASSET_DIR, POLYHAVEN_API, THREE_WS_BASE, USER_AGENT } from '../config.js';

const REQUEST_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 300000;
const LISTING_TTL_MS = 60 * 60 * 1000;

export const POLYHAVEN_CREDIT = 'Powered by Poly Haven (https://polyhaven.com). Assets are CC0.';
export const POLYHAVEN_TYPES = ['models', 'textures', 'hdris'];
const POLYHAVEN_TYPE_CODES = { 0: 'hdris', 1: 'textures', 2: 'models' };

function fail(message, code, extra) {
	return Object.assign(new Error(message), { code, ...extra });
}

async function getJson(url, label) {
	let res;
	try {
		res = await fetch(url, {
			headers: { accept: 'application/json', 'user-agent': USER_AGENT },
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	} catch (err) {
		if (err?.name === 'TimeoutError') throw fail(`${label} timed out after ${REQUEST_TIMEOUT_MS}ms.`, 'timeout');
		throw fail(`${label} request failed: ${err?.message || err}`, 'network_error');
	}
	const text = await res.text();
	let data;
	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		throw fail(`${label} answered with something that is not JSON (HTTP ${res.status}).`, 'upstream_error');
	}
	if (res.status === 404) throw fail(`${label}: not found.`, 'asset_not_found', { status: 404 });
	if (!res.ok) {
		throw fail(data?.message || data?.error || `${label} returned HTTP ${res.status}.`, 'upstream_error', {
			status: res.status,
		});
	}
	return data;
}

/** Download a URL to `destination`, reusing a complete copy already on disk. */
export async function download(url, destination, expectedBytes) {
	const target = path.resolve(destination);
	try {
		const existing = await stat(target);
		if (!expectedBytes || existing.size === expectedBytes) return { path: target, bytes: existing.size, cached: true };
	} catch {
		// Not downloaded yet.
	}
	await mkdir(path.dirname(target), { recursive: true });
	const partial = `${target}.part`;
	let res;
	try {
		res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
	} catch (err) {
		throw fail(`Downloading ${url} failed: ${err?.message || err}`, 'download_failed');
	}
	if (!res.ok || !res.body) throw fail(`Downloading ${url} failed with HTTP ${res.status}.`, 'download_failed');
	try {
		await pipeline(Readable.fromWeb(res.body), createWriteStream(partial));
		await rename(partial, target);
	} catch (err) {
		await rm(partial, { force: true });
		throw fail(`Downloading ${url} failed: ${err?.message || err}`, 'download_failed');
	}
	const { size } = await stat(target);
	return { path: target, bytes: size, cached: false };
}

function words(query) {
	return String(query || '')
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

/**
 * Rank Poly Haven assets for a query.
 *
 * Every query word has to match the id, name, tags or categories, which keeps a
 * two-word search precise. When nothing matches all of them the best partial
 * matches come back flagged `relaxed`, the same contract as the three.ws catalog.
 * Ties go to the more downloaded asset.
 *
 * @param {Record<string, object>} listing  `/assets` response, keyed by id.
 */
export function rankPolyhaven(listing, query, limit) {
	const terms = words(query);
	const scored = Object.entries(listing).map(([id, asset]) => {
		const haystack = [id, asset.name, ...(asset.tags || []), ...(asset.categories || [])]
			.join(' ')
			.toLowerCase();
		const hits = terms.filter((term) => haystack.includes(term)).length;
		const nameHits = terms.filter((term) => `${id} ${asset.name}`.toLowerCase().includes(term)).length;
		return { id, asset, hits, score: hits * 10 + nameHits * 3 };
	});
	const exact = terms.length ? scored.filter((entry) => entry.hits === terms.length) : scored;
	const relaxed = exact.length === 0 && terms.length > 0;
	const pool = relaxed ? scored.filter((entry) => entry.hits > 0) : exact;
	pool.sort((a, b) => b.score - a.score || (b.asset.download_count || 0) - (a.asset.download_count || 0));
	return {
		matched: pool.length,
		relaxed,
		results: pool.slice(0, limit).map(({ id, asset }) => ({
			id,
			name: asset.name,
			asset_type: POLYHAVEN_TYPE_CODES[asset.type] || null,
			categories: asset.categories || [],
			tags: asset.tags || [],
			max_resolution: asset.max_resolution || null,
			...(asset.dimensions ? { dimensions_mm: asset.dimensions } : {}),
			thumbnail: asset.thumbnail_url || `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=256`,
			page: `https://polyhaven.com/a/${id}`,
			license: 'CC0',
		})),
	};
}

const listings = new Map();

async function polyhavenListing(type) {
	const cached = listings.get(type);
	if (cached && Date.now() - cached.at < LISTING_TTL_MS) return cached.data;
	const data = await getJson(`${POLYHAVEN_API}/assets?type=${encodeURIComponent(type)}`, 'Poly Haven /assets');
	listings.set(type, { at: Date.now(), data });
	return data;
}

export async function searchPolyhaven({ query, assetType, limit }) {
	const type = assetType && POLYHAVEN_TYPES.includes(assetType) ? assetType : 'all';
	const ranked = rankPolyhaven(await polyhavenListing(type), query, limit);
	return { source: 'polyhaven', ...ranked, credit: POLYHAVEN_CREDIT };
}

const CATALOG_KINDS = { models: 'object', characters: 'character' };

// Catalog thumbnails are full-size PNG renders (often over 1 MB). The three.ws
// image proxy serves the same picture at 256 px as WebP, about 10 KB, which is
// what an inline preview in a model's context should cost.
export function catalogThumbnail(thumb) {
	if (!thumb) return null;
	return `${THREE_WS_BASE}/api/img?url=${encodeURIComponent(thumb)}&w=256&fallback=none`;
}

export async function searchThreeWs({ query, assetType, limit }) {
	const kind = CATALOG_KINDS[assetType || 'models'];
	if (!kind) {
		throw fail(
			'The three.ws library holds models and rigged characters. For textures and HDRIs, search source "polyhaven".',
			'invalid_input',
		);
	}
	const url = new URL(`${THREE_WS_BASE}/api/catalog`);
	if (query) url.searchParams.set('q', query);
	url.searchParams.set('kind', kind);
	url.searchParams.set('limit', String(limit));
	const data = await getJson(url, 'three.ws catalog');
	return {
		source: 'three.ws',
		matched: data.matched ?? (data.items || []).length,
		relaxed: data.relaxed === true,
		results: (data.items || []).map((item) => ({
			id: item.id,
			name: item.title || item.name,
			asset_type: item.kind === 'character' ? 'characters' : 'models',
			categories: item.categories || [],
			tags: item.tags || [],
			bytes: item.bytes ?? null,
			thumbnail: catalogThumbnail(item.thumb),
			page: item.url
				? `${THREE_WS_BASE}/app#model=${encodeURIComponent(item.url)}&kind=${item.kind}&title=${encodeURIComponent(item.title || item.name)}`
				: null,
			license: item.license || null,
		})),
	};
}

/** Look up one three.ws catalog item and download its GLB. */
export async function fetchThreeWsModel(id) {
	const fullId = id.includes(':') ? id : `object:${id}`;
	const url = new URL(`${THREE_WS_BASE}/api/catalog`);
	url.searchParams.set('id', fullId);
	const data = await getJson(url, `three.ws catalog item ${fullId}`);
	const item = data.item || data;
	if (!item?.url) throw fail(`three.ws catalog item ${fullId} has no downloadable file.`, 'asset_not_found');
	if (item.format && item.format !== 'glb') {
		throw fail(`${fullId} is a ${item.format} file, not a model Blender can import.`, 'format_unsupported');
	}
	const safe = fullId.replace(/[^a-zA-Z0-9_.-]+/g, '_');
	const file = await download(item.url, path.join(ASSET_DIR, 'three-ws', `${safe}.glb`), item.bytes);
	return { file, item: { id: item.id || fullId, name: item.title || item.name, license: item.license || null } };
}

/** The resolution to use: the one asked for, else the nearest available. */
export function pickResolution(entry, wanted) {
	const available = Object.keys(entry || {});
	if (available.length === 0) return null;
	if (available.includes(wanted)) return wanted;
	const order = (res) => Number.parseInt(res, 10) || 0;
	const target = order(wanted);
	return available.sort((a, b) => Math.abs(order(a) - target) - Math.abs(order(b) - target) || order(a) - order(b))[0];
}

/**
 * Which files to fetch for a Poly Haven texture: one per PBR channel, JPEG
 * before PNG (PNG is reserved for displacement, where 8-bit JPEG bands).
 * `arm` packs AO, roughness and metalness, so the separate maps are dropped
 * when it exists.
 */
export function textureDownloadPlan(files, resolution) {
	const channels = {
		base_color: ['Diffuse', 'diffuse', 'diff'],
		normal: ['nor_gl', 'Normal'],
		arm: ['arm'],
		roughness: ['Rough', 'rough'],
		metallic: ['Metal', 'metal'],
		displacement: ['Displacement', 'disp'],
	};
	const plan = {};
	for (const [channel, keys] of Object.entries(channels)) {
		const key = keys.find((k) => files[k]);
		if (!key) continue;
		const res = pickResolution(files[key], resolution);
		const formats = files[key][res] || {};
		const preferred = channel === 'displacement' ? ['png', 'jpg', 'exr'] : ['jpg', 'png'];
		const format = preferred.find((f) => formats[f]);
		if (!format) continue;
		plan[channel] = { ...formats[format], resolution: res, format };
	}
	if (plan.arm) {
		delete plan.roughness;
		delete plan.metallic;
	}
	return plan;
}

/** The asset's type, from its /info record. */
async function polyhavenType(id) {
	const info = await getJson(`${POLYHAVEN_API}/info/${encodeURIComponent(id)}`, `Poly Haven asset "${id}"`);
	return { type: POLYHAVEN_TYPE_CODES[info.type], name: info.name };
}

/**
 * Download what a Poly Haven asset needs to come into Blender.
 *
 * Models come as glTF with every file its `include` map lists, saved at those
 * relative paths so the .gltf resolves them. Textures come as one image per
 * channel, HDRIs as one .hdr.
 */
export async function fetchPolyhaven({ id, assetType, resolution = '1k' }) {
	const info = await polyhavenType(id);
	const type = assetType || info.type;
	if (!POLYHAVEN_TYPES.includes(type)) {
		throw fail(`Poly Haven asset "${id}" has an unknown type.`, 'asset_not_found');
	}
	if (assetType && info.type && assetType !== info.type) {
		throw fail(`Poly Haven asset "${id}" is one of the ${info.type}, not the ${assetType}.`, 'invalid_input');
	}
	const files = await getJson(`${POLYHAVEN_API}/files/${encodeURIComponent(id)}`, `Poly Haven files for "${id}"`);
	const base = path.join(ASSET_DIR, 'polyhaven', id.replace(/[^a-zA-Z0-9_.-]+/g, '_'));

	if (type === 'models') {
		const res = pickResolution(files.gltf, resolution);
		const entry = res && files.gltf[res]?.gltf;
		if (!entry) throw fail(`Poly Haven model "${id}" has no glTF download.`, 'asset_not_found');
		const dir = path.join(base, res);
		const main = await download(entry.url, path.join(dir, `${id}.gltf`), entry.size);
		let bytes = main.bytes;
		for (const [relative, file] of Object.entries(entry.include || {})) {
			const destination = path.resolve(dir, relative);
			if (!destination.startsWith(path.resolve(dir) + path.sep)) {
				throw fail(`Poly Haven listed an include outside the asset folder: ${relative}`, 'upstream_error');
			}
			bytes += (await download(file.url, destination, file.size)).bytes;
		}
		return { type, name: info.name, resolution: res, input: main.path, bytes };
	}

	if (type === 'hdris') {
		const res = pickResolution(files.hdri, resolution);
		const entry = res && (files.hdri[res].hdr || files.hdri[res].exr);
		if (!entry) throw fail(`Poly Haven HDRI "${id}" has no .hdr download.`, 'asset_not_found');
		const ext = files.hdri[res].hdr ? 'hdr' : 'exr';
		const file = await download(entry.url, path.join(base, `${id}_${res}.${ext}`), entry.size);
		return { type, name: info.name, resolution: res, input: file.path, bytes: file.bytes };
	}

	const plan = textureDownloadPlan(files, resolution);
	if (!plan.base_color && !plan.arm && !plan.normal) {
		throw fail(`Poly Haven texture "${id}" has no maps to build a material from.`, 'asset_not_found');
	}
	const maps = {};
	let bytes = 0;
	for (const [channel, file] of Object.entries(plan)) {
		const saved = await download(file.url, path.join(base, `${id}_${channel}_${file.resolution}.${file.format}`), file.size);
		maps[channel] = saved.path;
		bytes += saved.bytes;
	}
	const res = Object.values(plan)[0].resolution;
	return { type, name: info.name, resolution: res, maps, bytes };
}

// A preview is a glance, not the asset: anything heavier is left out rather
// than flooding the caller's context.
const THUMBNAIL_MAX_BYTES = 300_000;

/** Fetch a thumbnail as an MCP image block, or null when it will not come. */
export async function thumbnailBlock(url) {
	if (!url) return null;
	try {
		const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
		if (!res.ok) return null;
		const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim();
		if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType)) return null;
		const data = Buffer.from(await res.arrayBuffer());
		if (data.length === 0 || data.length > THUMBNAIL_MAX_BYTES) return null;
		return { type: 'image', data: data.toString('base64'), mimeType };
	} catch {
		return null;
	}
}
