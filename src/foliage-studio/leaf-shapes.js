// Leaf and petal outlines, as pure math so they can be tested without a
// canvas. Every outline lives in a unit frame: the base (petiole) at (0, 0),
// the tip at (0, 1), and x within [-0.5, 0.5]. The texture painter scales and
// rotates these into card layouts.

import { createRng } from './rng.js';

/**
 * Midrib profiles describe half-width along the midrib: w(y) = k * y^a * (1-y)^b,
 * rescaled so the widest point equals `width`. Lobes and teeth modulate it.
 */
const MIDRIB = {
	ovate: { label: 'Ovate', a: 0.75, b: 1.05, width: 0.4 },
	elliptic: { label: 'Elliptic', a: 1, b: 1, width: 0.3 },
	lanceolate: { label: 'Lanceolate', a: 0.6, b: 1.5, width: 0.19 },
	willow: { label: 'Willow', a: 0.8, b: 1.2, width: 0.1 },
	obovate: { label: 'Obovate', a: 1.5, b: 0.55, width: 0.4 },
	birch: { label: 'Serrated', a: 0.55, b: 1.1, width: 0.38, teeth: 22, toothDepth: 0.05 },
	elm: { label: 'Elm', a: 0.7, b: 1.1, width: 0.36, teeth: 30, toothDepth: 0.035, asym: 0.12 },
	oak: { label: 'Oak lobed', a: 0.9, b: 0.8, width: 0.36, lobes: 4.5, lobeDepth: 0.55 },
	holly: { label: 'Spiny', a: 0.9, b: 0.9, width: 0.32, lobes: 4, lobeDepth: 0.3, spiky: true },
	needle: { label: 'Needle', a: 0.15, b: 0.15, width: 0.03 },
	blade: { label: 'Grass blade', a: 0.04, b: 1.1, width: 0.07 },
	pinna: { label: 'Fern pinna', a: 0.5, b: 1.3, width: 0.16, lobes: 9, lobeDepth: 0.4 },
	'petal-round': { label: 'Round petal', a: 1.3, b: 0.45, width: 0.42 },
	'petal-pointed': { label: 'Pointed petal', a: 0.9, b: 0.9, width: 0.3 },
	'petal-ray': { label: 'Ray petal', a: 0.35, b: 0.25, width: 0.11, notch: 0.06 },
	'petal-broad': { label: 'Broad petal', a: 1.2, b: 0.3, width: 0.5, wave: 0.04 },
	'petal-tulip': { label: 'Tulip petal', a: 0.9, b: 0.7, width: 0.36 },
};

/** Polar profiles: r(theta) around a centre, for palmate and rounded leaves. */
const POLAR = {
	maple: { label: 'Maple', lobes: 5 },
	ginkgo: { label: 'Ginkgo fan' },
	round: { label: 'Round' },
	heart: { label: 'Heart' },
	clover: { label: 'Clover' },
};

export const LEAF_PROFILES = Object.freeze(
	[...Object.entries(MIDRIB), ...Object.entries(POLAR)].map(([id, p]) => ({ id, label: p.label })),
);

export function isLeafProfile(id) {
	return Object.hasOwn(MIDRIB, id) || Object.hasOwn(POLAR, id);
}

