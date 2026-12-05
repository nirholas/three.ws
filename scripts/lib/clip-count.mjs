// The public "N+ animation clips" claim, derived from the curated manifest so
// the home and pricing pages never quote a number the library does not have.
// Used by scripts/build-animations.mjs after each manifest build; pinned by
// tests/pricing-facts.test.js.

/** Round down to the nearest 10 for an "N+" claim; never below 89. */
export function clipCountDisplay(count) {
	return `${Math.max(89, Math.floor(count / 10) * 10)}+`;
}

/** Rewrite every clip-count claim in a page's HTML to `display` (e.g. "110+"). */
export function patchClipCount(html, display) {
	return html
		.replace(/\d+\+ motion clips/g, `${display} motion clips`)
		.replace(/\d+\+ animation clips/g, `${display} animation clips`)
		.replace(/(<span id="bento-anim-count">)\d+\+(<\/span>)/, `$1${display}$2`)
		.replace(/(<td data-i18n="pricing\.animation_clips">Animation clips<\/td>\s*<td class="val">)\d+\+(<\/td>)/, `$1${display}$2`)
		.replace(/\d+\+ plus custom/g, `${display} plus custom`);
}
