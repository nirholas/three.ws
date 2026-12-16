// Who is who: turn per-frame person detections into one steady track each.
//
// A pose detector reports whoever it sees, in no particular order, and it drops
// people when they pass behind each other. This module picks the cast size,
// names the performers A, B, C, D from left to right in the first clear frame,
// and follows each one through the clip by position, size, velocity and the
// colour of what they are wearing.
//
// The assignment cost, the velocity prediction, the growing search gate and the
// clothing histogram follow MOV2RIG's tracker (scripts/detect.py,
// https://github.com/dextune/mov2rig, MIT, Copyright (c) 2026 DEXTUNE),
// rewritten for the browser. Different here: the tracker runs outward from the
// clearest frame instead of the first one, and clothing is scored against the
// whole cast (clothingCosts), which is what keeps partners apart when one walks
// fully behind the other.

import { gaussian, median, rollingMedian, spans } from './filters.js';

export const MAX_PERFORMERS = 4;
export const PERFORMER_IDS = Object.freeze(['A', 'B', 'C', 'D']);

const HUE_BINS = 12;
const SAT_BINS = 4;
const LIGHT_BINS = 4;
export const DESCRIPTOR_SIZE = HUE_BINS * SAT_BINS + LIGHT_BINS;

/**
 * Colour signature of a torso patch: a hue and saturation histogram plus a
 * brightness histogram, so black and white outfits separate too.
 * @param {Uint8ClampedArray|number[]} rgba  Pixels as RGBA bytes.
 * @returns {Float64Array|null}
 */
export function colourDescriptor(rgba) {
	const n = Math.floor(rgba.length / 4);
	if (n < 16) return null;
	const out = new Float64Array(DESCRIPTOR_SIZE);
	for (let i = 0; i < n; i++) {
		const r = rgba[i * 4] / 255;
		const g = rgba[i * 4 + 1] / 255;
		const b = rgba[i * 4 + 2] / 255;
		const max = Math.max(r, g, b);
		const d = max - Math.min(r, g, b);
		let h = 0;
		if (d > 1e-6) {
			if (max === r) h = ((g - b) / d + 6) % 6;
			else if (max === g) h = (b - r) / d + 2;
			else h = (r - g) / d + 4;
		}
		const s = max > 1e-6 ? d / max : 0;
		const hi = Math.min(HUE_BINS - 1, Math.floor((h / 6) * HUE_BINS));
		const si = Math.min(SAT_BINS - 1, Math.floor(s * SAT_BINS));
		const li = Math.min(LIGHT_BINS - 1, Math.floor(max * LIGHT_BINS));
		// Hue is noise on a grey pixel, so an unsaturated one lands in one bin.
		out[(si === 0 ? 0 : hi) * SAT_BINS + si] += 1 / n;
		out[HUE_BINS * SAT_BINS + li] += 1 / n;
	}
	return out;
}

/** 0 for identical signatures, 1 for nothing in common (Bhattacharyya). */
export function colourDistance(a, b) {
	if (!a || !b) return 0;
	let bc = 0;
	for (let i = 0; i < DESCRIPTOR_SIZE; i++) bc += Math.sqrt(a[i] * b[i]);
	return Math.sqrt(Math.max(0, 1 - bc / 2));
}

/**
 * What it costs to call a detection each performer, judging by clothes. What
 * counts is whether somebody else in the cast explains the colours better, so
 * two people in the same costume are told apart by movement alone, while a
 * white shirt is never handed to either of two dancers in yellow. Colours that
 * match nobody (a bush, a poster) cost extra too.
 * @returns {number[]} one cost per performer
 */
export function clothingCosts(colours, seen) {
	if (!seen) return colours.map(() => 0);
	const d = colours.map((c) => (c ? colourDistance(c, seen) : null));
	const known = d.filter((v) => v !== null);
	if (!known.length) return colours.map(() => 0);
	const best = Math.min(...known);
	return d.map((v) => (v === null ? 0 : 1.2 * Math.max(0, v - best - 0.05) + 0.8 * Math.max(0, v - 0.45)));
}

