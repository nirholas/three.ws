// Layout of the /api/page-og share cards (the og:image of every catalogued page,
// /forge included).
//
// Satori sizes boxes the CSS way: content-box unless told otherwise. Both card
// roots set width/height 100% plus padding, so without border-box the card was
// 1352x770 drawn on a 1200x630 canvas. The section pill was cut off at the right
// edge ("B" of BUILD) and the whole bottom row (the route, and the tagline or
// the carbon footer) fell below the image. The description was also cut
// mid-word ("with li…"). These tests render the real card trees with satori and
// read glyph positions from the SVG it emits.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import satori from 'satori';

import { card, carbonCard, clampWords, SECTIONS } from '../api/page-og.js';

const WIDTH = 1200;
const HEIGHT = 630;
const font = (f) => readFileSync(new URL(`../api/_lib/fonts/${f}`, import.meta.url));
const FONTS = [
	{ name: 'geist', data: font('Geist-Regular.ttf'), weight: 400, style: 'normal' },
	{ name: 'IBM Plex Sans', data: font('IBMPlexSans-Regular.ttf'), weight: 400, style: 'normal' },
	{ name: 'IBM Plex Sans', data: font('IBMPlexSans-SemiBold.ttf'), weight: 600, style: 'normal' },
	{ name: 'IBM Plex Mono', data: font('IBMPlexMono-Regular.ttf'), weight: 400, style: 'normal' },
];

// Satori draws each text run as one <path> of absolute M/L/Q/C/Z commands, so
// every coordinate pair in such an outline is a point on a glyph. Rounded
// borders are paths too, but they use arc (A) commands, whose flags are not
// coordinates, so those are skipped.
async function render(node) {
	const svg = await satori(node, { width: WIDTH, height: HEIGHT, fonts: FONTS });
	const pts = [];
	for (const [, d] of svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)) {
		if (/[Aa]/.test(d)) continue;
		const nums = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
		for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
	}
	// The first full-bleed rect satori writes is the root box: the card itself.
	const root = svg.match(/<rect x="0" y="0" width="([\d.]+)" height="([\d.]+)"/);
	return { pts, root: root ? { width: Number(root[1]), height: Number(root[2]) } : null };
}

const FORGE = {
	title: 'Forge: AI 3D Model Generator',
	desc: 'Type a prompt, or drop in photos or a sketch, and get a downloadable textured 3D model (GLB). Pick from multiple generation engines with live health status.',
	route: '/forge',
};

describe('page-og card layout', () => {
	it('draws every glyph of the /forge card inside the 1200x630 canvas, bottom row included', async () => {
		const section = SECTIONS.build;
		const { pts, root } = await render(
			card({ title: FORGE.title, desc: clampWords(FORGE.desc, 140), section, route: FORGE.route, accent: section.accent }),
		);
		expect(root).toEqual({ width: WIDTH, height: HEIGHT });
		expect(pts.length).toBeGreaterThan(100);
		const outside = pts.filter((p) => p.x < 0 || p.x > WIDTH || p.y < 0 || p.y > HEIGHT);
		expect(outside).toEqual([]);
		// The route and tagline row sits in the bottom padding band, not off-canvas.
		expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThan(HEIGHT - 120);
		// The pill keeps the same right margin as the wordmark's left margin.
		expect(Math.max(...pts.map((p) => p.x))).toBeLessThan(WIDTH - 60);
	});

	it('keeps the carbon variant footer and route inside the canvas', async () => {
		const { pts, root } = await render(
			carbonCard({
				title: 'IBM Granite Guardian Tutorial',
				desc: 'Governing autonomous AI agents: allow, review, block.',
				section: SECTIONS.learn,
				route: '/docs',
				footer: 'Built on IBM watsonx.ai',
			}),
		);
		expect(root).toEqual({ width: WIDTH, height: HEIGHT });
		const outside = pts.filter((p) => p.x < 0 || p.x > WIDTH || p.y < 0 || p.y > HEIGHT);
		expect(outside).toEqual([]);
		expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThan(HEIGHT - 120);
	});
});

describe('page-og description clamp', () => {
	it('cuts a long description at a word boundary, never mid-word', () => {
		const out = clampWords(FORGE.desc, 140);
		expect(out.length).toBeLessThanOrEqual(140);
		expect(out.endsWith('…')).toBe(true);
		const kept = out.slice(0, -1);
		expect(FORGE.desc.startsWith(kept)).toBe(true);
		// The next character in the source is a space: the last word is whole.
		expect(FORGE.desc[kept.length]).toBe(' ');
		expect(kept).not.toMatch(/[\s,;:]$/);
	});

	it('leaves text that fits untouched', () => {
		expect(clampWords('Short desc', 140)).toBe('Short desc');
		expect(clampWords('  padded  ', 140)).toBe('padded');
	});

	it('still cuts a single unbroken token so the card cannot overflow', () => {
		const long = 'x'.repeat(200);
		const out = clampWords(long, 140);
		expect(out.length).toBe(140);
		expect(out.endsWith('…')).toBe(true);
	});
});
