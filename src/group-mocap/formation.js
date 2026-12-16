// Where everyone stands: one shared stage reconstructed from a steady shot.
//
// Each performer's landmarks are measured from their own hips, so on their own
// they say nothing about who is in front or how far apart two people are. These
// functions recover that from the picture: sideways position from the hips,
// depth from apparent size and from where the feet meet the floor, and short
// jumps from feet and hips rising together.
//
// A browser port of MOV2RIG's stage reconstruction (scripts/stage.py,
// https://github.com/dextune/mov2rig, MIT, Copyright (c) 2026 DEXTUNE).
//
// Stage units are metres for a 1.65 m performer. +X is screen right and +Z
// points at the camera.

import { gaussian, median, rollingMax, rollingMedian, rollingPercentile, spans } from './filters.js';

const BODY_METRES = 1.65;
const L_HIP = 23;
const R_HIP = 24;
const FEET = [27, 28, 31, 32];
// Two bodies closer than this sideways are pushed apart in depth.
const BODY_WIDTH = 0.68;
const BODY_DEPTH = 0.78;

const seconds = (fps, s) => Math.max(0.35, fps * s);
const odd = (v) => 2 * Math.max(1, Math.round(v)) + 1;

function column(frames, fn) {
	return Float64Array.from(frames, fn);
}

/**
 * Height above the floor during a jump, per frame, in metres. Alternating steps
 * and raised heels stay at zero: both feet have to clear the floor while the
 * hips rise.
 * @param {Array<Array<{x:number,y:number,v:number}>>} pose  33 pixel landmarks per frame.
 * @param {Array<{h:number}>} boxes
 * @param {number} fps
 */
export function airborne(pose, boxes, fps) {
	const feet = column(pose, (p) => Math.max(...FEET.map((k) => p[k].y)));
	const hips = column(pose, (p) => 0.5 * (p[L_HIP].y + p[R_HIP].y));
	const width = odd(0.46 * fps);
	const feetFloor = rollingPercentile(feet, 84, width);
	const hipsRest = rollingPercentile(hips, 84, width);
	const raw = column(pose, (p, t) => {
		const scale = BODY_METRES / boxes[t].h;
		const lift = (feetFloor[t] - feet[t]) * scale;
		const rise = (hipsRest[t] - hips[t]) * scale;
		const seen = Math.max(0, Math.min(1, (Math.min(p[27].v, p[28].v) - 0.18) / 0.34));
		const z = Math.max(0, Math.min(lift - 0.014, rise + 0.018));
		return z * Math.max(0, Math.min(1, (rise - 0.012) / 0.045)) * seen;
	});
	const near = rollingMax(raw, Math.max(1, Math.round(0.24 * fps)));
	return gaussian(raw.map((v, t) => (near[t] > 0.055 ? Math.min(0.65, v) : 0)), seconds(fps, 0.03));
}

/**
 * Floor position of every performer in every frame.
 * @param {Array<Array<Array<{x:number,y:number}>>>} poses  poses[performer][frame][landmark], pixels.
 * @param {Array<Array<{h:number}>>} boxes  boxes[performer][frame].
 * @param {number} fps
 * @returns {Array<Array<[number, number]>>} paths[performer][frame] = [x, z] in metres.
 */
export function stagePaths(poses, boxes, fps) {
	const cast = poses.length;
	const frames = poses[0].length;
	const ref = median(boxes.flatMap((b) => b.map((v) => v.h)));
	const xs = poses.map((pose) =>
		gaussian(column(pose, (p) => 0.5 * (p[L_HIP].x + p[R_HIP].x)), seconds(fps, 0.05)),
	);
	const all = xs.flatMap((x) => Array.from(x));
	const mid = 0.5 * (Math.min(...all) + Math.max(...all));
	for (const x of xs) for (let t = 0; t < frames; t++) x[t] = ((x[t] - mid) * 1.7) / ref;

	const floors = poses.map((pose) =>
		rollingPercentile(column(pose, (p) => Math.max(...FEET.map((k) => p[k].y))), 80, odd(0.32 * fps)),
	);
	const floorRef = median(floors.flatMap((f) => Array.from(f)));
	const zs = poses.map((_, i) => {
		const size = rollingMedian(column(boxes[i], (b) => b.h), odd(0.22 * fps));
		const z = size.map((s, t) =>
			Math.max(-2.5, Math.min(2.5, 2.95 * Math.log(s / ref) + (3 * (floors[i][t] - floorRef)) / ref)),
		);
		return gaussian(z, seconds(fps, 0.32));
	});

	// Two people who cross in the picture are at different depths, or they would
	// collide. Decide who is in front once per crossing.
	for (let i = 0; i < cast; i++) {
		for (let j = i + 1; j < cast; j++) {
			const gap = xs[i].map((x, t) => Math.abs(x - xs[j][t]));
			for (const [from, to] of spans(frames, (t) => gap[t] < BODY_WIDTH)) {
				const dz = [];
				for (let t = from; t <= to; t++) dz.push(zs[i][t] - zs[j][t]);
				const sign = median(dz) >= 0 ? 1 : -1;
				const push = new Float64Array(frames);
				for (let t = from; t <= to; t++) {
					const need = BODY_DEPTH * Math.sqrt(Math.max(0, 1 - (gap[t] / BODY_WIDTH) ** 2));
					push[t] = 0.5 * sign * Math.max(0, need - sign * dz[t - from]);
				}
				const eased = gaussian(push, seconds(fps, 0.07));
				for (let t = 0; t < frames; t++) {
					zs[i][t] += eased[t];
					zs[j][t] -= eased[t];
				}
			}
		}
	}
	const depths = zs.flatMap((z) => Array.from(z));
	const centre = 0.5 * (Math.min(...depths) + Math.max(...depths));
	return poses.map((_, i) => Array.from({ length: frames }, (__, t) => [xs[i][t], zs[i][t] - centre]));
}

/**
 * Frames where a foot carries weight: close to the floor, hardly moving, and
 * not part of a jump.
 * @returns {[boolean[], boolean[]]} left, right.
 */
export function plantedFeet(pose, boxes, flight, fps) {
	const floor = gaussian(
		rollingPercentile(column(pose, (p) => Math.max(p[27].y, p[28].y)), 78, odd(0.36 * fps)),
		2 * (fps / 30),
	);
	return [27, 28].map((k) => {
		const x = gaussian(column(pose, (p) => p[k].x), 0.8 * (fps / 30));
		const y = gaussian(column(pose, (p) => p[k].y), 0.8 * (fps / 30));
		const raw = pose.map((p, t) => {
			const a = Math.max(0, t - 1);
			const b = Math.min(pose.length - 1, t + 1);
			const speed = b > a ? (Math.hypot(x[b] - x[a], y[b] - y[a]) * fps) / (b - a) / boxes[t].h : 0;
			const lift = ((floor[t] - y[t]) * BODY_METRES) / boxes[t].h;
			return flight[t] < 0.01 && lift < 0.05 && speed < 0.24 && p[k].v > 0.3;
		});
		const out = new Array(pose.length).fill(false);
		for (const [from, to] of spans(raw.length, (t) => raw[t])) {
			if (to - from + 1 >= Math.max(3, 0.12 * fps)) out.fill(true, from, to + 1);
		}
		return out;
	});
}
