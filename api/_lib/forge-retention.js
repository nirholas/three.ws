// What an automatic Forge cleanup may never remove, and which stored objects
// another creation still uses. The rules are documented for people in
// docs/ops/forge-storage-failover.md ("What deletes Forge files").
//
// Three paths delete Forge bytes, and nothing deletes by age:
//
//   deleteCreation      a person asked (the owner, a moderator takedown, a
//                       removal request). Removes the row and its objects
//                       together, but never an object another live creation
//                       still points at (referencedObjectKeys below).
//   retireAttempt       automatic: the quality stage discards the attempt that
//                       lost the better-of comparison. Refused whenever
//                       retentionHolds finds a reason to keep the row.
//   drainStoragePurges  retries objects a delete could not remove while
//                       storage was down. Skips (and retires the entry for)
//                       any object a live creation points at again.
//
// Every query here fails safe: an error means "keep it".

import { sql } from './db.js';
import { meshUrlForms } from './forge-derived-keys.js';

// An automatic retire only ever acts on an attempt made moments ago, inside
// the request that made it. Anything older has had time to be opened, shared or
// linked, so it is kept whatever else the rules say.
export const RETIRE_MAX_AGE_HOURS = 6;

// The hold names retentionHolds can return, in the order they are checked.
//   public     listed in the showcase, feeds and search (visibility public or
//              unset, the seeded catalogue)
//   viewed     its model page was opened at least once, or it has a comment
//   kept       a pay-to-keep payment was redeemed for it
//   paid       any payment is bound to it: an x402 settlement, a paid High
//              submit, a credit spend or refund, a Game-Ready redemption
//   remixed    another creation names it as its parent
//   avatar     a live avatar was saved from its mesh
//   published  it lives on outside Forge: a Sketchfab listing, a board or
//              event winner, a print order or certificate
//   aged       older than RETIRE_MAX_AGE_HOURS
//   unverified the holds could not be read, so nothing is assumed
export const RETENTION_HOLDS = ['public', 'viewed', 'kept', 'paid', 'remixed', 'avatar', 'published', 'aged'];

/**
 * Every reason an automatic cleanup must keep this creation. An empty array is
 * the only answer that allows a retire; a missing row also answers [] (there is
 * nothing to keep, and the delete reports not_found itself).
 * @param {string} id
 * @returns {Promise<string[]>}
 */
export async function retentionHolds(id) {
	if (!id) return [];
	try {
		const [row] = await sql`
			select id, glb_url, glb_key, web_glb_url, web_glb_key, lod_glb_url, lod_glb_key
			from forge_creations
			where id = ${id}::uuid
			limit 1
		`;
		if (!row) return [];
		const meshUrls = meshUrlForms(row);
		const [h] = await sql`
			select
				(fc.visibility is null or fc.visibility = 'public') as hold_public,
				(coalesce(fc.view_count, 0) > 0
					or exists (select 1 from forge_comments c where c.creation_id = fc.id)) as hold_viewed,
				exists (
					select 1 from forge_consumption_redemptions r
					where r.job_id = fc.id::text and r.action like 'forge.keep.%'
				) as hold_kept,
				(fc.x402_tx_sig is not null
					or exists (
						select 1 from forge_consumption_redemptions r
						where r.job_id = fc.id::text and r.action not like 'forge.keep.%'
					)
					or exists (select 1 from forge_high_redemptions r where r.job_id = fc.id::text)
					or exists (select 1 from credit_ledger l where l.meta->>'creation_id' = fc.id::text)) as hold_paid,
				exists (select 1 from forge_creations child where child.parent_creation_id = fc.id) as hold_remixed,
				exists (
					select 1 from avatars a
					where a.deleted_at is null and a.source_meta->>'source_glb_url' = any(${meshUrls}::text[])
				) as hold_avatar,
				(exists (select 1 from sketchfab_uploads s where s.creation_id = fc.id and s.sketchfab_uid is not null)
					or exists (select 1 from forge_board_winners w where w.creation_id = fc.id)
					or exists (select 1 from forge_event_winners w where w.creation_id = fc.id)
					or exists (select 1 from print_orders p where p.creation_id = fc.id)
					or exists (select 1 from print_certificates p where p.creation_id = fc.id)) as hold_published,
				(fc.created_at < now() - make_interval(hours => ${RETIRE_MAX_AGE_HOURS})) as hold_aged
			from forge_creations fc
			where fc.id = ${id}::uuid
		`;
		if (!h) return [];
		return RETENTION_HOLDS.filter((name) => h[`hold_${name}`] === true);
	} catch (err) {
		console.error('[forge-retention] holds unreadable, keeping the creation:', err?.message);
		return ['unverified'];
	}
}

/**
 * The subset of `keys` that a live creation (other than `excludeId`) still
 * points at: as its mesh, preview, web or LOD copy, as a recorded source upload,
 * or through one of its URL columns. Two creations share an object when a
 * quality retry or a re-generation reuses the same uploaded photo or reference
 * image, or when a remix starts from its parent's preview.
 * Throws when the database cannot answer: a caller that deletes must not guess.
 * @param {string[]} keys
 * @param {{ excludeId?: string|null }} [opts]
 * @returns {Promise<Set<string>>}
 */
export async function referencedObjectKeys(keys, { excludeId = null } = {}) {
	const list = [...new Set((keys || []).filter((k) => typeof k === 'string' && k))];
	if (!list.length) return new Set();
	const rows = await sql`
		select distinct q.k as shared_key
		from unnest(${list}::text[]) as q(k)
		join forge_creations fc
			on (${excludeId}::uuid is null or fc.id <> ${excludeId}::uuid)
			and (
				fc.glb_key = q.k or fc.preview_key = q.k or fc.web_glb_key = q.k or fc.lod_glb_key = q.k
				or fc.source_image_keys @> jsonb_build_array(q.k)
				or right(fc.glb_url, length(q.k) + 1) = '/' || q.k
				or right(fc.preview_image_url, length(q.k) + 1) = '/' || q.k
				or right(fc.web_glb_url, length(q.k) + 1) = '/' || q.k
				or right(fc.lod_glb_url, length(q.k) + 1) = '/' || q.k
			)
	`;
	return new Set(rows.map((r) => r.shared_key).filter((k) => typeof k === 'string' && k));
}

// The source image a resized-variant prefix (`variants/<w>/<key>.`) was made
// from, or null for any other prefix.
export function variantSourceKey(prefix) {
	const m = /^variants\/\d+\/(.+)\.$/.exec(String(prefix || ''));
	return m ? m[1] : null;
}
