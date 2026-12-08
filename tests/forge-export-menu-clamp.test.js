// The Forge download menu is right-anchored to its split button and opens over
// the result card. The card clips its overflow (overflow: hidden), so at a
// 1280px desktop the menu's left 62px, where every format name sits, was cut
// off ("OpenUSD" read as "USD") while the viewport-only clamp saw nothing
// wrong: the menu's left edge was at x=471, well inside the screen. At 320px
// the card is 288px wide, narrower than the 290px menu, so no slide alone can
// show both the names and the status column. The placement keeps the menu
// inside the nearest clipping ancestor on both sides and narrows it when the
// card is the narrower of the two.

import { describe, it, expect } from 'vitest';
import { clipBounds, menuPlacement } from '../src/forge-export-menu-clamp.js';

// A minimal element tree: what clipBounds reads from the DOM is each
// ancestor's computed overflow and its left and right edges.
function node(left, right, overflowX = 'visible', parent = null) {
	return { parentElement: parent, style: { overflowX }, getBoundingClientRect: () => ({ left, right }) };
}
const styleOf = (el) => el.style;
const placedEdges = ({ anchorRight, menuWidth }, { shift, width }) => {
	const w = width ?? menuWidth;
	return [anchorRight - w + shift, anchorRight + shift];
};

describe('menuPlacement', () => {
	it('leaves a menu alone when it already sits inside the bound', () => {
		const p = menuPlacement({ anchorRight: 900, menuWidth: 290, bound: { left: 533, right: 1229 } });
		expect(p).toEqual({ shift: 0, width: null });
	});

	it('slides the menu right so its left edge clears a clipping card (the 1280px case)', () => {
		// Measured on /forge at 1280x900: button right edge 760.9, menu 290 wide,
		// .panel.result clipping x=533.06..1228.81.
		const input = { anchorRight: 760.90625, menuWidth: 290, bound: { left: 533.0625, right: 1228.8125 } };
		const p = menuPlacement(input);
		const [left, right] = placedEdges(input, p);
		expect(p.width).toBe(null);
		expect(left).toBeGreaterThanOrEqual(533.0625 + 12);
		expect(right).toBeLessThanOrEqual(1228.8125 - 12);
	});

	it('narrows the menu to the card when the card is narrower than the menu (the 320px case)', () => {
		// Measured at 320x900: card x=16..304, button right edge 304.8.
		const input = { anchorRight: 304.8125, menuWidth: 290, bound: { left: 16, right: 304 } };
		const p = menuPlacement(input);
		const [left, right] = placedEdges(input, p);
		expect(p.width).toBe(264);
		expect(left).toBeGreaterThanOrEqual(16 + 12 - 0.5);
		expect(right).toBeLessThanOrEqual(304 - 12 + 0.5);
	});

	it('keeps the screen gutter when nothing but the screen bounds it', () => {
		const input = { anchorRight: 244, menuWidth: 290, bound: { left: 0, right: 320 } };
		const p = menuPlacement(input);
		const [left, right] = placedEdges(input, p);
		expect(p.width).toBe(null);
		expect(left).toBe(12);
		expect(right).toBeLessThanOrEqual(308);
	});
});

describe('clipBounds', () => {
	it('is the screen when no ancestor clips', () => {
		const body = node(0, 1280);
		const card = node(533, 1229, 'visible', body);
		const menu = node(471, 761, 'visible', card);
		expect(clipBounds(menu, { styleOf, viewportWidth: 1280 })).toEqual({ left: 0, right: 1280 });
	});

	it('is the clipping card the menu opens over', () => {
		const body = node(0, 1280);
		const card = node(533.0625, 1228.8125, 'hidden', body);
		const split = node(600, 761, 'visible', card);
		const menu = node(471, 761, 'visible', split);
		expect(clipBounds(menu, { styleOf, viewportWidth: 1280 })).toEqual({ left: 533.0625, right: 1228.8125 });
	});

	it('is the intersection when clipping containers nest', () => {
		const page = node(20, 1300, 'clip');
		const card = node(533, 1229, 'auto', page);
		const menu = node(471, 761, 'visible', card);
		expect(clipBounds(menu, { styleOf, viewportWidth: 1280 })).toEqual({ left: 533, right: 1229 });
	});
});
