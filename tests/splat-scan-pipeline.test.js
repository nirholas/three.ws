// The /splat-avatar scan rig on real data (src/splat-avatar/scan/*).
//
// Two sources, both real:
//   - tests/fixtures/splat-scan/*.json: what the browser-only stages measured
//     on the MIT sample scans (per-view MediaPipe landmarks with the exact
//     camera of each view, the triangulated landmarks, the final canonical
//     matrix), recorded by scripts/capture-splat-scan-fixture.mjs. These tests
//     always run.
//   - .cache/splat-scans/sample4.ply: the MIT-licensed scan itself, fetched by
//     `node scripts/fetch-splat-scans.mjs` into the gitignored cache. The
//     orientation, floor removal and body fit tests need it and skip, saying
//     why, when it is not there.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { triangulateLandmarks } from '../src/splat-avatar/scan/triangulate.js';
import { checkPose } from '../src/splat-avatar/scan/pose-check.js';
import { estimateOrientation } from '../src/splat-avatar/scan/orient.js';
import { readPlyCenters } from '../src/splat-avatar/scan/ply.js';
import { computeKeepMask, defaultCropBox, keptCanonicalCenters } from '../src/splat-avatar/scan/crop.js';
import { parseTemplate } from '../src/splat-avatar/scan/template.js';
import { fitBody } from '../src/splat-avatar/scan/fit-body.js';
import { CORE_LANDMARKS, POSE_LANDMARKS } from '../src/splat-avatar/scan/landmarks.js';
import { distance } from '../src/splat-avatar/scan/geometry.js';
import { FIT_LIMITS, MIN_POSE_VIEWS, scanIntakeError } from '../src/splat-avatar/rig-from-scan.js';
import { scanPath } from '../scripts/fetch-splat-scans.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/splat-scan/${name}.json`, import.meta.url), 'utf8'));
const sample4 = fixture('sample4');
const sitting = fixture('sample4-sitting');
const bystander = fixture('sample4-bystander');
const emptyRoom = fixture('sample4-empty');

const SCAN = scanPath('sample4');
const haveScan = existsSync(SCAN);
if (!haveScan) console.warn(`[splat-scan-pipeline] ${SCAN} is not cached; run \`node scripts/fetch-splat-scans.mjs\` to run the scan-level tests`);

const viewsOf = (f) => f.detections.map((d) => ({ camera: d.camera, landmarks: d.landmarks }));

