// The unattended kiosk's clock for the browser digital human (/audio2face?kiosk=1):
// when to speak an attract line, and when to clear the last visitor's
// conversation. The page (src/voice/digital-human-page.js) feeds it activity
// and asks it once a second what to do.

export const KIOSK_TIMING = Object.freeze({
	// Speak an attract line once nobody has talked for this long ...
	attractAfterMs: 30_000,
	// ... and again at most this often.
	attractEveryMs: 45_000,
	// Clear the conversation and reset the camera after this much quiet.
	resetAfterMs: 75_000,
});

export function createKioskLoop(timing = KIOSK_TIMING) {
	let lastActive = 0;
	let lastAttract = -Infinity;
	return {
		/** The booth was started (the tap-to-start gesture). */
		start(now) {
			lastActive = now;
			lastAttract = -Infinity;
		},
		/**
		 * Something happened at the booth: a press, a turn, a reply finishing.
		 * The attract loop's own lines finishing (source 'attract') are not
		 * activity: counting them kept the quiet under the reset threshold
		 * forever, so the last visitor's conversation never cleared.
		 */
		activity(now, { source = 'visitor' } = {}) {
			if (source === 'attract') return;
			lastActive = now;
		},
		/**
		 * One tick. `busy` is a turn running, the button held or the avatar
		 * speaking; `attracting` is an attract line in flight; `hasConversation`
		 * is anything on screen from the last visitor.
		 * @returns {('reset'|'attract')[]}
		 */
		tick(now, { busy = false, attracting = false, hasConversation = false } = {}) {
			if (busy) return [];
			const idle = now - lastActive;
			const actions = [];
			if (idle > timing.resetAfterMs && hasConversation) actions.push('reset');
			if (!attracting && idle > timing.attractAfterMs && now - lastAttract > timing.attractEveryMs) {
				lastAttract = now;
				actions.push('attract');
			}
			return actions;
		},
	};
}
