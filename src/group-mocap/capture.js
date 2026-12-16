// Video to one motion clip per person, entirely on the device.
//
// Two passes over the clip. The first looks for people a few times a second, in
// the whole picture and in overlapping square tiles so a wide shot does not
// shrink everyone to a few pixels, and ./tracks.js turns that into one steady
// track per performer. The second reads 33 landmarks per performer in every
// frame from a crop around their own track, which is what keeps two people
// apart while they overlap. ./formation.js then places the cast on one stage
// and ./solver.js writes the clips.
//
// The two-pass plan, the detector tiles and the per-performer crops follow
// MOV2RIG (https://github.com/dextune/mov2rig, MIT, Copyright (c) 2026
// DEXTUNE). Nothing is uploaded: the models load from a public bucket and run
// in WebAssembly or on the GPU.

import { modelUrl, visionFileset, withVisionDeadline } from '../shared/mediapipe-assets.js';
import { fillGaps, median, spans } from './filters.js';
import { airborne, plantedFeet, stagePaths } from './formation.js';
import { openFrames } from './frames.js';
import { LANDMARKS, findBadEdges, findSideFlips, solveClip } from './solver.js';
import { TrackError, clothingCosts, colourDescriptor, trackPerformers } from './tracks.js';

export { MAX_PERFORMERS, PERFORMER_IDS, TrackError } from './tracks.js';
export { MAX_SECONDS } from './frames.js';

const MODEL = 'pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const CROP = 384;
const DETECT_HZ = 8;
// Crop width in body heights, in the order they are tried.
const CROP_SIZES = [1.6, 2, 1.3, 1];
// Reading every frame is the aim. Past this estimate, frames are thinned out.
const SLOW_MS = 150_000;
const TORSO = [11, 12, 23, 24];
const BODY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

function makeCanvas(size) {
	if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size);
	const c = document.createElement('canvas');
	c.width = size;
	c.height = size;
	return c;
}

async function loadLandmarkers() {
	const { vision, tasks } = await visionFileset();
	const modelAssetBuffer = new Uint8Array(
		await withVisionDeadline(
			fetch(modelUrl(MODEL)).then((r) => {
				if (!r.ok) throw new Error(`The pose model could not be downloaded (${r.status}).`);
				return r.arrayBuffer();
			}),
			'The pose model',
			90_000,
		),
	);
	const one = (delegate, confidence) =>
		withVisionDeadline(
			tasks.PoseLandmarker.createFromOptions(vision, {
				baseOptions: { modelAssetBuffer, delegate },
				runningMode: 'IMAGE',
				numPoses: 3,
				minPoseDetectionConfidence: confidence,
				minPosePresenceConfidence: confidence,
			}),
			'The pose model',
			90_000,
		);
	// `eager` believes much weaker evidence. It is only asked about a spot where
	// a performer is expected, and its answer is checked against their track,
	// size and clothes.
	const create = async (delegate) => {
		const steady = await one(delegate, 0.35);
		const eager = await one(delegate, 0.2);
		return { steady, eager, close: () => [steady, eager].forEach((l) => l.close()) };
	};
	if (!hasRealGpu()) return create('CPU');
	try {
		return await create('GPU');
	} catch {
		return create('CPU');
	}
}

// A machine without a usable GPU still offers WebGL, drawn in software, and
// there the GPU path is about a hundred times slower than WebAssembly.
function hasRealGpu() {
	try {
		const gl = makeCanvas(1).getContext('webgl2');
		if (!gl) return false;
		const info = gl.getExtension('WEBGL_debug_renderer_info');
		const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
		gl.getExtension('WEBGL_lose_context')?.loseContext();
		return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
	} catch {
		return false;
	}
}

/**
 * Square regions to search for people. `large` tiles cover the picture's short
 * side; `small` ones sit along the floor line, where a distant performer still
 * fills enough of the tile to be found.
 */