function midribOutline(p, steps, rng) {
	const { a, b } = p;
	// Peak of y^a (1-y)^b is at y = a / (a + b).
	const yPeak = a / (a + b);
	const peak = Math.pow(yPeak, a) * Math.pow(1 - yPeak, b) || 1;
	const right = [];
	const left = [];
	const jitter = rng ? () => 1 + (rng.next() - 0.5) * 0.06 : () => 1;
	for (let i = 0; i <= steps; i++) {
		const y = i / steps;
		let w = (Math.pow(y, a) * Math.pow(1 - y, b)) / peak;
		if (p.lobes) {
			const s = Math.abs(Math.sin(p.lobes * Math.PI * y));
			const shaped = p.spiky ? Math.pow(s, 0.35) : Math.pow(s, 0.7);
			w *= 1 - p.lobeDepth + p.lobeDepth * shaped;
		}
		if (p.teeth) {
			const phase = (p.teeth * y) % 1;
			w *= 1 - p.toothDepth * phase;
		}
		if (p.wave) w *= 1 + p.wave * Math.sin(y * 31);
		if (p.notch && y > 1 - p.notch) w = Math.max(w, 0.35 * (y - (1 - p.notch)) / p.notch);
		const width = p.width * w;
		const asym = p.asym ? 1 + p.asym * (1 - y) : 1;
		right.push([width * asym * jitter(), y]);
		left.push([-width * jitter(), y]);
	}
	if (p.notch) {
		// A shallow V cut into the tip, like a daisy ray floret.
		right[right.length - 1] = [p.width * 0.35, 1];
		left[left.length - 1] = [-p.width * 0.35, 1];
		right.push([0, 1 - p.notch]);
	}
	return [...right, ...left.reverse()];
}

function polarOutline(id, steps) {
	const pts = [];
	for (let i = 0; i <= steps; i++) {
		// t sweeps from the base, around through the tip, back to the base.
		const t = i / steps;
		const theta = -Math.PI + t * Math.PI * 2; // angle from straight up
		let r;
		if (id === 'maple') {
			const lobe = Math.abs(Math.cos((theta * 5) / 2));
			r = 0.21 + 0.29 * Math.pow(lobe, 0.45) * (0.75 + 0.25 * Math.cos(theta));
			r *= 1 - 0.08 * ((t * 60) % 1);
			if (Math.abs(theta) > 2.6) r *= 0.25;
		} else if (id === 'ginkgo') {
			const inFan = Math.abs(theta) < 1.25;
			r = inFan ? 0.5 * (1 - 0.35 * Math.exp(-Math.pow(theta / 0.12, 2))) : 0.05 + 0.02 * Math.cos(theta);
		} else if (id === 'heart') {
			// Lobes at the base, pointed tip.
			r = 0.34 * (1 + 0.35 * Math.cos(theta)) * (1 - 0.6 * Math.exp(-Math.pow((Math.abs(theta) - Math.PI) / 0.35, 2)));
		} else if (id === 'clover') {
			r = 0.32 * (0.55 + 0.45 * Math.abs(Math.cos((theta * 3) / 2)));
		} else {
			r = 0.34 * (1 + 0.15 * Math.cos(theta));
		}
		const cy = id === 'ginkgo' ? 0.42 : 0.5;
		pts.push([Math.sin(theta) * r, cy + Math.cos(theta) * r * (id === 'ginkgo' ? 1.15 : 1)]);
	}
	if (id === 'ginkgo') {
		pts.unshift([0, 0]);
		pts.push([0, 0]);
	}
	return pts;
}

/**
 * Outline polygon for a profile id in the unit leaf frame. With a seed, the
 * edge gets a few percent of hand-drawn irregularity.
 */
export function leafOutline(id, steps = 64, seed = null) {
	const rng = seed == null ? null : createRng(seed);
	if (Object.hasOwn(MIDRIB, id)) return midribOutline(MIDRIB[id], steps, rng);
	if (Object.hasOwn(POLAR, id)) return polarOutline(id, steps * 2);
	return midribOutline(MIDRIB.ovate, steps, rng);
}

/** Whether veins should be drawn pinnate (from a midrib) or palmate (from the base). */
export function veinStyle(id) {
	if (id === 'maple' || id === 'ginkgo' || id === 'clover') return 'palmate';
	if (id === 'needle' || id === 'blade' || id.startsWith('petal')) return 'parallel';
	return 'pinnate';
}

/** Bounding box of a polygon, used by tests and by the card packer. */
export function outlineBounds(pts) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const [x, y] of pts) {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	return { minX, minY, maxX, maxY };
}
