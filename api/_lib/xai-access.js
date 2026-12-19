// Who may spend the platform's xAI key (env GROK_API_KEY).
//
// Owner rule, 2026-12-19: no account outside the team runs on the platform
// key until every Grok feature has been tested internally, staging included.
// Internal means a platform admin as api/_lib/admin.js defines it (is_admin,
// or a primary or linked wallet on the admin list). A caller's own xAI key
// (BYOK) is theirs to spend and is not gated here.

import { sql } from './db.js';
import { env } from './env.js';
import { isAdminUser } from './admin.js';
import { loadOwnerGrokKey } from './agent-grok-key.js';

/**
 * True when this account may run a call on the platform's xAI key.
 * @param {string|null|undefined} userId
 * @returns {Promise<boolean>}
 */
export async function hostXaiAllowed(userId) {
	if (!userId) return false;
	const [user] = await sql`select id, wallet_address, is_admin from users where id = ${userId} and deleted_at is null`;
	return isAdminUser(user || null);
}

/**
 * Which xAI key may serve this caller, in order: their own saved key (BYOK,
 * theirs to spend), then the platform key for internal accounts, otherwise
 * none. A lookup that fails answers none: it never falls through to the
 * platform key.
 * @param {string|null|undefined} userId
 * @param {{ platformConfigured?: boolean }} [opts] whether the platform key is set
 * @returns {Promise<{ source: 'byok', apiKey: string } | { source: 'platform' } | null>}
 */
export async function xaiKeyFor(userId, { platformConfigured = Boolean(env.GROK_API_KEY) } = {}) {
	if (!userId) return null;
	try {
		const own = await loadOwnerGrokKey(userId);
		if (own) return { source: 'byok', apiKey: own };
		if (platformConfigured && (await hostXaiAllowed(userId))) return { source: 'platform' };
	} catch (err) {
		console.warn('[xai-access] could not decide the xAI key for a caller:', err?.message || err);
	}
	return null;
}

/** Options for the xai-image calls from a grant: the caller's key when it is theirs. */
export const xaiCallKey = (grant) => (grant?.source === 'byok' ? { apiKey: grant.apiKey } : {});
