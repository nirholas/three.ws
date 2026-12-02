// @ts-check
// Platform-run agent activity engine: CLOSED (synthetic_activity, 2026-12-02).
//
// This module used to run a pool of platform-owned agents that tipped, paid,
// traded, reviewed, launched coins and bought listings from one another on a
// cron tick. Activity the platform generates between its own wallets reads as
// real demand in public volume, review and usage figures, so the engine is a
// closed product (api/_lib/closed-products.js, key `synthetic_activity`) and
// every action path is deleted, not parked behind a flag.
//
// What remains:
//   - runCirculationTick(): the closed no-op the pulse-tick cron still calls.
//     It touches no database, wallet or chain.
//   - cloneAvatarFor(): the avatar clone helper real agents use for a 3D body.
//
// Agents the engine created keep `meta.circulation = true`; public metrics
// filter them out (api/home-stats.js, api/platform/stats.js, api/pulse.js,
// api/_lib/platform-analytics.js).

import { randomUUID } from 'node:crypto';
import { sql } from './db.js';

const CIRCULATION_CLOSED = Object.freeze({
	ok: true,
	closed: true,
	product: 'synthetic_activity',
});

/**
 * Closed: the synthetic activity engine no longer runs. Returns the closed body
 * without reading the database or touching a wallet.
 * @returns {Promise<{ ok: true, closed: true, product: 'synthetic_activity' }>}
 */
export async function runCirculationTick() {
	return { ...CIRCULATION_CLOSED };
}

function slugify(s) {
	return String(s)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
}

// Clone a random public avatar into `userId`'s ownership so the new agent has a
// real 3D body + thumbnail (reusing the platform's own generated gallery) and so
// the coin launcher can use it as the token image. Returns the new avatar id or
// null when no public avatar exists yet.
//
// Clones are public — every platform-generated body belongs in the galleries so
// users see the full breadth of what the platform makes. The way clones stop
// looking repetitive is upstream: the source pool must be genuinely diverse
// (see the composer lane in api/_lib/avatar-composer/), so a random draw lands
// on a distinct avatar instead of one of a handful of recolored base bodies.
//
// Exported: api/_lib/agent-avatars.js (agent avatar backfill) and the teams
// runtime reuse this so every agent card can show a real preview.
export async function cloneAvatarFor(userId, name) {
	// Prefer a humanoid with a ready-made thumbnail — the clone inherits the
	// thumbnail_key, so the agent card gets an instant preview instead of
	// waiting a cron tick for a render. Props/accessories and thumbnail-less
	// rows are only a fallback for a thin pool.
	let [src] = await sql`
		select id, storage_key, thumbnail_key, size_bytes, content_type, source, tags, model_category
		from avatars
		where visibility = 'public' and deleted_at is null and storage_key is not null
		  and model_category = 'avatar' and thumbnail_key is not null
		order by random()
		limit 1
	`;
	if (!src) {
		[src] = await sql`
			select id, storage_key, thumbnail_key, size_bytes, content_type, source, tags, model_category
			from avatars
			where visibility = 'public' and deleted_at is null and storage_key is not null
			order by random()
			limit 1
		`;
	}
	if (!src) return null;
	const slug = `${slugify(name)}-${randomUUID().slice(0, 6)}`;
	const [row] = await sql`
		insert into avatars
			(owner_id, slug, name, description, storage_key, size_bytes, content_type,
			 source, source_meta, thumbnail_key, visibility, tags, model_category, created_at, updated_at)
		values (
			${userId}, ${slug}, ${name}, ${'Operated by a three.ws agent'},
			${src.storage_key}, ${src.size_bytes ?? 0}, ${src.content_type || 'model/gltf-binary'},
			${src.source || 'import'}, ${JSON.stringify({ circulation: true, cloned_from: src.id })}::jsonb,
			${src.thumbnail_key ?? null}, 'public', ${src.tags ?? []}, ${src.model_category ?? null}, now(), now()
		)
		returning id
	`;
	return row?.id ?? null;
}
