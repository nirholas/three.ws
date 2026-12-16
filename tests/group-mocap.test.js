/**
 * In-browser group motion capture (src/group-mocap/): who is who, where they
 * stand, and the clip each performer gets.
 *
 * The parity test is the load-bearing one. tests/_fixtures/
 * group-mocap-worker-parity.json holds twelve frames of landmarks and the joint
 * rotations workers/model-video2motion/pose_solver.py gives for them, so a clip
 * captured in the browser and one captured by the worker cannot drift apart.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AnimationClip, Quaternion, Vector3 } from 'three';

import { canonicalLocalOffset, clipToBVH } from '../src/animation-bvh-export.js';
import { CANONICAL_PARENT, CANONICAL_REST, CANONICAL_REST_POSITION } from '../src/animation-canonical-rest.js';
import { bodyHeight, buildCapture, detectionTiles, fillsTrack, swapPerformers } from '../src/group-mocap/capture.js';
import { fillGaps, gaussian, rollingPercentile, spans, unwrap } from '../src/group-mocap/filters.js';
import { airborne, plantedFeet, stagePaths } from '../src/group-mocap/formation.js';
import { CLIP_BONES, findBadEdges, findSideFlips, solveClip } from '../src/group-mocap/solver.js';
import {
	TrackError,
	clothingCosts,
	colourDescriptor,
	colourDistance,
	dedupe,
	estimateCount,
	trackPerformers,
} from '../src/group-mocap/tracks.js';

const FPS = 30;
const fixture = JSON.parse(
	readFileSync(new URL('./_fixtures/group-mocap-worker-parity.json', import.meta.url), 'utf8'),
);

const angle = (a, b) =>
	(2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;
const trackOf = (clip, name) => clip.tracks.find((t) => t.name === name);
const quatAt = (clip, bone, t) => trackOf(clip, `${bone}.quaternion`).values.slice(t * 4, t * 4 + 4);

function solid(r, g, b) {
	const px = [];
	for (let i = 0; i < 64; i++) px.push(r, g, b, 255);
	return colourDescriptor(px);
}
const WHITE = solid(235, 235, 235);
const YELLOW = solid(230, 200, 30);

// A standing body facing the camera, MediaPipe world convention (Y down, Z away
// from the camera), metres from the hips.
function standing() {
	const p = Array.from({ length: 33 }, () => [0, 0, 0]);
	const set = (i, x, y, z = 0) => {
		p[i] = [x, y, z];
	};
	set(0, 0, -0.72, -0.1);
	set(2, 0.03, -0.74, -0.09);
	set(5, -0.03, -0.74, -0.09);
	for (const [s, o] of [[1, 0], [-1, 1]]) {
		set(7 + o, 0.07 * s, -0.7);
		set(11 + o, 0.18 * s, -0.5);
		set(13 + o, 0.24 * s, -0.25);
		set(15 + o, 0.26 * s, -0.02, -0.05);
		set(17 + o, 0.26 * s, 0.06, -0.05);
		set(19 + o, 0.26 * s, 0.08, -0.07);
		set(21 + o, 0.24 * s, 0.05, -0.08);
		set(23 + o, 0.1 * s, 0);
		set(25 + o, 0.1 * s, 0.44, -0.03);
		set(27 + o, 0.1 * s, 0.86);
		set(29 + o, 0.1 * s, 0.91, 0.04);
		set(31 + o, 0.1 * s, 0.91, -0.13);
	}
	return p;
}

function turned(points, degrees) {
	const a = (degrees * Math.PI) / 180;
	return points.map(([x, y, z]) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)]);
}

// Pixel landmarks for a body whose hips are at (x, y) and which is h tall.
const SCALE = 1.65;
const pixels = (world, x, y, h) =>
	world.map((p) => ({ x: x + (p[0] * h) / SCALE, y: y + (p[1] * h) / SCALE, v: 1 }));

// World joint positions of a solved clip at frame t, hips from its root track.
function skeletonAt(clip, t) {
	const root = trackOf(clip, 'Hips.position');
	const pos = { Hips: new Vector3(...root.values.slice(t * 3, t * 3 + 3)) };
	const rot = {};
	const visit = (bone) => {
		const parent = CANONICAL_PARENT[bone];
		const local = new Quaternion(...(trackOf(clip, `${bone}.quaternion`) ? quatAt(clip, bone, t) : CANONICAL_REST[bone]));
		rot[bone] = parent ? rot[parent].clone().multiply(local) : local;
		if (parent) pos[bone] = canonicalLocalOffset(bone, parent).clone().applyQuaternion(rot[parent]).add(pos[parent]);
		for (const [child, p] of Object.entries(CANONICAL_PARENT)) if (p === bone) visit(child);
	};
	visit('Hips');
	return pos;
}

describe('filters', () => {
	it('keeps a constant signal constant right up to both ends', () => {
		expect(Array.from(gaussian([3, 3, 3, 3, 3], 2)).every((v) => Math.abs(v - 3) < 1e-12)).toBe(true);
	});

	it('smooths without delaying: a symmetric bump stays centred', () => {
		const a = new Array(41).fill(0);
		a[20] = 1;
		const s = gaussian(a, 3);
		expect(s.indexOf(Math.max(...s))).toBe(20);
		expect(s[17]).toBeCloseTo(s[23], 12);
	});

	it('bridges gaps and holds the ends', () => {
		expect(Array.from(fillGaps([NaN, 1, NaN, 3, NaN]))).toEqual([1, 1, 2, 3, 3]);
		expect(Array.from(fillGaps([NaN, NaN]))).toEqual([0, 0]);
	});

	it('finds closed spans, rolling percentiles and unwrapped angles', () => {
		expect(spans(6, (i) => [1, 2, 5].includes(i))).toEqual([[1, 2], [5, 5]]);
		expect(Array.from(rollingPercentile([0, 10, 0], 100, 3))).toEqual([10, 10, 10]);
		const a = unwrap([3, -3]);
		expect(a[1] - a[0]).toBeCloseTo(2 * Math.PI - 6, 9);
	});
});

describe('identity tracking', () => {
	// Two people swap sides. Neither is detected for the eight frames where one
	// is right behind the other.
	function crossing({ colours = [WHITE, YELLOW], hide = [26, 34] } = {}) {
		const sampled = [];
		for (let frame = 0; frame <= 60; frame += 2) {
			const u = frame / 60;
			const hidden = frame >= hide[0] && frame <= hide[1];
			const a = { x: 300 + 600 * u, y: 500, h: 400, score: 0.9, colour: colours[0] };
			const b = { x: 900 - 600 * u, y: 500, h: 400, score: 0.9, colour: colours[1] };
			sampled.push({ frame, people: hidden ? [a] : [b, a] });
		}
		return sampled;
	}

	it('names performers left to right and keeps the names through a crossing', () => {
		const r = trackPerformers(crossing(), { fps: FPS, frameCount: 61 });
		expect(r.ids).toEqual(['A', 'B']);
		expect(r.boxes[0][0].x).toBeLessThan(r.boxes[1][0].x);
		expect(r.boxes[0][60].x).toBeGreaterThan(800);
		expect(r.boxes[1][60].x).toBeLessThan(400);
		expect(r.overlaps[0]).toMatchObject({ a: 'A', b: 'B' });
		expect(r.report.B.gaps).toEqual([[26, 34]]);
	});

	it('follows matching costumes on movement alone', () => {
		const r = trackPerformers(crossing({ colours: [WHITE, WHITE], hide: [99, 99] }), { fps: FPS, frameCount: 61 });
		expect(r.boxes[0][60].x).toBeGreaterThan(800);
	});

	it('does not hand a reappearing dancer to someone dressed differently', () => {
		// B (yellow) walks behind A, then comes back out where B went in. Position
		// alone would accept either reading; the clothes do not.
		const sampled = [];
		for (let frame = 0; frame <= 60; frame += 2) {
			const a = { x: 500 + (frame > 40 ? (frame - 40) * 12 : 0), y: 500, h: 400, score: 0.9, colour: WHITE };
			const b = { x: 800 - Math.min(frame, 20) * 13, y: 500, h: 380, score: 0.85, colour: YELLOW };
			sampled.push({ frame, people: frame > 20 && frame < 40 ? [a] : [a, b] });
		}
		const r = trackPerformers(sampled, { fps: FPS, frameCount: 61 });
		expect(r.boxes[0][60].x).toBeGreaterThan(680);
		expect(r.boxes[1][60].x).toBeLessThan(600);
	});

	it('scores clothes against the whole cast', () => {
		const twoYellow = [WHITE, YELLOW, YELLOW];
		const [white, y1, y2] = clothingCosts(twoYellow, WHITE);
		expect(white).toBe(0);
		expect(y1).toBeGreaterThan(0.5);
		expect(y2).toBe(y1);
		expect(clothingCosts(twoYellow, YELLOW).slice(1)).toEqual([0, 0]);
		expect(clothingCosts(twoYellow, null)).toEqual([0, 0, 0]);
		expect(colourDistance(WHITE, WHITE)).toBeCloseTo(0, 6);
	});

	it('merges repeat detections of one person but not a person behind another', () => {
		const torso = (x) => [[x - 20, 400], [x + 20, 400], [x - 15, 520], [x + 15, 520]].map(([a, b]) => ({ x: a, y: b }));
		const one = { x: 500, y: 460, h: 400, score: 0.9, torso: torso(500) };
		const again = { x: 506, y: 463, h: 410, score: 0.8, torso: torso(506) };
		const behind = { x: 555, y: 455, h: 380, score: 0.7, torso: torso(555) };
		expect(dedupe([again, one, behind])).toEqual([one, behind]);
	});

	it('ignores a passer-by when it counts the cast, and caps it at four', () => {
		const person = (x) => ({ x, y: 500, h: 400, score: 0.9 });
		const frames = Array.from({ length: 20 }, (_, i) => ({
			frame: i,
			people: i < 3 ? [person(1), person(500), person(900)] : [person(1), person(500)],
		}));
		expect(estimateCount(frames)).toBe(2);
		expect(estimateCount([{ people: Array.from({ length: 7 }, (_, i) => person(i * 300)) }])).toBe(4);
	});

	it('says what went wrong when nobody, or not enough people, are there', () => {
		const opts = { fps: FPS, frameCount: 2 };
		expect(() => trackPerformers([{ frame: 0, people: [] }], opts)).toThrow(TrackError);
		const one = [{ frame: 0, people: [{ x: 1, y: 1, h: 100, score: 0.9 }] }];
		expect(() => trackPerformers(one, { ...opts, count: 3 })).toThrow(/most found at once was 1/);
	});

	it('searches a wide picture in overlapping tiles that reach both edges', () => {
		const { small } = detectionTiles(1920, 1080);
		expect(Math.min(...small.map((t) => t.x - t.side / 2))).toBeCloseTo(0, 6);
		expect(Math.max(...small.map((t) => t.x + t.side / 2))).toBeCloseTo(1920, 6);
		for (let i = 1; i < small.length; i++) expect(small[i].x - small[i - 1].x).toBeLessThanOrEqual(small[i].side / 2 + 1e-6);
		expect(detectionTiles(1080, 1920).large.length).toBeGreaterThan(1);
	});
});

describe('solver', () => {
	it('gives the same joint rotations as the capture worker', () => {
		const { clip } = solveClip(fixture.world, { fps: fixture.fps, smooth: false });
		for (const bone of CLIP_BONES) {
			// The worker calibrates wrists against finger landmarks this path does
			// not have, which is a constant few degrees at the hand and nowhere else.
			const limit = bone.endsWith('Hand') ? 7 : 0.25;
			const expected = fixture.tracks[`${bone}.quaternion`];
			fixture.world.forEach((_, t) => {
				expect(angle(quatAt(clip, bone, t), expected.slice(t * 4, t * 4 + 4)), `${bone} frame ${t}`).toBeLessThan(limit);
			});
		}
	});

	it('moves only the hips when the whole body turns', () => {
		const still = solveClip([standing()], { fps: FPS, smooth: false }).clip;
		const spun = solveClip([turned(standing(), 120)], { fps: FPS, smooth: false }).clip;
		expect(angle(quatAt(still, 'Hips', 0), quatAt(spun, 'Hips', 0))).toBeCloseTo(120, 0);
		for (const bone of CLIP_BONES.slice(1)) {
			expect(angle(quatAt(still, bone, 0), quatAt(spun, bone, 0)), bone).toBeLessThan(0.5);
		}
	});

	it('spots frames where left and right were reported the wrong way round', () => {
		const mirror = (p) => {
			const out = p.map((v) => [...v]);
			for (let i = 11; i <= 31; i += 2) [out[i], out[i + 1]] = [p[i + 1], p[i]];
			return out;
		};
		const clip = Array.from({ length: 30 }, (_, t) => turned(standing(), t));
		const broken = clip.map((p, t) => (t >= 12 && t < 16 ? mirror(p) : p));
		const flips = findSideFlips(broken, FPS);
		expect(flips.map((f, t) => (f ? t : -1)).filter((t) => t >= 0)).toEqual([12, 13, 14, 15]);
		expect(findSideFlips(clip, FPS).some(Boolean)).toBe(false);
	});

	it('rejects a keeled-over reading at the edge of a gap, not a real fall', () => {
		const fallen = standing().map(([x, y, z]) => [-y, x, z]);
		const edge = Array.from({ length: 40 }, (_, t) => (t >= 15 && t < 24 ? null : t === 14 || t === 24 ? fallen : standing()));
		expect(findBadEdges(edge, FPS).flatMap((b, t) => (b ? [t] : []))).toEqual([14, 24]);
		const fall = Array.from({ length: 40 }, (_, t) => (t < 14 ? standing() : fallen));
		expect(findBadEdges(fall, FPS).some(Boolean)).toBe(false);
	});

	it('stands a still performer on the floor at the canonical height', () => {
		const n = 20;
		const world = Array.from({ length: n }, standing);
		const { clip, slip } = solveClip(world, {
			fps: FPS,
			stage: {
				path: Array.from({ length: n }, () => [0.4, -0.2]),
				flight: new Float64Array(n),
				planted: [new Array(n).fill(true), new Array(n).fill(true)],
			},
		});
		const pos = skeletonAt(clip, 10);
		expect(pos.Hips.x).toBeCloseTo(0.4, 3);
		expect(pos.Hips.z).toBeCloseTo(-0.2, 3);
		const lowest = Math.min(pos.LeftToeBase.y - CANONICAL_REST_POSITION.LeftToeBase[1], pos.LeftFoot.y - CANONICAL_REST_POSITION.LeftFoot[1]);
		expect(Math.abs(lowest)).toBeLessThan(0.02);
		expect(slip).toBeLessThan(1);
	});

	it('holds a planted foot still while the body sways over it', () => {
		const n = 45;
		const world = Array.from({ length: n }, (_, t) => {
			const sway = 0.08 * Math.sin(t / 7);
			// The hips are the origin, so a swaying body is feet that move.
			return standing().map((p, k) => (k >= 25 ? [p[0] - (sway * p[1]) / 0.86, p[1], p[2]] : p));
		});
		const base = {
			path: Array.from({ length: n }, (_, t) => [0.02 * Math.sin(t * 2.1), 0.02 * Math.cos(t * 1.7)]),
			flight: new Float64Array(n),
		};
		const never = [new Array(n).fill(false), new Array(n).fill(false)];
		const always = [new Array(n).fill(true), new Array(n).fill(true)];
		const travel = (clip) => {
			let sum = 0;
			for (let t = 5; t < n - 6; t++) {
				const a = skeletonAt(clip, t).LeftFoot;
				const b = skeletonAt(clip, t + 1).LeftFoot;
				sum += Math.hypot(b.x - a.x, b.z - a.z);
			}
			return sum;
		};
		const loose = travel(solveClip(world, { fps: FPS, stage: { ...base, planted: never } }).clip);
		const locked = travel(solveClip(world, { fps: FPS, stage: { ...base, planted: always } }).clip);
		expect(loose).toBeGreaterThan(0.2);
		expect(locked).toBeLessThan(0.02);
	});
});

describe('shared stage', () => {
	const shot = (n, at) => Array.from({ length: n }, (_, t) => pixels(standing(), ...at(t)));
	const boxes = (n, h) => Array.from({ length: n }, (_, t) => ({ h: typeof h === 'function' ? h(t) : h }));

	it('puts the bigger, lower performer nearer the camera', () => {
		const n = 30;
		const poses = [shot(n, () => [400, 500, 400]), shot(n, () => [1200, 440, 260])];
		const [near, far] = stagePaths(poses, [boxes(n, 400), boxes(n, 260)], FPS);
		expect(near[15][1]).toBeGreaterThan(far[15][1] + 0.5);
		expect(near[15][0]).toBeLessThan(far[15][0]);
	});

	it('keeps two people who cross from sharing one spot', () => {
		const n = 60;
		const poses = [
			shot(n, (t) => [400 + 10 * t, 500, 400]),
			shot(n, (t) => [1000 - 10 * t, 500, 400]),
		];
		const [a, b] = stagePaths(poses, [boxes(n, 400), boxes(n, 400)], FPS);
		const closest = Math.min(...a.map((p, t) => Math.hypot(p[0] - b[t][0], p[1] - b[t][1])));
		expect(closest).toBeGreaterThan(0.5);
	});

	it('sees a jump but not a raised heel', () => {
		const n = 60;
		const hop = shot(n, (t) => [400, 500 - (t > 25 && t < 36 ? 90 * Math.sin(((t - 25) / 11) * Math.PI) : 0), 400]);
		const flight = airborne(hop, boxes(n, 400), FPS);
		expect(Math.max(...flight)).toBeGreaterThan(0.2);
		expect(flight[5]).toBeLessThan(0.01);
		const heel = shot(n, () => [400, 500, 400]).map((p, t) =>
			p.map((v, k) => (t > 25 && t < 36 && (k === 27 || k === 29) ? { ...v, y: v.y - 30 } : v)),
		);
		expect(Math.max(...airborne(heel, boxes(n, 400), FPS))).toBeLessThan(0.01);
	});

	it('calls a resting foot planted and a stepping one free', () => {
		const n = 40;
		const pose = shot(n, () => [400, 500, 400]).map((p, t) =>
			p.map((v, k) => (k === 27 && t >= 15 && t < 25 ? { ...v, x: v.x + (t - 15) * 14, y: v.y - 40 } : v)),
		);
		const [left, right] = plantedFeet(pose, boxes(n, 400), new Float64Array(n), FPS);
		expect(right.every(Boolean)).toBe(true);
		expect(left[5]).toBe(true);
		expect(left[20]).toBe(false);
	});

	it('measures a crouching body close to its standing height', () => {
		const tall = bodyHeight(pixels(standing(), 400, 500, 400));
		const crouched = bodyHeight(
			pixels(standing().map((p, k) => (k === 25 || k === 26 ? [p[0] * 4, 0.28, -0.2] : k > 26 ? [p[0], 0.5, p[2]] : p)), 400, 500, 400),
		);
		expect(Math.abs(Math.log(crouched / tall))).toBeLessThan(0.25);
	});
});

describe('reading checks', () => {
	it('refuses a knot of joints beside another performer, but not a real body or an open crouch', () => {
		const body = pixels(standing(), 400, 500, 400);
		// The shape the detector returned for a dancer half hidden behind another:
		// limbs zigzagging over a hand-sized patch.
		const knot = body.map((p, k) => ({ ...p, x: 400 + (k % 3) * 60, y: 500 + (k % 2) * 60 }));
		expect(bodyHeight(knot)).toBeGreaterThan(0.55 * 400);
		expect(fillsTrack(knot, 400, true)).toBe(false);
		expect(fillsTrack(body, 400, true)).toBe(true);
		const crouch = pixels(standing().map((p, k) => (k > 24 ? [p[0] * 2, p[1] * 0.4, p[2]] : p)), 400, 500, 400);
		expect(fillsTrack(crouch, 400, false)).toBe(true);
	});
});

describe('capture', () => {
	const n = 40;
	// Two performers, the second with its arms up, so a swap is visible.
	const up = standing().map((p, k) => ([13, 14, 15, 16, 17, 18, 19, 20, 21, 22].includes(k) ? [p[0], -1.0 - p[1], p[2]] : p));
	const raw = () => ({
		width: 1280,
		height: 720,
		fps: FPS,
		frameCount: n,
		stride: 1,
		truncated: false,
		ids: ['A', 'B'],
		overlaps: [{ a: 'A', b: 'B', from: 18, to: 22 }],
		boxes: [0, 1].map(() => Array.from({ length: n }, () => ({ x: 0, y: 0, h: 400 }))),
		cast: [[standing(), 300], [up, 900]].map(([body, x]) => ({
			points: Array.from({ length: n }, () => pixels(body, x, 400, 400)),
			world: Array.from({ length: n }, () => body),
		})),
	});

	it('gives every performer a clip that three.js and the BVH writer accept', () => {
		const capture = buildCapture(raw());
		expect(capture.performers.map((p) => p.id)).toEqual(['A', 'B']);
		for (const p of capture.performers) {
			const clip = AnimationClip.parse(p.clip);
			expect(clip.validate()).toBe(true);
			expect(clip.duration).toBeCloseTo((n - 1) / FPS, 6);
			expect(clipToBVH(clip, { fps: FPS })).toContain(`Frames: ${n}`);
		}
		expect(capture.checks).toEqual([{ ids: ['A', 'B'], from: 18, to: 22, reason: 'overlap' }]);
	});

	it('bridges frames where a performer was hidden and reports them', () => {
		const input = raw();
		for (let t = 10; t < 20; t++) {
			input.cast[0].points[t] = null;
			input.cast[0].world[t] = null;
		}
		const capture = buildCapture(input);
		const a = capture.performers[0];
		expect(a.missing).toEqual([[10, 19]]);
		expect(a.seen).toBeCloseTo(0.75, 6);
		expect(a.clip.tracks.every((t) => t.values.every(Number.isFinite))).toBe(true);
		expect(a.points[15][0].v).toBe(0);
	});

	it('fills the frames a slow machine skipped, and not from a bad reading', () => {
		const input = { ...raw(), stride: 3 };
		const fallen = standing().map(([x, y, z]) => [-y, x, z]);
		for (let t = 0; t < n; t++) if (t % 3 && t !== n - 1) input.cast[0].world[t] = input.cast[0].points[t] = null;
		const whole = buildCapture(input).performers[0];
		expect(whole.seen).toBe(1);
		for (let t = 15; t <= 21; t++) input.cast[0].world[t] = input.cast[0].points[t] = null;
		input.cast[0].world[24] = fallen;
		const a = buildCapture(input).performers[0];
		expect(a.missing).toEqual([[13, 26]]);
		expect(angle(quatAt(a.clip, 'Hips', 23), quatAt(whole.clip, 'Hips', 23))).toBeLessThan(1);
	});

	it('lists a crossing once, with the gaps it caused folded in', () => {
		const input = raw();
		for (const t of [16, 17, 18, 19, 20, 21, 22, 23, 24]) {
			input.cast[1].points[t] = null;
			input.cast[1].world[t] = null;
		}
		expect(buildCapture(input).checks).toEqual([{ ids: ['A', 'B'], from: 16, to: 24, reason: 'overlap' }]);
	});

	it('leaves out a performer who was never read, and fails when none were', () => {
		const input = raw();
		input.cast[1] = { points: new Array(n).fill(null), world: new Array(n).fill(null) };
		expect(buildCapture(input).performers.map((p) => p.id)).toEqual(['A']);
		input.cast[0] = input.cast[1];
		expect(() => buildCapture(input)).toThrow(TrackError);
	});

	it('swaps two performers from a frame on, and swapping again undoes it', () => {
		const before = buildCapture(raw());
		const swapped = swapPerformers(before, 'A', 'B', 20);
		const arm = (c, p, t) => quatAt(c.performers[p].clip, 'LeftArm', t);
		expect(angle(arm(swapped, 0, 5), arm(before, 0, 5))).toBeLessThan(1);
		expect(angle(arm(swapped, 0, 35), arm(before, 1, 35))).toBeLessThan(1);
		expect(angle(arm(swapped, 0, 35), arm(before, 0, 35))).toBeGreaterThan(60);
		const back = swapPerformers(swapped, 'A', 'B', 20);
		expect(angle(arm(back, 0, 35), arm(before, 0, 35))).toBeLessThan(1e-3);
		expect(swapPerformers(before, 'A', 'A', 20)).toBe(before);
	});
});