export function detectionTiles(width, height) {
	const long = Math.max(width, height);
	const short = Math.min(width, height);
	const wide = width >= height;
	const row = (side, b) => {
		const across = Math.max(1, Math.ceil((long - side) / (side * 0.5)) + 1);
		return Array.from({ length: across }, (_, i) => {
			const a = across === 1 ? long / 2 : side / 2 + ((long - side) * i) / (across - 1);
			return wide ? { x: a, y: b, side } : { x: b, y: a, side };
		});
	};
	const large = row(short * 1.04, short / 2);
	const small = row(short * 0.66, wide ? short * 0.67 : short / 2);
	return { large, small };
}

function readPose(landmarker, crop, frame, box) {
	const { ctx, canvas } = crop;
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, CROP, CROP);
	const s = CROP / box.side;
	ctx.setTransform(s, 0, 0, s, CROP / 2 - box.x * s, CROP / 2 - box.y * s);
	ctx.drawImage(frame, 0, 0);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	const found = landmarker.detect(canvas);
	return found.landmarks.map((marks, i) => ({
		points: marks.map((p) => ({
			x: box.x + (p.x - 0.5) * box.side,
			y: box.y + (p.y - 0.5) * box.side,
			v: p.visibility ?? 1,
		})),
		world: found.worldLandmarks[i].map((p) => [p.x, p.y, p.z]),
	}));
}

/** Body height in pixels, steady when someone crouches or raises their arms. */
export function bodyHeight(points) {
	const shoulder = [0.5 * (points[11].x + points[12].x), 0.5 * (points[11].y + points[12].y)];
	const hip = [0.5 * (points[23].x + points[24].x), 0.5 * (points[23].y + points[24].y)];
	const torso = Math.hypot(shoulder[0] - hip[0], shoulder[1] - hip[1]);
	const leg = (a, b, c) =>
		Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y) +
		Math.hypot(points[b].x - points[c].x, points[b].y - points[c].y);
	const legs = Math.max(leg(23, 25, 27), leg(24, 26, 28));
	return Math.max(3.1 * torso, 1.55 * (torso + legs) * 0.85);
}