function dist(a, b) {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Merge duplicate detections of one person, keeping the most confident. */
export function dedupe(people, minScore = 0.4) {
	const keep = [];
	for (const p of [...people].sort((a, b) => b.score - a.score)) {
		if (!(p.score >= minScore) || !(p.h > 0)) continue;
		if (keep.some((k) => isSamePerson(p, k))) continue;
		keep.push(p);
	}
	return keep;
}

// Two overlapping dancers also have close centres, so centre distance alone
// would erase whoever is behind. Where the detector gave torso corners, a
// duplicate must also agree on them.
function isSamePerson(p, k) {
	const size = Math.max(p.h, k.h);
	const d = dist(p, k);
	if (d > 0.16 * size) return false;
	if (!p.torso || !k.torso) return true;
	let worst = 0;
	for (let i = 0; i < p.torso.length; i++) worst = Math.max(worst, dist(p.torso[i], k.torso[i]));
	return worst < 0.12 * size || d < 0.05 * size;
}

/**
 * How many people carry the clip. A passer-by seen in a few frames does not
 * change the answer, and neither does a performer hidden for part of it.
 */
export function estimateCount(frames) {
	if (!frames.length) return 0;
	const heights = frames.flatMap((f) => f.people.map((p) => p.h));
	const typical = median(heights);
	const votes = frames
		.map((f) => f.people.filter((p) => p.h > 0.45 * typical).length)
		.sort((a, b) => a - b);
	// The size reached in at least a third of the frames: higher than the
	// median because two people crossing are often detected as one.
	const v = votes[Math.floor(votes.length * 0.66)];
	return Math.min(MAX_PERFORMERS, v);
}

// Best assignment of performers to detections, leaving a performer unmatched at
// a cost of `gate`. Four performers and a handful of detections is small enough
// to search exactly.
function assign(cost, gate) {
	const rows = cost.length;
	const cols = cost[0]?.length ?? 0;
	let best = Infinity;
	let pick = new Array(rows).fill(-1);
	const used = new Array(cols).fill(false);
	const cur = new Array(rows).fill(-1);
	const walk = (i, sum) => {
		if (sum >= best) return;
		if (i === rows) {
			best = sum;
			pick = cur.slice();
			return;
		}
		for (let j = 0; j < cols; j++) {
			if (used[j] || cost[i][j] >= gate[i]) continue;
			used[j] = true;
			cur[i] = j;
			walk(i + 1, sum + cost[i][j]);
			used[j] = false;
		}
		cur[i] = -1;
		walk(i + 1, sum + gate[i]);
	};
	walk(0, 0);
	return pick;
}

function seedScore(people, count) {
	const top = [...people].sort((a, b) => b.score - a.score).slice(0, count);
	if (top.length < count) return -Infinity;
	let gap = Infinity;
	for (let i = 0; i < top.length; i++) {
		for (let j = i + 1; j < top.length; j++) {
			gap = Math.min(gap, dist(top[i], top[j]) / Math.max(top[i].h, top[j].h));
		}
	}
	return Math.min(...top.map((p) => p.score)) + 0.6 * Math.min(0.5, gap);
}

/**
 * Follow every performer through the sampled frames.
 *
 * @param {Array<{ frame: number, people: Array<{ x:number, y:number, h:number,
 *   score:number, colour?:Float64Array|null, torso?:Array<{x:number,y:number}> }> }>} sampled
 *   Detections per sampled frame, pixels, ascending frame numbers.
 * @param {{ fps: number, frameCount: number, count?: number }} opts
 * @returns {{ ids: string[], seed: number, boxes: Array<Array<{x:number,y:number,h:number}>>,
 *   report: Record<string, { seen: number, gaps: Array<[number, number]> }>,
 *   colours: Array<Float64Array|null>,
 *   overlaps: Array<{ a:string, b:string, from:number, to:number }> }}
 *   `boxes[p][frame]` is performer p's crop centre and height in every frame.
 */
export function trackPerformers(sampled, { fps, frameCount, count = 0 }) {
	const frames = sampled.map((f) => ({ frame: f.frame, people: dedupe(f.people) }));
	const n = count || estimateCount(frames);
	if (n < 1) {
		throw new TrackError('nobody', 'Nobody was found in this video. Use a clip where the whole body is visible.');
	}
	let seed = -1;
	let bestSeed = -Infinity;
	for (let i = 0; i < frames.length; i++) {
		const s = seedScore(frames[i].people, n);
		if (s > bestSeed) {
			bestSeed = s;
			seed = i;
		}
	}
	if (seed < 0) {
		const most = Math.max(0, ...frames.map((f) => f.people.length));
		throw new TrackError(
			'count',
			`No single frame shows ${n} people clearly. The most found at once was ${most}. Choose a smaller number or a clip where everyone is visible together at least once.`,
		);
	}

	const first = [...frames[seed].people]
		.sort((a, b) => b.score - a.score)
		.slice(0, n)
		.sort((a, b) => a.x - b.x);
	const hits = first.map((p) => new Map([[seed, p]]));
	const profiles = first.map((p) => (p.colour ? Float64Array.from(p.colour) : null));

	for (const dir of [1, -1]) {
		const state = first.map((p, i) => ({
			x: p.x,
			y: p.y,
			h: p.h,
			vx: 0,
			vy: 0,
			last: frames[seed].frame,
			colour: profiles[i] ? Float64Array.from(profiles[i]) : null,
		}));
		for (let i = seed + dir; i >= 0 && i < frames.length; i += dir) {
			const { frame, people } = frames[i];
			const dt = state.map((s) => (frame - s.last) / fps);
			const pred = state.map((s, p) => {
				const step = Math.max(-0.36, Math.min(0.36, dt[p]));
				return { x: s.x + s.vx * step, y: s.y + s.vy * step, h: s.h };
			});
			const gate = dt.map((d) => 0.2 + Math.min(Math.abs(d), 1.6) * 0.42);
			const clothes = people.map((d) => clothingCosts(state.map((s) => s.colour), d.colour));
			const cost = state.map((s, p) =>
				people.map((d, j) => {
					const move = Math.hypot(d.x - pred[p].x, (d.y - pred[p].y) * 1.18) / s.h;
					const size = 0.24 * Math.abs(Math.log(d.h / s.h));
					return move + size + 0.1 * (1 - d.score) + clothes[j][p];
				}),
			);
			const pick = assign(cost, gate);
			pick.forEach((j, p) => {
				if (j < 0) return;
				const d = people[j];
				const s = state[p];
				hits[p].set(i, d);
				if (dt[p]) {
					s.vx = 0.5 * s.vx + (0.5 * (d.x - s.x)) / dt[p];
					s.vy = 0.5 * s.vy + (0.5 * (d.y - s.y)) / dt[p];
				}
				s.x = d.x;
				s.y = d.y;
				s.h += 0.23 * (d.h - s.h);
				s.last = frame;
				// Learn the outfit only while the body is clear of everyone else, or the
				// signature drifts toward whoever is standing in front.
				const clear = pred.every((q, k) => k === p || dist(q, d) > 0.4 * d.h);
				if (d.colour && clear) {
					if (!s.colour) s.colour = Float64Array.from(d.colour);
					else for (let k = 0; k < DESCRIPTOR_SIZE; k++) s.colour[k] += 0.12 * (d.colour[k] - s.colour[k]);
				}
			});
		}
	}

	const step = frames.length > 1 ? median(frames.slice(1).map((f, i) => f.frame - frames[i].frame)) : 1;
	const ids = PERFORMER_IDS.slice(0, n);
	const report = {};
	const boxes = hits.map((map, p) => {
		const keys = [...map.keys()].sort((a, b) => a - b);
		const known = keys.map((k) => ({ frame: frames[k].frame, ...pickBox(map.get(k)) }));
		const missed = spans(frames.length, (i) => !map.has(i))
			.filter(([a, b]) => b > a)
			.map(([a, b]) => [frames[a].frame, frames[b].frame]);
		report[ids[p]] = { seen: keys.length / frames.length, gaps: missed };
		return denseBoxes(known, frameCount, fps / Math.max(1, step), step);
	});
	return { ids, seed: frames[seed].frame, boxes, colours: profiles, report, overlaps: findOverlaps(boxes, ids, fps) };
}

function pickBox(p) {
	return { x: p.x, y: p.y, h: p.h };
}

function denseBoxes(known, frameCount, sampleRate, step) {
	const xs = new Float64Array(frameCount);
	const ys = new Float64Array(frameCount);
	const hs = new Float64Array(frameCount);
	let k = 0;
	for (let f = 0; f < frameCount; f++) {
		while (k + 1 < known.length && known[k + 1].frame <= f) k++;
		const a = known[k];
		const b = known[Math.min(k + 1, known.length - 1)];
		const u = b.frame > a.frame ? Math.max(0, Math.min(1, (f - a.frame) / (b.frame - a.frame))) : 0;
		xs[f] = a.x + (b.x - a.x) * u;
		ys[f] = a.y + (b.y - a.y) * u;
		hs[f] = a.h + (b.h - a.h) * u;
	}
	const s = Math.max(0.45, 0.082 * sampleRate) * step;
	const x = gaussian(xs, s * 0.7);
	const y = gaussian(ys, s * 0.7);
	const h = gaussian(rollingMedian(hs, 2 * Math.round(0.25 * sampleRate * step) + 1), 0.3 * sampleRate * step);
	return Array.from({ length: frameCount }, (_, f) => ({ x: x[f], y: y[f], h: Math.max(32, h[f]) }));
}

/** Stretches where two performers share the same part of the picture. */
export function findOverlaps(boxes, ids, fps) {
	const out = [];
	for (let i = 0; i < boxes.length; i++) {
		for (let j = i + 1; j < boxes.length; j++) {
			const near = spans(
				boxes[i].length,
				(f) => Math.abs(boxes[i][f].x - boxes[j][f].x) < 0.2 * Math.max(boxes[i][f].h, boxes[j][f].h),
			);
			for (const [from, to] of near) {
				if (to - from + 1 >= 0.15 * fps) out.push({ a: ids[i], b: ids[j], from, to });
			}
		}
	}
	return out.sort((a, b) => a.from - b.from);
}

export class TrackError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}
