// Variations: mutated siblings of a design, for exploring by eye instead of
// by slider. A child is a pure function of (parent params, schema, seed,
// strength), so the same variation grid comes back for the same parent.
//
// Ranges move by a normal step scaled to their span, selects switch option
// now and then, colours drift in hue, saturation and lightness, and booleans
// rarely flip. Every child value goes back through the schema (clamped and
// snapped), so a child is always a design the sliders could have made.

import * as THREE from 'three';
import { createRng } from './rng.js';
import { getParam, setParam, cloneParams } from './species.js';
import { acceptValue } from './share.js';

export const STRENGTHS = Object.freeze([
	{ id: 'subtle', label: 'Subtle', rate: 0.28, span: 0.07, swap: 0.06 },
	{ id: 'balanced', label: 'Balanced', rate: 0.45, span: 0.14, swap: 0.12 },
	{ id: 'wild', label: 'Wild', rate: 0.7, span: 0.3, swap: 0.3 },
]);

export const strengthById = (id) => STRENGTHS.find((s) => s.id === id) || STRENGTHS[1];

const tmp = new THREE.Color();
const hsl = { h: 0, s: 0, l: 0 };

function mutateColor(hex, rng, k) {
	tmp.set(hex);
	tmp.getHSL(hsl);
	const h = (((hsl.h + rng.gauss() * 0.04 * k) % 1) + 1) % 1;
	const s = Math.min(1, Math.max(0, hsl.s + rng.gauss() * 0.08 * k));
	const l = Math.min(0.95, Math.max(0.04, hsl.l + rng.gauss() * 0.06 * k));
	return `#${tmp.setHSL(h, s, l).getHexString()}`;
}

/** One mutated copy of `params` within `schema`; returns { params, changed }. */
export function mutateParams(params, schema, seed, strength = 'balanced') {
	const st = typeof strength === 'string' ? strengthById(strength) : strength;
	const k = st.span / 0.14;
	const rng = createRng(`variation:${seed}`);
	let out = cloneParams(params);
	let changed = 0;
	for (const ctrl of schema) {
		// One stream per control: adding a control never reshuffles the others.
		const r = rng.fork(ctrl.key);
		if (!r.chance(st.rate)) continue;
		const v = getParam(params, ctrl.key);
		let next;
		if (ctrl.type === 'range') {
			const span = Number(ctrl.max) - Number(ctrl.min);
			const base = typeof v === 'number' && Number.isFinite(v) ? v : Number(ctrl.min);
			next = base + r.gauss() * span * st.span;
		} else if (ctrl.type === 'select') {
			if (!r.chance(st.swap) || ctrl.options.length < 2) continue;
			const others = ctrl.options.filter((o) => o.id !== v);
			next = r.pick(others).id;
		} else if (ctrl.type === 'color') {
			if (typeof v !== 'string') continue;
			next = mutateColor(v, r, k);
		} else if (ctrl.type === 'bool') {
			if (!r.chance(st.swap * 0.5)) continue;
			next = !v;
		} else continue;
		const accepted = acceptValue(ctrl, next);
		if (accepted === undefined || accepted === v) continue;
		out = setParam(out, ctrl.key, accepted);
		changed++;
	}
	// A child that came out identical still differs by its seed (set by the caller).
	return { params: out, changed };
}

/**
 * `count` children of `entry`. Numeric seeds (plants, buildings) get a fresh
 * seed each; string seeds (materials) keep theirs unless `reseed` is set.
 */
export function variationsOf(entry, schema, { count = 8, strength = 'balanced', round = 0 } = {}) {
	const out = [];
	for (let i = 0; i < count; i++) {
		const key = `${entry.seed ?? entry.params.seed ?? 0}:${round}:${i}`;
		const { params, changed } = mutateParams(entry.params, schema, key, strength);
		const child = { ...entry, params };
		if (typeof entry.seed === 'number') child.seed = createRng(`seed:${key}`).int(0, 999999);
		else if (typeof params.seed === 'string') child.params = { ...params, seed: `v${createRng(`seed:${key}`).int(1, 99999)}` };
		out.push({ entry: child, changed });
	}
	return out;
}
