// The free generation allowance of one caller.
//
// Shared by the submit that spends it (api/forge.js) and the read that shows it
// (api/forge/usage.js), so the dashboard can never state a different ceiling
// than the one that is enforced.

import { verifyTierPass, TIERS } from './three-tier.js';
import { resolveCompAccess, COMP_TIER } from './comp-access.js';

// Holder perk (Lever 2): a presented, verified $THREE tier pass lifts the free
// generation ceiling by that tier's multiplier. The pass is pure-HMAC verifiable
// (no RPC/price feed), so this adds zero latency to the anonymous free lane. An
// absent or invalid pass simply leaves the multiplier at 1 (the base 60/h).
// A comped account (api/_lib/comp-access.js) gets the top multiplier without a
// pass. Its lookup is cookie-guarded, so the anonymous path stays query-free.
export async function freeLaneMultiplier(req, body) {
	const token = req.headers?.['x-three-tier-pass'] || body?.tier_pass || null;
	let fromPass = 1;
	if (token) {
		const payload = verifyTierPass(token);
		const tier = payload ? TIERS.find((t) => t.level === payload.level) : null;
		fromPass = tier?.rateMultiplier || 1;
	}
	// A pass that actually lifts the ceiling short-circuits: the holder perk is
	// already proven and no lookup is worth doing. A Member-level (or absent) pass
	// lifts nothing, so fall through and let a comp answer instead.
	if (fromPass > 1) return fromPass;
	const { comped } = await resolveCompAccess(req);
	return comped ? COMP_TIER.rateMultiplier || 1 : fromPass;
}
