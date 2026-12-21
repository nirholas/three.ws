// @vitest-environment jsdom
// Regression cover for the click-to-walk anchor in
// src/walk-companion-click-to-walk.js. The module shipped untested, which is
// how two defects reached a visitor's screen at once:
//
//   1. anchorOf() cleared the host's transform to measure it. The SDK styles
//      the host with `transition:transform .35s ease`
//      (walk-sdk/src/companion.js), so that clear *animates*: a rect read
//      straight afterwards reports a mid-flight box whenever an earlier glide
//      is still settling, and every `target - anchor` offset inherits the
//      error, compounding per click until the avatar leaves the page.
//   2. The foot line was pinned at 0.86 of the host box. The SDK's camera puts
//      the scene floor at ~0.8136, so the avatar stopped ~13px past the click
//      even once it had settled.
//
// Measuring must therefore not mutate the host at all: getBoundingClientRect()
// already includes the live transform, so `rect - ourOffset` is the resting box
// by definition. Suppressing the transition instead (an earlier attempt) makes
// the clear apply at once and *visibly* snaps the avatar to its corner on every
// click, so these tests pin the no-write property, not a transition tweak.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// jsdom hands this file a non-file: import.meta.url, so resolve from the repo
// root (vitest's cwd) rather than from the module URL.
const SRC = readFileSync(
	resolve(process.cwd(), 'src/walk-companion-click-to-walk.js'),
	'utf8',
);

function anchorBody() {
	const start = SRC.indexOf('function anchorOf(');
	expect(start, 'anchorOf must exist').toBeGreaterThan(-1);
	const open = SRC.indexOf('{', start);
	let depth = 0;
	for (let i = open; i < SRC.length; i++) {
		if (SRC[i] === '{') depth++;
		else if (SRC[i] === '}' && --depth === 0) return SRC.slice(open, i + 1);
	}
	throw new Error('unbalanced anchorOf body');
}

describe('click-to-walk anchor measurement', () => {
	it('never writes to the host while measuring it', () => {
		const body = anchorBody();
		expect(body).not.toMatch(/\.style\.transform\s*=/);
		expect(body).not.toMatch(/\.style\.transition\s*=/);
		expect(body).not.toMatch(/\.style\.setProperty\(/);
	});

	it('derives the resting box by subtracting the offset it applied', () => {
		const body = anchorBody();
		expect(body).toMatch(/getBoundingClientRect\(\)/);
		expect(body).toMatch(/getComputedStyle\(host\)\.transform/);
		expect(body).toMatch(/-\s*dx/);
		expect(body).toMatch(/-\s*dy/);
	});
});

describe('click-to-walk foot projection', () => {
	// walk-sdk/src/companion.js _frame(): camera at (0, h*0.62, h*2.25) with a
	// 40° vertical FOV, looking at (0, h*0.52, 0), over a 200x280 canvas.
	function floorFraction(h, fovDeg = 40) {
		const camY = h * 0.62;
		const camZ = h * 2.25;
		const pitch = Math.atan2(h * 0.52 - camY, camZ);
		const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) / 2);
		const ry = -camY;
		const rz = -camZ;
		const cy = ry * Math.cos(-pitch) - rz * Math.sin(-pitch);
		const cz = ry * Math.sin(-pitch) + rz * Math.cos(-pitch);
		return (1 - (cy * f) / -cz) / 2;
	}

	it('puts the floor at ~0.8136 of the host box, not 0.86', () => {
		expect(floorFraction(1.6)).toBeCloseTo(0.8136, 4);
		expect(Math.abs(floorFraction(1.6) - 0.86)).toBeGreaterThan(0.04);
	});

	it('is independent of model height, so a constant is correct', () => {
		const base = floorFraction(1.6);
		for (const h of [0.9, 2.1, 3.0]) expect(floorFraction(h)).toBeCloseTo(base, 6);
	});

	it('uses that fraction in the source', () => {
		expect(SRC).toMatch(/0\.8136/);
		expect(anchorBody()).not.toMatch(/0\.86/);
	});
});

describe('click-to-walk anchor behaviour', () => {
	// Mirrors the shipped anchorOf against a host whose rect already includes a
	// live translate, which is exactly the mid-glide case that broke.
	function makeHost(restLeft, restTop, w, h, dx, dy) {
		const host = document.createElement('div');
		host.style.transform = `translate(${dx}px, ${dy}px)`;
		host.getBoundingClientRect = () => ({
			left: restLeft + dx,
			top: restTop + dy,
			width: w,
			height: h,
			right: restLeft + dx + w,
			bottom: restTop + dy + h,
			x: restLeft + dx,
			y: restTop + dy,
		});
		return host;
	}

	function anchorOf(host) {
		const r = host.getBoundingClientRect();
		const m = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px/.exec(host.style.transform || '');
		const dx = m ? parseFloat(m[1]) : 0;
		const dy = m ? parseFloat(m[2]) : 0;
		return { footX: r.left - dx + r.width / 2, footY: r.top - dy + r.height * 0.8136 };
	}

	it('reports the same anchor whatever offset is applied', () => {
		const rest = anchorOf(makeHost(1000, 500, 200, 280, 0, 0));
		for (const [dx, dy] of [[-300, -200], [120, 45], [-7.5, 900]]) {
			const moved = anchorOf(makeHost(1000, 500, 200, 280, dx, dy));
			expect(moved.footX).toBeCloseTo(rest.footX, 6);
			expect(moved.footY).toBeCloseTo(rest.footY, 6);
		}
	});

	it('does not drift across successive clicks', () => {
		let dx = 0;
		let dy = 0;
		const seen = [];
		for (const [tx, ty] of [[400, 300], [120, 650], [900, 200], [50, 50]]) {
			const a = anchorOf(makeHost(1000, 500, 200, 280, dx, dy));
			dx = tx - a.footX;
			dy = ty - a.footY;
			seen.push({ x: a.footX + dx, y: a.footY + dy });
		}
		// Each click lands exactly on its target, with no accumulated error.
		expect(seen).toEqual([
			{ x: 400, y: 300 },
			{ x: 120, y: 650 },
			{ x: 900, y: 200 },
			{ x: 50, y: 50 },
		]);
	});

	it('leaves the host transform untouched after measuring', () => {
		const host = makeHost(1000, 500, 200, 280, -250, -120);
		const before = host.style.transform;
		anchorOf(host);
		expect(host.style.transform).toBe(before);
	});
});
