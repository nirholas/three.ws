// Who may spend the platform's xAI key (env GROK_API_KEY).
//
// Owner rule, 2026-12-19: no account outside the team runs on the platform
// key until every Grok feature has been tested internally, staging included.
// Internal means a platform admin as api/_lib/admin.js defines it (is_admin,
// or a primary or linked wallet on the admin list). A caller's own xAI key
// (BYOK) is theirs to spend and is not gated here.

import { sql } from './db.js';
import { isAdminUser } from './admin.js';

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
