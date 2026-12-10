// Argument reading shared by the apply_animation tool and the two price tables
// that quote it (api/_lib/pump-pricing.js for /api/mcp, api/_mcp3d/pricing.js
// for /api/mcp-3d). Kept dependency-free so the pricing modules can import it
// without pulling in three.js.
//
// apply_animation accepts one preset (`animation: "walk"`, the original form)
// or a list (`animations: ["idle", "walk", "wave"]`) baked onto the same rig in
// one call. Each clip is a full retarget (and a bake when format="glb"), so the
// x402 price is the per-clip price times the clip count: a batch never runs N
// retargets for one retarget's price, the same rule mcp-batch-price.js applies
// to batched tools/call bodies.

/** Most presets one apply_animation call will retarget. */
export const MAX_ANIMATIONS_PER_CALL = 8;

/**
 * The preset names a call asked for, in request order, deduplicated. Both
 * fields may be given: `animation` comes first, then `animations`. Non-string
 * and empty entries are kept out so validation can report what is missing
 * rather than look up "undefined".
 *
 * @param {{ animation?: unknown, animations?: unknown }} args
 * @returns {string[]}
 */
export function requestedAnimations(args) {
	const names = [];
	if (typeof args?.animation === 'string') names.push(args.animation);
	if (Array.isArray(args?.animations)) {
		for (const name of args.animations) if (typeof name === 'string') names.push(name);
	}
	return [...new Set(names.map((n) => n.trim()).filter(Boolean))];
}

/**
 * How many clips to charge for: at least one (the price of any call), at most
 * MAX_ANIMATIONS_PER_CALL (a longer list is rejected before any work runs).
 *
 * @param {{ animation?: unknown, animations?: unknown }} args
 * @returns {number}
 */
export function animationClipCount(args) {
	return Math.max(1, Math.min(MAX_ANIMATIONS_PER_CALL, requestedAnimations(args).length));
}
