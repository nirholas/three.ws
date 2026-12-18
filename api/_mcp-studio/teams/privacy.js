// "Uploaded photos are deleted after use."
//
// A photo reaches the generator two ways: a team member uploads it through
// get_photo_upload_url (it lands under forge/uploads/<account prefix>/), or the
// bot passes a public link. Either way the forge keeps a copy as the finished
// creation's preview image (../../_lib/forge-store.js materializeCreation), so
// deleting the upload alone would leave the photo on the model's card.
//
// Once a photo job ends (done or failed), forgetPhotos:
//   1. deletes each uploaded photo that belongs to this account's upload prefix
//      (another account's upload, or a third-party link, is never touched);
//   2. finds the account's creation for the finished model and, when its preview
//      is a stored copy of the photo, replaces it with a render of the model and
//      deletes the copy.
// Every step is best effort and reports what it did; a storage hiccup never
// fails the job the user is waiting on, and the counts say what was removed.

import { sql } from '../../_lib/db.js';
import { deleteObject, keyFromPublicUrl, publicUrl, putObject } from '../../_lib/r2.js';
import { hashClient } from '../../_lib/forge-store.js';
import { outputKey } from './outputs.js';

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
 * @returns {Promise<{ uploads_deleted: number, preview_replaced: boolean, errors: string[] }>}
 */
export async function forgetPhotos({ userId, ws, photoUrls, glbUrl = null, posterPng = null }, deps = {}) {
	const del = deps.deleteObject || deleteObject;
	const put = deps.putObject || putObject;
	const db = deps.sql || sql;
	const report = { uploads_deleted: 0, preview_replaced: false, errors: [] };

	for (const key of ownUploadKeys(photoUrls, userId)) {
		try {
			await del(key);
			report.uploads_deleted += 1;
		} catch (err) {
			report.errors.push(`upload ${key.split('/').pop()}: ${err?.message || err}`);
		}
	}

	if (!glbUrl) return report;
	try {
		const rows = await db`
			select id, preview_key, preview_image_url
			from forge_creations
			where user_id = ${userId} and (glb_url = ${glbUrl} or web_glb_url = ${glbUrl})
			order by created_at desc
			limit 1
		`;
		const row = rows?.[0];
		const oldKey = row?.preview_key || keyFromPublicUrl(String(row?.preview_image_url || ''));
		if (!row || !oldKey || oldKey.startsWith('studio/teams/')) return report;
		let newKey = null;
		let newUrl = null;
		if (posterPng) {
			const png = await posterPng();
			newKey = outputKey(ws, 'previews', String(row.id), 'png');
			await put({ key: newKey, body: png, contentType: 'image/png', metadata: { source: 'studio-teams' } });
			newUrl = publicUrl(newKey);
		}
		await db`
			update forge_creations
			set preview_key = ${newKey}, preview_image_url = ${newUrl}, updated_at = now()
			where id = ${row.id} and user_id = ${userId}
		`;
		await del(oldKey);
		report.preview_replaced = true;
	} catch (err) {
		report.errors.push(`preview: ${err?.message || err}`);
	}
	return report;
}