/** Corner-to-corner size of the body in pixels, head, hands and feet left out. */
export function bodyExtent(points) {
	const xs = BODY.map((k) => points[k].x);
	const ys = BODY.map((k) => points[k].y);
	return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/**
 * Whether a reading is big enough to be this performer. A half-hidden body can
 * come back as a knot of joints folded over one hand: its limb lengths add up,
 * but it covers a fraction of the space. Someone curled up in the open is
 * allowed to be small; next to another performer the false reading is far more
 * likely than the curl.
 */
export function fillsTrack(points, height, crowded) {
	return bodyExtent(points) >= (crowded ? 0.55 : 0.35) * height;
}

function sampleColour(crop, frame, points, h) {
	const x = mean(TORSO.map((k) => points[k].x));
	const y = mean(TORSO.map((k) => points[k].y));
	const { ctx } = crop;
	const w = 24;
	ctx.drawImage(frame, x - 0.05 * h, y - 0.08 * h, 0.1 * h, 0.16 * h, 0, 0, w, w);
	return colourDescriptor(ctx.getImageData(0, 0, w, w).data);
}

function describe(crop, frame, pose, tile, width, height) {
	const { points } = pose;
	const h = bodyHeight(points);
	const x = mean(TORSO.map((k) => points[k].x));
	const y = mean(TORSO.map((k) => points[k].y));
	if (!(h > 0.1 * height) || x < 0 || y < 0 || x >= width || y >= height) return null;
	const inside = BODY.filter((k) => points[k].x >= 0 && points[k].x < width && points[k].y >= 0 && points[k].y < height);
	// A body cut off by the edge of a tile is better seen in the next one.
	const r = tile.side / 2;
	const cut = inside.some((k) => Math.abs(points[k].x - tile.x) > r || Math.abs(points[k].y - tile.y) > r);
	return {
		x,
		y,
		h,
		score: ((mean(BODY.map((k) => points[k].v)) * inside.length) / BODY.length) * (cut ? 0.75 : 1),
		torso: TORSO.map((k) => ({ x: points[k].x, y: points[k].y })),
		colour: sampleColour(crop, frame, points, h),
	};
}

function aborted(signal) {
	if (signal?.aborted) throw new DOMException('Capture cancelled.', 'AbortError');
}

// Let the page paint and react: detection is synchronous work.
// A message, not a timer: browsers slow timers down to one a second in a
// background tab, and people will switch tabs while this runs.
const channel = typeof MessageChannel === 'undefined' ? null : new MessageChannel();
const breathe = () =>
	new Promise((resolve) => {
		if (!channel) {
			setTimeout(resolve, 0);
			return;
		}
		channel.port1.onmessage = resolve;
		channel.port2.postMessage(0);
	});

function everyNth(count, step) {
	const out = [];
	for (let i = 0; i < count; i += step) out.push(i);
	if (out[out.length - 1] !== count - 1) out.push(count - 1);
	return out;
}

// Search everywhere for the first few frames, then where this cast is: large
// tiles for people who fill the picture, small ones for a wide shot. One tile
// of the other size still runs each time, so a change of distance is noticed.
function chooseTiles(tiles, sampled, short) {
	const heights = sampled.slice(-6).flatMap((f) => f.people.filter((p) => p.score > 0.6).map((p) => p.h));
	if (sampled.length < 3 || heights.length < 3) return [...tiles.large, ...tiles.small];
	const typical = median(heights);
	const [main, other] = typical > 0.62 * short ? [tiles.large, tiles.small] : [tiles.small, tiles.large];
	return [...main, other[sampled.length % other.length]];
}

// Drop readings that cannot be right, then fill the frames a slow machine
// skipped, but only between two frames where the performer was really seen. In
// this order, so a bad reading never spreads into the frames around it.
function cleanLane(lane, n, stride, fps) {
	const read = everyNth(n, stride);
	const bad = findBadEdges(read.map((t) => lane.world[t] ?? null), fps / stride);
	const points = new Array(n).fill(null);
	const world = new Array(n).fill(null);
	read.forEach((t, i) => {
		if (bad[i] || !lane.points[t]) return;
		points[t] = lane.points[t];
		world[t] = lane.world[t];
	});
	for (let i = 0; i + 1 < read.length; i++) {
		const [a, b] = [read[i], read[i + 1]];
		if (!points[a] || !points[b]) continue;
		for (let t = a + 1; t < b; t++) {
			const u = (t - a) / (b - a);
			points[t] = points[a].map((p, k) => {
				const q = points[b][k];
				return { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u, v: Math.min(p.v, q.v) };
			});
			world[t] = world[a].map((p, k) => p.map((v, c) => v + (world[b][k][c] - v) * u));
		}
	}
	return { points, world };
}

/**
 * Read every performer's motion from a local video file.
 *
 * @param {Blob} file
 * @param {{ count?: number, fps?: number, onProgress?: (p: { stage: string, done: number }) => void,
 *   signal?: AbortSignal }} [opts]  `count` 0 works out the cast size itself.
 * @returns {Promise<Capture>} See buildCapture for the shape.
 */
export async function captureGroup(file, { count = 0, fps: maxFps = 30, onProgress, signal } = {}) {
	const note = (stage, done) => onProgress?.({ stage, done });
	note('load', 0);
	const [frames, models] = await Promise.all([openFrames(file, { fps: maxFps }), loadLandmarkers()]);
	const crop = { canvas: makeCanvas(CROP) };
	crop.ctx = crop.canvas.getContext('2d', { willReadFrequently: true });
	try {
		const { width, height, fps, frameCount } = frames;
		const step = Math.max(1, Math.round(fps / DETECT_HZ));
		const picks = everyNth(frameCount, step);

		const tiles = detectionTiles(width, height);
		const sampled = [];
		const started = performance.now();
		let looks = 0;
		for await (const { index, canvas } of frames.read(picks)) {
			aborted(signal);
			const people = [];
			for (const tile of chooseTiles(tiles, sampled, Math.min(width, height))) {
				for (const pose of readPose(models.steady, crop, canvas, tile)) {
					const person = describe(crop, canvas, pose, tile, width, height);
					if (person) people.push(person);
				}
				looks++;
			}
			sampled.push({ frame: index, people });
			note('find', sampled.length / picks.length);
			await breathe();
		}

		const tracked = trackPerformers(sampled, { fps, frameCount, count });
		const cast = tracked.ids.map(() => ({
			points: new Array(frameCount).fill(null),
			world: new Array(frameCount).fill(null),
		}));
		// On a machine that would need many minutes, read fewer frames and bridge
		// the ones between: 15 a second still holds the shape of a fast move.
		const estimate = (frameCount * cast.length * (performance.now() - started)) / Math.max(1, looks);
		const stride = fps >= 20 && estimate > SLOW_MS ? Math.min(Math.floor(fps / 10), Math.ceil(estimate / SLOW_MS)) : 1;
		for await (const { index, canvas } of frames.read(everyNth(frameCount, stride))) {
			aborted(signal);
			const at = tracked.boxes.map((b) => b[index]);
			for (let p = 0; p < cast.length; p++) {
				const pose = followPerformer(models, crop, canvas, p, at, tracked.colours);
				cast[p].points[index] = pose?.points ?? null;
				cast[p].world[index] = pose?.world ?? null;
				await breathe();
			}
			note('read', (index + 1) / frameCount);
		}
		note('solve', 1);
		await breathe();
		return buildCapture({
			width,
			height,
			fps,
			frameCount,
			stride,
			truncated: frames.truncated,
			ids: tracked.ids,
			boxes: tracked.boxes,
			overlaps: tracked.overlaps,
			cast,
		});
	} finally {
		frames.close();
		models.close();
	}
}

// The landmarks belonging to one performer: look where their track says they
// are, and refuse a body that fits someone else's track or clothes better.
function followPerformer(models, crop, frame, p, boxes, colours) {
	const box = boxes[p];
	const others = boxes.filter((_, k) => k !== p);
	const crowded = others.some((o) => Math.abs(o.x - box.x) < 0.75 * Math.max(o.h, box.h));
	const choose = (model, side) => {
		let best = null;
		const at = { x: box.x, y: box.y + 0.06 * box.h, side };
		for (const pose of readPose(model, crop, frame, at)) {
			const x = mean(TORSO.map((k) => pose.points[k].x));
			const y = mean(TORSO.map((k) => pose.points[k].y));
			if (!fillsTrack(pose.points, box.h, crowded)) continue;
			const own = Math.hypot(x - box.x, y - box.y) / box.h;
			const size = Math.abs(Math.log(bodyHeight(pose.points) / box.h));
			const rival = Math.min(Infinity, ...others.map((o) => Math.hypot(x - o.x, y - o.y) / o.h));
			const clothes = crowded ? clothingCosts(colours, sampleColour(crop, frame, pose.points, box.h))[p] : 0;
			if (own > 0.3 || size > 0.6 || clothes > 0.3 || (rival + 0.03 < own && clothes > 0.05)) continue;
			const seen = mean(BODY.map((k) => pose.points[k].v));
			const score = own + 0.3 * size + clothes + 0.15 * (1 - seen);
			if (!best || score < best.score) best = { ...pose, score, seen };
		}
		return best;
	};
	// The detector can miss a plainly visible dancer at one crop size and find
	// them at the next, so a miss tries the other sizes before giving up.
	let best = null;
	for (const [i, side] of CROP_SIZES.entries()) {
		const pose = choose(i ? models.eager : models.steady, side * box.h);
		if (pose && (!best || pose.seen > best.seen + 0.08)) best = pose;
		if (best && (i || best.seen > 0.5)) break;
	}
	return best;
}

/**
 * Turn raw landmarks into clips. Separate from the video pass so a correction
 * (two swapped identities, a removed performer) re-solves in a moment instead
 * of reading the video again.
 *
 * @typedef {{ width:number, height:number, fps:number, frameCount:number, truncated:boolean,
 *   ids:string[], boxes:object[][], overlaps:object[], cast:object[],
 *   performers: Array<{ id:string, clip:object, seen:number, slip:number,
 *     points: Array<Array<{x:number,y:number,v:number}>>, missing: Array<[number,number]> }>,
 *   checks: Array<{ ids:string[], from:number, to:number, reason:string }> }} Capture
 */
export function buildCapture(raw) {
	const { fps, frameCount, ids, boxes, overlaps } = raw;
	const cast = raw.cast.map((lane) => cleanLane(lane, frameCount, raw.stride, fps));
	const solvable = cast.map((c) => c.points.some(Boolean));
	if (!solvable.some(Boolean)) {
		throw new TrackError('nobody', 'Nobody could be followed through this video. Use a clip where the whole body is visible.');
	}
	const live = ids.map((id, p) => ({ id, p })).filter(({ p }) => solvable[p]);
	const points = live.map(({ p }) => fillPoints(cast[p].points, frameCount));
	const size = live.map(({ p }) => boxes[p]);
	const paths = stagePaths(points, size, fps);
	const checks = overlaps.map((o) => ({ ids: [o.a, o.b], from: o.from, to: o.to, reason: 'overlap' }));
	const performers = live.map(({ id, p }, i) => {
		const missing = spans(frameCount, (t) => !cast[p].points[t]).filter(([a, b]) => b - a + 1 >= 0.2 * fps);
		for (const [from, to] of missing) checks.push({ ids: [id], from, to, reason: 'hidden' });
		const world = cast[p].world.map((w) => w ?? Array.from({ length: LANDMARKS }, () => [NaN, NaN, NaN]));
		const filled = fillWorld(world);
		const flight = airborne(points[i], size[i], fps);
		const planted = plantedFeet(points[i], size[i], flight, fps);
		const { clip, slip } = solveClip(filled, {
			fps,
			name: `Performer ${id}`,
			flips: findSideFlips(filled, fps),
			stage: { path: paths[i], flight, planted },
		});
		return {
			id,
			clip,
			slip,
			seen: cast[p].points.filter(Boolean).length / frameCount,
			points: points[i],
			missing,
		};
	});
	return { ...raw, performers, checks: mergeChecks(checks, fps) };
}

// One moment, one entry. Someone who vanishes while crossing another performer
// is part of that crossing, and a flicker of short gaps is a single gap.
function mergeChecks(checks, fps) {
	const near = 0.5 * fps;
	const touches = (a, b) => a.from <= b.to + near && b.from <= a.to + near;
	const out = [];
	for (const reason of ['overlap', 'hidden']) {
		for (const c of checks.filter((k) => k.reason === reason).sort((a, b) => a.from - b.from)) {
			const host = out.find((k) => touches(k, c) && c.ids.every((id) => k.ids.includes(id)));
			if (!host) out.push({ ...c });
			else {
				host.from = Math.min(host.from, c.from);
				host.to = Math.max(host.to, c.to);
			}
		}
	}
	return out.sort((a, b) => a.from - b.from);
}

function fillPoints(frames, n) {
	const out = Array.from({ length: n }, () => new Array(LANDMARKS));
	for (let k = 0; k < LANDMARKS; k++) {
		const [x, y, v] = ['x', 'y', 'v'].map((c) => fillGaps(frames.map((f) => (f ? f[k][c] : NaN))));
		for (let t = 0; t < n; t++) out[t][k] = { x: x[t], y: y[t], v: frames[t] ? v[t] : 0 };
	}
	return out;
}

function fillWorld(world) {
	const out = world.map((f) => f.map((p) => [...p]));
	for (let k = 0; k < LANDMARKS; k++) {
		for (let c = 0; c < 3; c++) {
			const lane = fillGaps(world.map((f) => f[k][c]));
			for (let t = 0; t < world.length; t++) out[t][k][c] = lane[t];
		}
	}
	return out;
}

/**
 * Exchange two performers from `frame` onward, for when a crossing sent each
 * track off after the other person.
 * @returns {Capture}
 */
export function swapPerformers(capture, a, b, frame) {
	const i = capture.ids.indexOf(a);
	const j = capture.ids.indexOf(b);
	if (i < 0 || j < 0 || i === j) return capture;
	const cut = Math.max(0, Math.min(capture.frameCount, Math.round(frame)));
	const cross = (lanes) => {
		const out = lanes.slice();
		out[i] = [...lanes[i].slice(0, cut), ...lanes[j].slice(cut)];
		out[j] = [...lanes[j].slice(0, cut), ...lanes[i].slice(cut)];
		return out;
	};
	const points = cross(capture.cast.map((c) => c.points));
	const world = cross(capture.cast.map((c) => c.world));
	return buildCapture({
		...capture,
		boxes: cross(capture.boxes),
		cast: capture.cast.map((c, p) => ({ ...c, points: points[p], world: world[p] })),
	});
}
