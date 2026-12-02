// @ts-check
// Custody policy: which accounts the platform may still hold keys for.
//
// Holding a person's keys and moving their money is money transmission, so
// three.ws stopped taking custody for new accounts. The rule is one line:
//
//   An account opened before CUSTODY_CUTOFF keeps platform-held wallets (its
//   agents' wallets and its master wallet, existing and new). An account opened
//   on or after it never gets a platform-held key. It connects its own wallet
//   and signs its own transactions.
//
// Nothing here touches a wallet that already exists, and nothing ever blocks a
// withdrawal: the gate only stops NEW keys from being minted for new accounts.
// The product record is `platform_custody` in ./closed-products.js; a refusal is
// a ProductClosedError (HTTP 451, code product_closed).
//
// Fails closed: an owner that cannot be found, or an account whose age cannot
// be read, is treated as a new account. A key that was never minted can always
// be minted later; a key minted by mistake is custody that cannot be undone.

import { sql } from './db.js';
import { withDbRetry } from './db-retry.js';
import { ProductClosedError } from './closed-products.js';

export const CUSTODY_CUTOFF = '2026-12-02T00:00:00.000Z';
const CUTOFF_MS = Date.parse(CUSTODY_CUTOFF);

// created_at never changes, so a verdict per user is cached for the process
// lifetime (bounded). Lookup failures are never cached.
const CACHE_MAX = 10_000;
/** @type {Map<string, boolean>} */
const _allowed = new Map();

function remember(userId, allowed) {
	if (_allowed.size >= CACHE_MAX) _allowed.delete(_allowed.keys().next().value);
	_allowed.set(userId, allowed);
}

/** Test hook. */
export function resetCustodyPolicyCache() {
	_allowed.clear();
}

/**
 * True when an account opened at `createdAt` may hold platform-held wallets.
 * Pure. A missing or unparseable date is treated as new (not allowed).
 * @param {Date|string|number|null|undefined} createdAt
 */
export function custodyAllowedForCreatedAt(createdAt) {
	if (createdAt === null || createdAt === undefined || createdAt === '') return false;
	const ms = createdAt instanceof Date ? createdAt.getTime() : Date.parse(String(createdAt));
	if (!Number.isFinite(ms)) return false;
	return ms < CUTOFF_MS;
}

/**
 * May the platform mint a key for this account? Throws on a database failure
 * so the caller fails closed; resolves false for an unknown user.
 * @param {string|null|undefined} userId
 * @returns {Promise<boolean>}
 */
export async function custodyAllowedForUser(userId) {
	if (!userId) return false;
	const key = String(userId);
	const hit = _allowed.get(key);
	if (hit !== undefined) return hit;
	const rows = await withDbRetry(() => sql`select created_at from users where id = ${key} limit 1`, {
		timeoutMs: 5_000,
	});
	const row = rows?.[0];
	if (!row) return false;
	const allowed = custodyAllowedForCreatedAt(row.created_at);
	remember(key, allowed);
	return allowed;
}

/**
 * May the platform mint a key for this agent? Decided by the agent's owner.
 * An agent with no owner (a platform demo or seed agent) is a platform wallet,
 * not a user's, and stays allowed. Throws on a database failure.
 * @param {string|null|undefined} agentId
 * @returns {Promise<boolean>}
 */
export async function custodyAllowedForAgent(agentId) {
	if (!agentId) return false;
	const rows = await withDbRetry(
		() => sql`
			select a.user_id, u.created_at
			from agent_identities a
			left join users u on u.id = a.user_id
			where a.id = ${String(agentId)}
			limit 1
		`,
		{ timeoutMs: 5_000 },
	);
	const row = rows?.[0];
	if (!row) return false;
	if (!row.user_id) return true;
	const allowed = custodyAllowedForCreatedAt(row.created_at);
	remember(String(row.user_id), allowed);
	return allowed;
}

/**
 * Refuse (throw ProductClosedError 'platform_custody') unless the account may
 * hold a platform-held key.
 * @param {string|null|undefined} userId
 */
export async function assertCustodyAllowedForUser(userId) {
	if (!(await custodyAllowedForUser(userId))) throw new ProductClosedError('platform_custody');
}

/**
 * Refuse (throw ProductClosedError 'platform_custody') unless the agent's owner
 * may hold a platform-held key.
 * @param {string|null|undefined} agentId
 */
export async function assertCustodyAllowedForAgent(agentId) {
	if (!(await custodyAllowedForAgent(agentId))) throw new ProductClosedError('platform_custody');
}
