// The /play entry. It imports nothing heavier than the intro card, so a
// first-time visitor reads what the page is within one small chunk, then it
// loads the 3D world (play-world.js) behind the card. Before this split the
// page's module scripts were one entry chunk: three.js, physics and the whole
// scene had to download and build before the card could mount, which on a
// mid-range phone over slow 4G was most of a minute.

import { showPlayIntroEarly } from './play-intro.js';

showPlayIntroEarly();

// A chunk that cannot load (most often a cached page pointing at files a
// deploy has since replaced) is the one failure only a reload fixes. The
// rejection reads "Failed to fetch dynamically imported module", which the
// play.html boot watchdog deliberately ignores as network noise, so it is
// reported to the watchdog by name and the player gets its reload card at
// once instead of a loader that never finishes.
import('./play-world.js').catch((err) => {
	console.error('[play] the world failed to load:', err);
	window.dispatchEvent(new CustomEvent('kx:world-load-failed', { detail: { message: err?.message || String(err) } }));
});