describe('triangulation of the recorded MediaPipe views', () => {
	const tri = triangulateLandmarks(viewsOf(sample4));

	it('reproduces the browser run: same views, threshold and reprojection error', () => {
		expect(tri.viewsWithPose).toBe(12);
		expect(tri.threshold).toBe(sample4.quality.triangulation.thresholdPx);
		expect(tri.meanError).toBeCloseTo(sample4.quality.triangulation.meanErrorPx, 2);
		expect(tri.meanError).toBeLessThan(tri.threshold * FIT_LIMITS.triangulationError);
		expect(Object.keys(tri.points)).toHaveLength(POSE_LANDMARKS.length);
	});

	it('recovers the same body: every limb length matches the landmarks the rig fitted to within 1 mm', () => {
		// The browser refined the frame (a rigid motion at scale 1 for this metric
		// scan) after triangulating, so distances between landmarks are what must agree.
		expect(sample4.prepared.scale).toBe(1);
		const pairs = [
			['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'], ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'],
			['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
			['left_shoulder', 'right_shoulder'], ['left_hip', 'right_hip'], ['nose', 'left_heel'],
		];
		for (const [a, b] of pairs) {
			expect(Math.abs(distance(tri.points[a], tri.points[b]) - distance(sample4.landmarks[a], sample4.landmarks[b])), `${a}-${b}`).toBeLessThan(1e-3);
		}
		// A standing adult: nose to heel close to the measured height.
		expect(distance(tri.points.nose, tri.points.left_heel)).toBeGreaterThan(1.4);
		expect(distance(tri.points.nose, tri.points.left_heel)).toBeLessThan(sample4.outcome.height);
	});

	it('rejects a view whose detections are wrong instead of letting it drag the joints', () => {
		// View 3 reports every landmark 90 px (more than five thresholds) to the right.
		const views = viewsOf(sample4).map((v, i) => (i === 3 ? { ...v, landmarks: v.landmarks.map((l) => ({ ...l, x: l.x + 90 / v.camera.width })) } : v));
		const bad = triangulateLandmarks(views);
		expect(bad.meanError).toBeLessThan(bad.threshold * FIT_LIMITS.triangulationError);
		for (const name of CORE_LANDMARKS) {
			expect(bad.detail[name].inliers, name).toBeLessThan(bad.detail[name].views);
			expect(distance(bad.points[name], tri.points[name]), name).toBeLessThan(0.01);
		}
	});

	it('needs the minimum number of views with a person in them', () => {
		const few = viewsOf(sample4).map((v, i) => (i < MIN_POSE_VIEWS - 1 ? v : { ...v, landmarks: null }));
		expect(triangulateLandmarks(few).viewsWithPose).toBe(MIN_POSE_VIEWS - 1);
	});
});

describe('pose check', () => {
	it('passes the standing scan as an A-pose', () => {
		const r = checkPose(sample4.landmarks);
		expect(r.ok).toBe(true);
		expect(r.pose).toBe('A');
		expect(sample4.outcome.pose).toBe('A');
	});

	it('rejects the seated scan with a fix, from its own recorded views', () => {
		const tri = triangulateLandmarks(viewsOf(sitting));
		expect(tri.viewsWithPose).toBeGreaterThanOrEqual(MIN_POSE_VIEWS);
		const r = checkPose(tri.points);
		expect(r.ok).toBe(false);
		expect(r.code).toBe('pose_sitting');
		expect(Math.min(r.metrics.kneeLeft, r.metrics.kneeRight)).toBeLessThan(110);
		expect(sitting.outcome).toMatchObject({ ok: false, code: 'pose_sitting' });
	});

	it('names what is missing when the body is cut off', () => {
		const { left_ankle, right_ankle, ...noFeet } = sample4.landmarks;
		expect(left_ankle && right_ankle).toBeTruthy();
		const r = checkPose(noFeet);
		expect(r).toMatchObject({ ok: false, code: 'partial_body' });
		expect(r.detail).toMatch(/left ankle/);
	});

	it('rejects arms held against the body and arms raised overhead', () => {
		const lm = structuredClone(sample4.landmarks);
		const pin = (side) => {
			const s = lm[`${side}_shoulder`], hip = lm[`${side}_hip`];
			const down = [hip[0] - s[0], hip[1] - s[1], hip[2] - s[2]];
			lm[`${side}_elbow`] = [s[0] + down[0] * 0.5, s[1] + down[1] * 0.5, s[2] + down[2] * 0.5];
			lm[`${side}_wrist`] = [s[0] + down[0] * 0.95, s[1] + down[1] * 0.95, s[2] + down[2] * 0.95];
		};
		pin('left');
		expect(checkPose(lm).code).toBe('pose_arms_down');
		const up = structuredClone(sample4.landmarks);
		const s = up.left_shoulder;
		up.left_elbow = [s[0], s[1] + 0.3, s[2]];
		up.left_wrist = [s[0], s[1] + 0.55, s[2]];
		expect(checkPose(up).code).toBe('pose_arms_raised');
	});
});

describe('scans that hold no rig-able person', () => {
	it('rejects the room with nobody in it as not a person: too few views show one', () => {
		// MediaPipe makes a false detection or two on the record shelf; the
		// minimum view count is what keeps those from becoming a skeleton.
		expect(emptyRoom.outcome).toMatchObject({ ok: false, code: 'not_a_person' });
		const withPerson = emptyRoom.detections.filter((d) => d.landmarks).length;
		expect(withPerson).toBeLessThan(MIN_POSE_VIEWS);
		expect(emptyRoom.detections.length).toBeGreaterThanOrEqual(8);
		expect(triangulateLandmarks(viewsOf(emptyRoom)).viewsWithPose).toBe(withPerson);
	});

	it('rejects a person half hidden behind furniture, naming the joints it could not see', () => {
		// The bystander stands behind a record shelf: his right leg and right elbow are hidden.
		const tri = triangulateLandmarks(viewsOf(bystander));
		expect(tri.viewsWithPose).toBeGreaterThanOrEqual(MIN_POSE_VIEWS);
		for (const hidden of ['right_knee', 'right_ankle', 'right_elbow']) expect(tri.points[hidden], hidden).toBeUndefined();
		const r = checkPose(tri.points);
		expect(r).toMatchObject({ ok: false, code: 'partial_body' });
		expect(r.detail).toMatch(/right knee/);
		expect(r.detail).toMatch(/right ankle/);
		expect(r.detail).toMatch(/right elbow/);
		expect(bystander.outcome).toMatchObject({ ok: false, code: 'partial_body' });
	});
});

describe.skipIf(!haveScan)('the MIT sample scan (sample4.ply)', () => {
	// The browser stages read centres and opacities back from Spark's PackedSplats,
	// which stores a centre as three float16 values and an opacity as one byte
	// (round(v * 255)). The PLY is quantised the same way here, so Node measures
	// exactly the numbers the browser run measured.
	const asPacked = (scan) => ({
		...scan,
		positions: Float32Array.from(scan.positions, Math.f16round),
		opacities: scan.opacities && Float32Array.from(scan.opacities, (v) => Math.max(0, Math.min(255, Math.round(v * 255))) / 255),
	});
	const load = () => {
		const scan = asPacked(readPlyCenters(new Uint8Array(readFileSync(SCAN))));
		const frame = estimateOrientation(scan);
		return { scan, frame };
	};
	let cached;
	const get = () => (cached ||= load());

	it('orients from the floor plane and measures the person', () => {
		const { scan, frame } = get();
		expect(scan.count).toBe(sample4.prepared.count);
		expect(frame.method).toBe('floor');
		expect(frame.height).toBeCloseTo(sample4.prepared.frameHeight, 2);
		// The canonical up axis is the scan's floor normal: same matrix the browser used.
		for (let i = 0; i < 16; i++) expect(frame.matrix[i]).toBeCloseTo(sample4.prepared.matrix[i], 4);
	});

	it('removes the floor, and keeps it when asked to', () => {
		const { scan, frame } = get();
		const H = frame.height;
		const box = defaultCropBox({ height: H, radius: frame.radius });
		const args = { positions: scan.positions, opacities: scan.opacities, matrix: frame.matrix, box, height: H };
		const cleaned = computeKeepMask(args);
		const withFloor = computeKeepMask({ ...args, removeFloor: false });

		expect(cleaned.kept).toBe(sample4.prepared.kept);
		expect(cleaned.removed).toEqual(sample4.prepared.removed);
		expect(cleaned.removed.floor).toBeGreaterThan(10_000);
		expect(withFloor.removed.floor).toBe(0);
		expect(withFloor.kept).toBeGreaterThan(cleaned.kept);
		// What the floor pass removed lies in the band just above y = 0.
		expect(cleaned.bounds.min[1]).toBeGreaterThanOrEqual(H * 0.012 - 1e-6);
		expect(withFloor.bounds.min[1]).toBeLessThan(H * 0.012);
	});

	it('fits the skeleton, proxy and binding inside the acceptance limits, matching the browser run', async () => {
		const { scan, frame } = get();
		const H = frame.height * sample4.prepared.scale;
		const crop = computeKeepMask({
			positions: scan.positions,
			opacities: scan.opacities,
			matrix: sample4.matrix,
			box: defaultCropBox({ height: H, radius: frame.radius }),
			height: H,
			seeds: CORE_LANDMARKS.map((k) => sample4.landmarks[k]).filter(Boolean),
		});
		expect(crop.kept).toBe(sample4.outcome.splatCount);
		const tpl = parseTemplate(new Uint8Array(readFileSync(new URL('../public/avatars/parametric-base.glb', import.meta.url))));
		const centers = keptCanonicalCenters(scan.positions, crop.keep, sample4.matrix);
		const height = Math.max(crop.bounds.max[1], H * 0.5);
		const steps = [];
		const body = fitBody({ tpl, landmarks: sample4.landmarks, centers, height, onStep: (s) => steps.push(s) });

		expect(steps).toEqual(['skeleton', 'proxy', 'binding']);
		expect(body.fit.meanResidual).toBeLessThan(height * FIT_LIMITS.skeletonResidual);
		expect(body.fit.meanResidual).toBeCloseTo(sample4.quality.skeleton.meanResidual, 3);
		expect(body.proxy.coverage).toBeGreaterThanOrEqual(FIT_LIMITS.proxyCoverage);
		expect(body.proxy.coverage).toBeCloseTo(sample4.quality.proxy.coverage, 2);
		expect(body.binding.within).toBeGreaterThanOrEqual(FIT_LIMITS.bindingWithin);
		expect(body.binding.medianDistance).toBeLessThan(0.01);
		// One joint set and four weights per kept splat, weights summing to 255.
		expect(body.joints.length).toBe(crop.kept * 4);
		for (let i = 0; i < 2000; i++) {
			const o = i * 4;
			expect(body.weights[o] + body.weights[o + 1] + body.weights[o + 2] + body.weights[o + 3]).toBe(255);
		}
		expect(body.restMatrices.length).toBe(tpl.names.length * 16);

		// The same landmarks with the upper body missing from the scan: the
		// template surface finds nothing to sit on and coverage falls below the
		// limit, which the rig reports as a bad fit instead of saving it.
		const hipY = (sample4.landmarks.left_hip[1] + sample4.landmarks.right_hip[1]) / 2;
		const legsOnly = [];
		for (let i = 0; i < centers.length; i += 3) if (centers[i + 1] < hipY) legsOnly.push(centers[i], centers[i + 1], centers[i + 2]);
		const partial = fitBody({ tpl, landmarks: sample4.landmarks, centers: new Float32Array(legsOnly), height });
		expect(partial.proxy.coverage).toBeLessThan(FIT_LIMITS.proxyCoverage);
	}, 180_000);
});

// Regression (2026-12-06): a text file renamed .ply passed the extension check
// and went to Spark's decoder, whose worker logged "Worker error: Invalid PLY
// file" to the console before the page showed its own decode error. A PLY
// always opens with the "ply" magic, so the intake refuses it first.
describe('scan intake before decoding', () => {
	it('refuses a .ply whose bytes are not a PLY, without decoding', () => {
		const err = scanIntakeError({ name: 'notes.ply', sniffed: undefined, byteLength: 2240 });
		expect(err?.code).toBe('decode_failed');
		expect(err.message).toMatch(/PLY header/);
	});

	it('passes a .ply that sniffs as PLY', () => {
		expect(scanIntakeError({ name: 'scan.ply', sniffed: 'ply', byteLength: 1 << 20 })).toBeNull();
	});

	it('refuses a file that is no splat format by name or by bytes', () => {
		expect(scanIntakeError({ name: 'notes.txt', sniffed: undefined, byteLength: 100 })?.code).toBe('unsupported_format');
	});

	it('checks a .splat by record size, the only signature it has', () => {
		expect(scanIntakeError({ name: 'scan.splat', sniffed: undefined, byteLength: 64 })).toBeNull();
		expect(scanIntakeError({ name: 'scan.splat', sniffed: undefined, byteLength: 65 })?.code).toBe('decode_failed');
	});
});
