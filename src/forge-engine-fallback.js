// Where the Forge engine picker moves a user whose selected engine cannot serve
// their input (a text-only engine once a reference photo is attached, or a lane
// that went down or got region-blocked).
//
// Order, first match wins, buttons in catalog order within each step:
//   1. the standing default (`preferId`), when it is enabled and not a
//      bring-your-own-key engine without a house key;
//   2. a free lane that reads healthy;
//   3. a free lane that is busy;
//   4. any enabled engine that runs without the user's own key;
//   5. a keyless BYOK engine, only when nothing else is enabled (the key field
//      then tells the user what it needs).
// A keyless BYOK engine answers "needs your API key" to anyone who has not
// pasted one, so it is never chosen over a lane that can actually run.

/**
 * @typedef {{ id: string, disabled: boolean, byok: string, houseKey: boolean, free: boolean, health: string }} EngineChoice
 * @param {EngineChoice[]} engines picker buttons in display order
 * @param {{ preferId?: string|null }} [opts]
 * @returns {string|null} the engine id to select, or null when none is enabled
 */
export function pickFallbackEngine(engines, { preferId = null } = {}) {
	const enabled = (engines || []).filter((e) => e && !e.disabled);
	const needsUserKey = (e) => Boolean(e.byok) && !e.houseKey;
	const runnable = enabled.filter((e) => !needsUserKey(e));
	const healthy = (e) => !e.health || e.health === 'ok';
	const pick =
		runnable.find((e) => preferId && e.id === preferId) ||
		runnable.find((e) => e.free && healthy(e)) ||
		runnable.find((e) => e.free) ||
		runnable[0] ||
		enabled[0];
	return pick ? pick.id : null;
}

/** Read the picker buttons into the shape pickFallbackEngine takes. */
export function engineChoicesFrom(buttons) {
	return Array.from(buttons || [], (btn) => ({
		id: btn.dataset.backend,
		disabled: btn.disabled,
		byok: btn.dataset.byok || '',
		houseKey: btn.dataset.housekey === 'true',
		free: btn.dataset.free === 'true',
		health: btn.dataset.health || '',
	}));
}
