// "Uploaded photos are deleted after use."
//
// A photo reaches the generator two ways: a team member uploads it through
// get_photo_upload_url (it lands under forge/uploads/<account prefix>/), or the
// bot passes a public link. Either way the forge keeps a copy as the finished
// creation's preview image (../../_lib/forge-store.js materializeCreation), so
// deleting the upload alone would leave the photo on the model's card.
//
// Once a photo job finishes, forgetPhotos (a failed or busy attempt keeps its
// photos for the retry the result asks for; the sweep below covers it):
//   1. deletes each uploaded photo that belongs to this account's upload prefix
//      (another account's upload, or a third-party link, is never touched);
//   2. finds the account's creation for the finished model and, when its preview
//      is a stored copy of the photo, replaces it with a render of the model and
//      deletes the copy.
// Every step is best effort and reports what it did; a storage hiccup never
// fails the job the user is waiting on, and the counts say what was removed.
//
// A photo no finished job ever collects (a failed attempt not retried, the bot
// stopped polling, the call was refused, the photo was never used) is not left
// behind either: every upload
// link this server issues is recorded (recordUpload), and sweepStaleUploads
// deletes the photo and clears the forge's copy of it once it is
// STALE_UPLOAD_MS old. The sweep runs from the hourly cron
// (api/cron/studio-teams-photo-sweep.js) and, in the background, from tool
// calls (maybeSweepStaleUploads).

import { sql } from '../../_lib/db.js';
import { deleteObject, keyFromPublicUrl, publicUrl, putObject } from '../../_lib/r2.js';
import { getRedis } from '../../_lib/redis.js';
import { hashClient } from '../../_lib/forge-store.js';
import { logger } from '../../_lib/usage.js';
import { STALE_UPLOAD_MS } from './config.js';
import { createHash } from 'node:crypto';
import { outputKey } from './outputs.js';

const log = logger('mcp-studio-teams-privacy');

// Logs name an object by a short hash: a key would lead straight to a photo
// that is still public at the moment a delete failed.
const keyRef = (key) => createHash('sha256').update(String(key)).digest('hex').slice(0, 16);

// Upload keys this server handed out, scored by when (a Redis sorted set).
export const UPLOADS_SET = 'studio:teams:uploads';

/** The upload prefix /api/forge-upload gives this account (api/forge-upload.js). */
export function uploadPrefixFor(userId) {
	return `forge/uploads/${hashClient(`user:${userId}`).slice(0, 12)}/`;
}

/** The storage keys among `urls` that are this account's own uploads. */
export function ownUploadKeys(urls, userId) {
	const prefix = uploadPrefixFor(userId);
	const keys = [];
	for (const url of urls || []) {
		const key = keyFromPublicUrl(String(url || ''));
		if (key && key.startsWith(prefix) && !key.slice(prefix.length).includes('/') && !key.includes('..')) keys.push(key);
	}
	return keys;
}

/**
 * Delete the photos behind a finished or failed photo job.
 * @param {{ userId: string, ws: string, photoUrls: string[], glbUrl?: string|null, posterPng?: () => Promise<Buffer> }} p
 * @returns {Promise<{ uploads_deleted: number, preview_replaced: boolean, errors: number }>}
 */
export async function forgetPhotos({ userId, ws, photoUrls, glbUrl = null, posterPng = null }, deps = {}) {
	const del = deps.deleteObject || deleteObject;
	const put = deps.putObject || putObject;
	const db = deps.sql || sql;
	const report = { uploads_deleted: 0, preview_replaced: false, errors: 0 };

	const keys = ownUploadKeys(photoUrls, userId);
	const deleted = [];
	for (const key of keys) {
		try {
			await del(key);
			report.uploads_deleted += 1;
			deleted.push(key);
		} catch (err) {
			report.errors += 1;
			log.warn('upload_delete_failed', { key: keyRef(key), message: String(err?.message || err).slice(0, 200) });
		}
	}

	if (!glbUrl) {
		await forgetRecorded(deleted, deps);
		return report;
	}
	try {
		const rows = await db`
			select id, client_key, preview_key
			from forge_creations
			where user_id = ${userId} and (glb_url = ${glbUrl} or web_glb_url = ${glbUrl})
			order by created_at desc
			limit 1
		`;
		const row = rows?.[0];
		const ownCopy = ownPreviewCopy(row);
		if (!row || !ownCopy) {
			await forgetRecorded(deleted, deps);
			return report;
		}
		let newKey = null;
		let newUrl = null;
		if (posterPng) {
			const png = await posterPng();
			newKey = outputKey(ws, 'previews', String(row.id), 'png');
			await put({ key: newKey, body: png, contentType: 'image/png', metadata: { source: 'studio-teams' } });
			newUrl = publicUrl(newKey);
		}
		// The copy goes first: if its delete fails, the row still names it and the
		// upload stays on the sweep list, so the sweep finds it and tries again.
		await del(ownCopy);
		await db`
			update forge_creations
			set preview_key = ${newKey}, preview_image_url = ${newUrl}, updated_at = now()
			where id = ${row.id} and user_id = ${userId}
		`;
		report.preview_replaced = true;
		await forgetRecorded(deleted, deps);
	} catch (err) {
		report.errors += 1;
		log.warn('preview_replace_failed', { message: String(err?.message || err).slice(0, 200) });
	}
	return report;
}

