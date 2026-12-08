// /forge-max is the Forge (pages/forge.html, routed in vercel.json) opened with
// the High tier set, so the top tier has a stable address. This module holds
// the page copy that mode swaps in; src/forge.js selects the tier and calls
// brandForgeMax once on that route.
//
// The subtitle names only what High changes on every lane: a vision check with
// one possible remake, a fresh run that never reuses a cached result, and the
// $THREE gate. The face budget reaches only engines that take one, so it is not
// promised (tests/forge-max-claims.test.js checks each claim against the server).

export const FORGE_MAX_TITLE = 'Forge Max: Highest-Quality Text & Image to 3D · three.ws';
export const FORGE_MAX_HEADING = 'Forge Max';
export const FORGE_MAX_SUBTITLE =
	'The Forge with the High tier set: every model gets a vision check and can be remade once if it falls short, and every run is fresh, never served from a cache. A $THREE holder perk.';

/**
 * Swap the page header for the /forge-max destination. Both locale annotations
 * come off each element before the write: the h1 carries data-i18n-html (its
 * value holds markup), and leaving it on let the locale pass, which lands after
 * this script, put the /forge heading back over "Forge Max"
 * (tests/forge-max-mode.test.js).
 * @param {Document} doc
 */
export function brandForgeMax(doc = document) {
	const swap = (el, text) => {
		if (!el) return;
		el.removeAttribute('data-i18n');
		el.removeAttribute('data-i18n-html');
		el.textContent = text;
	};
	swap(doc.querySelector('.forge-head h1'), FORGE_MAX_HEADING);
	swap(doc.querySelector('.forge-head p'), FORGE_MAX_SUBTITLE);
}
