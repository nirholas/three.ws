// Atomic updates to agent_identities.meta.
//
// Handlers used to read meta, edit a copy in JS and write the whole document
// back. Two requests interleaving that read and write silently erased each
// other's keys (a kill switch flipped on one request vanished when a slower
// request wrote its stale copy). These helpers change only the named top-level
// keys inside one UPDATE, so concurrent writers to different keys both land.

import { sql } from './db.js';

function jsonbOf(value) {
	return JSON.stringify(value ?? {});
}

/**
 * Merge `set` into meta and drop the keys in `remove`, in one statement.
 * @param {string} agentId
 * @param {{ set?: Record<string, unknown>, remove?: string[], touchUpdatedAt?: boolean }} patch
 * @returns {Promise<Record<string, unknown> | null>} the resulting meta, or null when no row matched
 */
export async function patchAgentMeta(agentId, { set = {}, remove = [], touchUpdatedAt = false } = {}) {
	const dropped = remove.filter((k) => !(k in set));
	const rows = touchUpdatedAt
		? await sql`
			UPDATE agent_identities
			SET meta = (COALESCE(meta, '{}'::jsonb) - ${dropped}::text[]) || ${jsonbOf(set)}::jsonb, updated_at = now()
			WHERE id = ${agentId}
			RETURNING meta`
		: await sql`
			UPDATE agent_identities
			SET meta = (COALESCE(meta, '{}'::jsonb) - ${dropped}::text[]) || ${jsonbOf(set)}::jsonb
			WHERE id = ${agentId}
			RETURNING meta`;
	return rows[0]?.meta ?? null;
}

/**
 * Persist the difference between the meta a handler read (`before`) and the
 * meta it built (`after`) as an atomic key-level patch. A call site that
 * already computes a full next document keeps its shape and still cannot erase
 * a key some other request wrote in between, because only the keys this
 * request actually changed are written.
 */
export function diffMeta(before, after) {
	const b = before || {};
	const a = after || {};
	const set = {};
	const remove = [];
	for (const k of Object.keys(a)) {
		if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) set[k] = a[k];
	}
	for (const k of Object.keys(b)) {
		if (!(k in a)) remove.push(k);
	}
	return { set, remove };
}

export function saveAgentMeta(agentId, before, after, opts = {}) {
	return patchAgentMeta(agentId, { ...diffMeta(before, after), ...opts });
}
