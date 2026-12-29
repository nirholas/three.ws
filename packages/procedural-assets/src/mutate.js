// Variations: siblings of a design with some parameters nudged. A child is a
// pure function of (parent params, schema, seed, strength), so the same
// parent always gives the same set.
//
// Ranges move by a normal step scaled to their span, selects switch option
// now and then, colours drift in hue, saturation and lightness, and booleans
// rarely flip. Every child value goes back through the schema (clamped and
// snapped), so a child never leaves the schema's limits.

import * as THREE from 'three';
import { createRng } from './rng.js';
import { getParam, setParam, cloneParams, acceptValue } from './schema.js';

export const STRENGTHS = Object.freeze([
	{ id: 'subtle', rate: 0.28, span: 0.07, swap: 0.06 },
	{ id: 'balanced', rate: 0.45, span: 0.14, swap: 0.12 },
	{ id: 'wild', rate: 0.7, span: 0.3, swap: 0.3 },
]);

const strengthById = (id) => STRENGTHS.find((s) => s.id === id) || STRENGTHS[1];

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
			if (typeof v !== 'string' || !v) continue;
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
	return { params: out, changed };
}

/**
 * `count` children of `entry` ({ params, seed }), each with its own seed. Pass
 * another `round` for a different set. Returns [{ entry, changed }].
 */
export function variationsOf(entry, schema, { count = 8, strength = 'balanced', round = 0 } = {}) {
	const out = [];
	for (let i = 0; i < count; i++) {
		const key = `${entry.seed ?? 0}:${round}:${i}`;
		const { params, changed } = mutateParams(entry.params, schema, key, strength);
		out.push({ entry: { ...entry, params, seed: createRng(`seed:${key}`).int(0, 999999) }, changed });
	}
	return out;
}
