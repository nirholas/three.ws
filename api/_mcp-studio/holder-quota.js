// The $THREE holder multiplier on the studio's hourly generation quota.
//
// Holding $THREE multiplies the free generation quota (TIERS[].rateMultiplier in
// ../_lib/three-tier.js). A browser proves its tier with a signed pass; an MCP
// client has no page to mint one, so the studio reads the signed-in account's
// linked wallet instead. The answer is remembered briefly, because a person
// generating in a loop should cost one balance read, not one per model.

import { sql } from '../_lib/db.js';
import { COMP_TIER, isCompedUser } from '../_lib/comp-access.js';
import { resolveUserTier } from '../_lib/three-tier.js';

const HOLDER_TTL_MS = 5 * 60_000;
// A base answer may be an RPC failure rather than an empty wallet, so ask again soon.
const BASE_TTL_MS = 60_000;
// A slow balance read must not hold up a generation; it still fills the cache when it lands.
const READ_BUDGET_MS = 3_000;
const MAX_ENTRIES = 5_000;

const known = new Map(); // userId -> { multiplier, until }

/** Drops every remembered answer. For tests. */
export function resetHolderMultipliers() {
	known.clear();
}

async function read(userId) {
	const [user] = await sql`select id, username, email, wallet_address from users where id = ${userId} limit 1`;
	if (!user) return 1;
	if (isCompedUser(user)) return COMP_TIER.rateMultiplier || 1;
	if (!user.wallet_address) return 1;
	const { tier } = await resolveUserTier(user);
	return tier.rateMultiplier || 1;
}

/**
 * How many times the base hourly quota this account gets: 1 for a non-holder, and
 * 1 on any failure, so a chain or database fault never refuses a generation.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function holderMultiplier(userId) {
	const hit = known.get(userId);
	if (hit && hit.until > Date.now()) return hit.multiplier;
	const pending = read(userId)
		.catch(() => 1)
		.then((multiplier) => {
			if (known.size >= MAX_ENTRIES) known.clear();
			known.set(userId, { multiplier, until: Date.now() + (multiplier > 1 ? HOLDER_TTL_MS : BASE_TTL_MS) });
			return multiplier;
		});
	let timer;
	const budget = new Promise((resolve) => {
		timer = setTimeout(() => resolve(1), READ_BUDGET_MS);
		timer.unref?.();
	});
	return Promise.race([pending, budget]).finally(() => clearTimeout(timer));
}
