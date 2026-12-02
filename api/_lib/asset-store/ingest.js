// Turning an upload, a link or a catalog entry into a published asset version.
//
// One path for every entry point (REST, MCP, Scene Studio's "Add to library"):
// read the bytes, prove it is a GLB, record what it is (triangles, bounds, hash),
// refuse an exact repeat of the newest version, store the bytes under a content
// addressed key, and publish. The caller never supplies the facts about the file.

import { fetchSafePublicUrl, MaxBytesExceededError, SsrfBlockedError } from '../ssrf-guard.js';
import * as r2 from '../r2.js';
import { GlbError, inspectGlb, sha256Hex } from './glb.js';
import * as store from './store.js';
import { StoreError } from './store.js';

export const MAX_GLB_BYTES = 100 * 1024 * 1024;
const MAX_THUMB_BYTES = 400 * 1024;
const FETCH_TIMEOUT_MS = 60_000;

/** Prefix a browser uploads to (presigned PUT), per workspace. */
export const uploadPrefix = (workspaceId) => `workspaces/${workspaceId}/uploads/`;

const defaultDeps = {
	fetchGlb: async (url) => {
		let res;
		try {
			res = await fetchSafePublicUrl(url, { headers: { accept: 'model/gltf-binary,*/*' } }, { maxBytes: MAX_GLB_BYTES, timeoutMs: FETCH_TIMEOUT_MS });
		} catch (err) {
			if (err instanceof MaxBytesExceededError) throw new StoreError(413, 'too_large', `The file is larger than ${MAX_GLB_BYTES / 1024 / 1024} MB.`);
			if (err instanceof SsrfBlockedError) throw new StoreError(422, 'blocked_url', 'That address cannot be fetched. Use a public https link.');
			throw new StoreError(502, 'fetch_failed', `Could not download the file: ${err?.message || err}`);
		}
		if (!res.ok) throw new StoreError(502, 'fetch_failed', `The link answered ${res.status}.`);
		try {
			return new Uint8Array(await res.arrayBuffer());
		} catch (err) {
			if (err instanceof MaxBytesExceededError) throw new StoreError(413, 'too_large', `The file is larger than ${MAX_GLB_BYTES / 1024 / 1024} MB.`);
			throw new StoreError(502, 'fetch_failed', `The download was interrupted: ${err?.message || err}`);
		}
	},
	storageConfigured: () => r2.objectStorageConfigured(),
	getObjectBuffer: (key) => r2.getObjectBuffer(key),
	putObject: (args) => r2.putObject(args),
	deleteObject: (key) => r2.deleteObject(key),
	publicUrl: (key) => r2.publicUrl(key),
};

const LICENSE_RE = /^[A-Za-z0-9][A-Za-z0-9 .+\-_/()]{0,79}$/;
export function cleanLicense(license, fallback = 'proprietary') {
	const v = String(license ?? '').trim();
	if (!v) return fallback;
	if (!LICENSE_RE.test(v)) throw new StoreError(400, 'validation_error', 'license must be a short name such as CC0, CC-BY-4.0, MIT or proprietary.');
	return v;
}

/** Keep only the lineage fields we define, as short strings or small ids. */
export function cleanLineage(raw) {
	const l = raw && typeof raw === 'object' ? raw : {};
	const s = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
	const url = (v) => {
		const t = s(v, 600);
		return t && /^https:\/\//i.test(t) ? t : undefined;
	};
	const parent = l.remix_parent && typeof l.remix_parent === 'object' ? l.remix_parent : null;
	const out = {
		forge_prompt: s(l.forge_prompt, 2000),
		forge_creation_id: s(l.forge_creation_id, 80),
		scan_source: s(l.scan_source, 400),
		source_url: url(l.source_url),
		catalog_id: s(l.catalog_id, 160),
		remix_parent: parent
			? {
					asset_id: s(parent.asset_id, 80),
					version: Number.isInteger(parent.version) ? parent.version : undefined,
					creation_id: s(parent.creation_id, 80),
				}
			: undefined,
	};
	return JSON.parse(JSON.stringify(out));
}

function decodeThumbnail(dataUrl) {
	const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
	if (!m) return null;
	const body = Buffer.from(m[2], 'base64');
	if (!body.length || body.length > MAX_THUMB_BYTES) throw new StoreError(413, 'thumbnail_too_large', `The thumbnail must be under ${MAX_THUMB_BYTES / 1024} KB.`);
	return { body, contentType: `image/${m[1]}`, ext: m[1] === 'jpeg' ? 'jpg' : m[1] };
}

async function readBytes(workspaceId, source, deps) {
	if (source?.bytes) return new Uint8Array(source.bytes);
	if (source?.url) return deps.fetchGlb(source.url);
	if (source?.storage_key) {
		if (!String(source.storage_key).startsWith(uploadPrefix(workspaceId))) {
			throw new StoreError(400, 'validation_error', 'storage_key must come from this workspace\'s upload step.');
		}
		try {
			return new Uint8Array(await deps.getObjectBuffer(source.storage_key));
		} catch {
			throw new StoreError(404, 'upload_missing', 'The upload is not there yet. PUT the file to the upload URL first.');
		}
	}
	throw new StoreError(400, 'validation_error', 'Send source.url, source.storage_key or the file bytes.');
}