/**
 * The creation's own stored copy of its reference photo, or null. Only a key
 * the forge wrote for this very creation (forge/<client12>/<id>.<ext>, see
 * materializeCreation in ../../_lib/forge-store.js) is ever deleted: a preview
 * that points anywhere else (another account's upload, a poster, a render this
 * server made) is never touched.
 */
export function ownPreviewCopy(row) {
	if (!row?.id || !row?.client_key || !row?.preview_key) return null;
	const key = String(row.preview_key);
	const prefix = `forge/${String(row.client_key).slice(0, 12)}/${row.id}.`;
	if (!key.startsWith(prefix) || key.includes('/', prefix.length) || key.includes('..')) return null;
	return key;
}

// ── uploads no finished job collected ───────────────────────────────────────

/** Remember an upload link this server issued, so the sweep can find it. */
export async function recordUpload(publicUrlOrKey, { now = Date.now(), redis = getRedis() } = {}) {
	const key = keyFromPublicUrl(String(publicUrlOrKey || '')) || String(publicUrlOrKey || '');
	if (!redis || !key.startsWith('forge/uploads/')) return false;
	try {
		await redis.zadd(UPLOADS_SET, { score: now, member: key });
		return true;
	} catch (err) {
		log.warn('upload_record_failed', { message: String(err?.message || err).slice(0, 200) });
		return false;
	}
}

async function forgetRecorded(keys, deps = {}) {
	const redis = deps.redis === undefined ? getRedis() : deps.redis;
	if (!redis || !keys.length) return;
	try {
		await redis.zrem(UPLOADS_SET, ...keys);
	} catch {
		// the sweep deletes it again later, which is harmless
	}
}

/**
 * Delete every recorded upload older than STALE_UPLOAD_MS, and clear the
 * forge's own copy of it from any creation that used it (its preview goes
 * empty, and the forge's poster step and thumbnail backfill give the model a
 * render instead). Returns counts; never throws on one object's failure.
 */
export async function sweepStaleUploads({ now = Date.now(), redis = getRedis(), del = deleteObject, db = sql, limit = 200 } = {}) {
	const out = { checked: 0, uploads_deleted: 0, previews_cleared: 0, errors: 0, skipped: null };
	if (!redis) return { ...out, skipped: 'no_redis' };
	const cutoff = now - STALE_UPLOAD_MS;
	let keys = [];
	try {
		keys = await redis.zrange(UPLOADS_SET, 0, cutoff, { byScore: true, offset: 0, count: limit });
	} catch (err) {
		log.warn('sweep_list_failed', { message: String(err?.message || err).slice(0, 200) });
		return { ...out, skipped: 'list_failed' };
	}
	for (const key of keys || []) {
		out.checked += 1;
		if (typeof key !== 'string' || !key.startsWith('forge/uploads/') || key.includes('..')) {
			await redis.zrem(UPLOADS_SET, key).catch(() => {});
			continue;
		}
		try {
			await del(key);
			out.uploads_deleted += 1;
			const rows = await db`
				select id, client_key, preview_key
				from forge_creations
				where source_image_keys @> ${JSON.stringify([key])}::jsonb
				limit 20
			`;
			for (const row of rows || []) {
				const copy = ownPreviewCopy(row);
				if (!copy) continue;
				// Object first, column after: a failed delete leaves the row naming
				// the copy and the key on the list, so the next sweep retries.
				await del(copy);
				await db`
					update forge_creations
					set preview_key = null, preview_image_url = null, updated_at = now()
					where id = ${row.id} and preview_key = ${copy}
				`;
				out.previews_cleared += 1;
			}
			await redis.zrem(UPLOADS_SET, key);
		} catch (err) {
			out.errors += 1;
			log.warn('sweep_item_failed', { key: keyRef(key), message: String(err?.message || err).slice(0, 200) });
		}
	}
	return out;
}

const SWEEP_EVERY_MS = 10 * 60 * 1000;
let lastSweep = 0;

/** Run the sweep in the background at most once per SWEEP_EVERY_MS per process. */
export function maybeSweepStaleUploads({ now = Date.now(), sweep = sweepStaleUploads } = {}) {
	if (now - lastSweep < SWEEP_EVERY_MS) return false;
	lastSweep = now;
	Promise.resolve()
		.then(() => sweep({ now }))
		.catch((err) => log.warn('sweep_failed', { message: String(err?.message || err).slice(0, 200) }));
	return true;
}
