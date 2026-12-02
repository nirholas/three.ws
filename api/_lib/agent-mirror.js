// Follower agent loader for the signal marketplace's paper mode.
//
// Automatic copy trading is a closed product (api/_lib/closed-products.js): the
// executor that placed mirrored trades in a follower's wallet is gone, along
// with the leader-trade detection that fed it. Only the follower read remains.

import { sql } from './db.js';

// ── follower agent loader ─────────────────────────────────────────────────────
// The signal marketplace's paper mode reads the follower through this.
export async function loadFollower(followerId) {
	const [row] = await sql`
		SELECT id, user_id, name, meta FROM agent_identities WHERE id = ${followerId} AND deleted_at IS NULL
	`;
	if (!row) return null;
	const meta = { ...(row.meta || {}) };
	return {
		id: row.id,
		ownerId: row.user_id,
		name: row.name,
		meta,
		address: meta.solana_address || null,
		encryptedSecret: meta.encrypted_solana_secret || null,
		killed: meta.mirror_killed === true,
	};
}