/**
 * Publish a new version of an existing asset.
 *
 * @param {object} p
 * @param {string} p.workspaceId
 * @param {string} p.assetId
 * @param {string} p.userId
 * @param {{ url?: string, storage_key?: string, bytes?: Uint8Array }} p.source
 * @param {object} [p.fields] label, note, license, attribution, lineage, thumbnail_url, thumbnail_data_url
 * @param {object} [deps] injectable for tests
 */
export async function publishVersion({ workspaceId, assetId, userId, source, fields = {} }, deps = defaultDeps) {
	const asset = await store.getAsset(workspaceId, assetId);
	if (!asset) throw new StoreError(404, 'asset_not_found', 'No such asset in this workspace.');
	const bytes = await readBytes(workspaceId, source, deps);
	if (bytes.byteLength > MAX_GLB_BYTES) throw new StoreError(413, 'too_large', `The file is larger than ${MAX_GLB_BYTES / 1024 / 1024} MB.`);

	let facts;
	try {
		facts = await inspectGlb(bytes);
	} catch (err) {
		if (err instanceof GlbError) throw new StoreError(422, err.code, err.message);
		throw err;
	}
	if (!facts.polycount) throw new StoreError(422, 'no_geometry', 'The GLB has no triangle geometry.');

	const digest = sha256Hex(bytes);
	const newest = asset.versions[0];
	if (newest && newest.sha256 === digest) {
		throw new StoreError(409, 'unchanged', `This file is identical to version ${newest.version}. Nothing to publish.`);
	}

	const sourceUrl = source?.url && /^https:\/\//i.test(source.url) ? source.url : undefined;
	const lineage = cleanLineage({ ...fields.lineage, source_url: fields.lineage?.source_url || sourceUrl });
	if (newest) lineage.from_version = newest.version;

	let glbUrl;
	let storageKey = null;
	if (deps.storageConfigured()) {
		storageKey = `workspaces/${workspaceId}/assets/${assetId}/${digest.slice(0, 16)}.glb`;
		await deps.putObject({ key: storageKey, body: Buffer.from(bytes), contentType: 'model/gltf-binary' });
		glbUrl = deps.publicUrl(storageKey);
		if (source?.storage_key) await deps.deleteObject(source.storage_key).catch(() => {});
	} else if (sourceUrl) {
		// No object storage on this deployment (a local or isolated run): the version
		// keeps the link it was read from and the hash that proves the bytes.
		glbUrl = sourceUrl;
	} else {
		throw new StoreError(503, 'storage_unavailable', 'Object storage is not configured here, so an upload cannot be kept. Add the model by public link instead.');
	}

	let thumbnailUrl = null;
	const thumb = fields.thumbnail_data_url ? decodeThumbnail(fields.thumbnail_data_url) : null;
	if (thumb && deps.storageConfigured()) {
		const key = `workspaces/${workspaceId}/assets/${assetId}/${digest.slice(0, 16)}-thumb.${thumb.ext}`;
		await deps.putObject({ key, body: thumb.body, contentType: thumb.contentType });
		thumbnailUrl = deps.publicUrl(key);
	} else if (typeof fields.thumbnail_url === 'string' && /^https:\/\//i.test(fields.thumbnail_url)) {
		thumbnailUrl = fields.thumbnail_url.slice(0, 800);
	}

	const license = cleanLicense(fields.license, asset.license);
	const version = await store.insertVersion({
		assetId,
		userId,
		label: fields.label,
		note: fields.note,
		glbUrl,
		storageKey,
		sha256: digest,
		sizeBytes: bytes.byteLength,
		thumbnailUrl,
		polycount: facts.polycount,
		bbox: facts.bbox,
		license,
		attribution: String(fields.attribution ?? asset.attribution ?? '').trim().slice(0, 400),
		lineage,
	});
	return { version, facts };
}

/**
 * Create an asset and publish its first version. When the file is refused the
 * empty asset is removed again, so a failed add leaves nothing behind.
 */
export async function createAsset({ workspaceId, userId, meta, source, fields = {} }, deps = defaultDeps) {
	const license = cleanLicense(fields.license ?? meta.license);
	const asset = await store.insertAsset({
		workspaceId,
		userId,
		name: meta.name,
		description: meta.description,
		assetClass: meta.class,
		tags: meta.tags,
		license,
		attribution: fields.attribution ?? meta.attribution,
	});
	try {
		const { version, facts } = await publishVersion({ workspaceId, assetId: asset.id, userId, source, fields: { ...fields, license } }, deps);
		return { asset: await store.getAsset(workspaceId, asset.id), version, facts };
	} catch (err) {
		await store.deleteAssetRow(asset.id);
		throw err;
	}
}

/** Bytes of a published version, for the USD export. Prefers our own storage. */
export async function readVersionBytes(workspaceId, assetId, version, deps = defaultDeps) {
	const row = await store.getVersion(assetId, version);
	if (!row) throw new StoreError(404, 'version_not_found', `Version ${version} does not exist.`);
	const full = (await import('../db.js')).sql;
	const keyRow = (await full`select storage_key from workspace_asset_versions where asset_id = ${assetId} and version = ${version}`)[0];
	let bytes;
	if (keyRow?.storage_key && deps.storageConfigured()) bytes = new Uint8Array(await deps.getObjectBuffer(keyRow.storage_key));
	else bytes = await deps.fetchGlb(row.glb_url);
	if (sha256Hex(bytes) !== row.sha256) {
		throw new StoreError(409, 'content_changed', `The stored file for version ${version} no longer matches its recorded hash. Publish it again as a new version.`);
	}
	return bytes;
}

export { defaultDeps };
