// Loads the Forge's model tools (src/forge-result-tools.js) after first paint.
//
// The tools (Refine, Rig, Materials, Stylize, Optimize, Segment, Game-ready,
// Hero clip, Export, Reel, Iterate, More like this) used to be module scripts
// on pages/forge.html, which Vite bundles into the page's entry chunk. That made
// the prompt box wait for all of them to download and run although none of
// them has anything to show until a model exists.
//
// Now this small module is the only one on the first load. It imports the tools
// when the browser is idle after the page has loaded, or at once when a model
// appears first (a /forge?creation= deep link shows one within a second). The
// tools learn about a model only from `forge:model-ready`, so this module keeps
// the latest one it heard, plus a pending `forge:refine-here` (the rate-limit
// panel's "Refine locally"), and replays them once the tools are in. It stops
// listening before it replays, and nothing else on the page listens for those
// events, so every tool hears each model once.
//
// A failed download (a dropped connection, a deploy that replaced the chunk) is
// forgotten: the next model, or the next "Refine locally", tries again. When the
// failure followed a model the visitor is looking at, they are told why the tool
// buttons are missing.

import { announcePolite } from './forge-sr.js';

const IDLE_TIMEOUT_MS = 3000;

export const FAILED_TOOLS_MESSAGE =
	"The model tools didn't load. Check your connection: they will try again with the next model.";

/**
 * Start the loader. `load` imports the tools; tests pass their own.
 * Returns `{ ensureLoaded }` so a caller can force the import.
 */
export function startForgeTools({
	doc = document,
	win = window,
	load = () => import('./forge-result-tools.js'),
} = {}) {
	let loaded = false;
	let pending = null;
	let lastModel = null;
	let refineHere = false;

	const replay = () => {
		doc.removeEventListener('forge:model-ready', onModelReady);
		doc.removeEventListener('forge:refine-here', onRefineHere);
		if (lastModel) doc.dispatchEvent(new CustomEvent('forge:model-ready', { detail: lastModel }));
		if (refineHere) doc.dispatchEvent(new CustomEvent('forge:refine-here'));
		lastModel = null;
		refineHere = false;
	};

	const ensureLoaded = () => {
		if (loaded) return Promise.resolve();
		if (!pending) {
			pending = Promise.resolve()
				.then(load)
				.then(
					() => {
						loaded = true;
						replay();
					},
					(err) => {
						pending = null;
						if (lastModel || refineHere) announcePolite(FAILED_TOOLS_MESSAGE, doc);
						throw err;
					},
				);
		}
		return pending;
	};

	function onModelReady(e) {
		lastModel = e.detail || {};
		ensureLoaded().catch(() => {});
	}

	function onRefineHere() {
		refineHere = true;
		ensureLoaded().catch(() => {});
	}

	doc.addEventListener('forge:model-ready', onModelReady);
	doc.addEventListener('forge:refine-here', onRefineHere);

	const idleLoad = () => ensureLoaded().catch(() => {});
	const schedule = () => {
		if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(idleLoad, { timeout: IDLE_TIMEOUT_MS });
		// Safari has no requestIdleCallback; the next task after load is close enough.
		else win.setTimeout(idleLoad, 0);
	};
	if (doc.readyState === 'complete') schedule();
	else win.addEventListener('load', schedule, { once: true });

	return { ensureLoaded };
}

// Start on the Forge page itself; a test imports the module without starting it.
if (typeof document !== 'undefined' && document.querySelector('main.forge-main')) startForgeTools();
