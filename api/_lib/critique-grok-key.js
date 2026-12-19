// Which xAI key, if any, the Grok critic may use for one review.
//
// Owner decision 2026-12-19: no user runs on the platform's xAI key until the
// team has tested every Grok feature itself. So, in order:
//
//   1. the caller's own Grok key, saved at PATCH /api/user/provider-keys (BYOK)
//   2. the platform key (GROK_API_KEY), for internal accounts only: an admin by
//      wallet or the is_admin flag (api/_lib/admin.js), who test the features
//   3. none: the platform vision chain reviews instead
//
// A caller with no account (the platform-secret path, a script without a user)
// gets no key here; an operator script that should use the platform key passes
// it to critiqueModel itself (scripts/critique-model.mjs does).

import { env } from './env.js';
import { sql } from './db.js';
import { loadOwnerGrokKey } from './agent-grok-key.js';
import { isAdminUser } from './admin.js';

/** True when the account is internal (an admin). Any lookup failure is "no". */
export async function isInternalAccount(userId) {
	if (!userId) return false;
	try {
		const [user] = await sql`select id, wallet_address, is_admin from users where id = ${userId}`;
		return await isAdminUser(user || null);
	} catch (err) {
		console.warn('[critique-grok-key] could not read the account:', err?.message || err);
		return false;
	}
}

/**
 * @param {string|null|undefined} accountId
 * @param {{ loadOwn?: Function, isInternal?: Function, platformKey?: string|null }} [deps]
 * @returns {Promise<{ key: string|null, source: 'own'|'platform'|null }>}
 */
export async function critiqueGrokKey(accountId, { loadOwn = loadOwnerGrokKey, isInternal = isInternalAccount, platformKey = env.GROK_API_KEY } = {}) {
	if (!accountId) return { key: null, source: null };
	let own = null;
	try {
		own = await loadOwn(accountId);
	} catch (err) {
		console.warn('[critique-grok-key] could not load the saved Grok key:', err?.message || err);
	}
	if (own) return { key: own, source: 'own' };
	if (platformKey && (await isInternal(accountId))) return { key: platformKey, source: 'platform' };
	return { key: null, source: null };
}
