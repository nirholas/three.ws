// Geometry for keeping the Forge download menu readable (src/forge-export.js).
//
// The menu is right-anchored to the split button and opens over the result
// card. Two things can hide part of it: the screen edge on a narrow phone, and
// the card itself, which clips its overflow (at 1280px the card started 62px
// right of the menu's left edge, where the format names sit; at 320px the card
// is narrower than the menu). The menu is placed inside the tighter of the two
// on both sides, and narrowed when it cannot fit at its own width.

const CLIPS = new Set(['hidden', 'clip', 'auto', 'scroll']);

/**
 * The horizontal span, in viewport px, the element can be painted in: the
 * screen intersected with every clipping ancestor.
 * @param {Element} el
 * @param {{ styleOf?: (el: Element) => { overflowX: string }, viewportWidth?: number }} [opts]
 */
export function clipBounds(el, { styleOf = (e) => getComputedStyle(e), viewportWidth = document.documentElement.clientWidth } = {}) {
	let left = 0;
	let right = viewportWidth;
	for (let a = el.parentElement; a; a = a.parentElement) {
		if (!CLIPS.has(styleOf(a).overflowX)) continue;
		const r = a.getBoundingClientRect();
		left = Math.max(left, r.left);
		right = Math.min(right, r.right);
	}
	return { left, right };
}

/**
 * Where a right-anchored menu goes so it sits `gutter` px inside `bound`.
 * `shift` is the horizontal offset from its anchored position; `width` is the
 * narrower width to give it, or null when its own width fits.
 */
export function menuPlacement({ anchorRight, menuWidth, bound, gutter = 12 }) {
	const room = Math.max(0, bound.right - bound.left - 2 * gutter);
	const width = Math.min(menuWidth, room);
	const anchoredLeft = anchorRight - width;
	const minLeft = bound.left + gutter;
	const maxLeft = bound.right - gutter - width;
	// The names on the left matter most, so the left limit wins a tie.
	const left = Math.max(minLeft, Math.min(anchoredLeft, maxLeft));
	return { shift: left - anchoredLeft, width: width < menuWidth ? width : null };
}
