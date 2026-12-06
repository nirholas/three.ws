// Turn an uploaded full-body Gaussian-splat scan into a rigged splat avatar in
// the browser. Three calls, matching the creator page's three screens:
//
// prepareScan(file) decodes the scan with Spark, finds the floor and the
// subject, and proposes a crop. setOrientation() and cropScan() apply the
// user's manual turn, flip and crop box. rigScan() renders the subject from a
// ring of virtual cameras, runs MediaPipe Pose on every view, triangulates the
// landmarks with RANSAC, checks the pose, fits the template skeleton and proxy
// mesh (in a Web Worker), binds every splat to the proxy, and writes one
// splat-avatar GLB (format.js, version 1).
//
// Every rejection is a ScanError with a code the page turns into a title, the
// measured facts and a fix (scan/scan-errors.js).

import { SPLAT_EXTENSIONS, detectSplatFormat, loadSpark } from '../splat-stage.js';
import { SPLAT_MIME_SPZ, writeSplatAvatarGlb } from './format.js';
import { decodeScan, encodeSpz, filterPackedSplats } from './scan/spark-scan.js';
import { estimateOrientation, flipFrame, refineOrientationFromLandmarks, turnFrame, applyInverse } from './scan/orient.js';
import { computeKeepMask, defaultCropBox, keptCanonicalCenters } from './scan/crop.js';
import { makeCamera, ringCameras } from './scan/cameras.js';
import { renderViews, viewToDataUrl } from './scan/render-views.js';
import { createPoseDetector } from './scan/pose-detect.js';
import { triangulateLandmarks } from './scan/triangulate.js';
import { CORE_LANDMARKS } from './scan/landmarks.js';
import { checkPose } from './scan/pose-check.js';
import { TEMPLATE_URL, loadTemplate } from './scan/template.js';
import { fitBody } from './scan/fit-body.js';
import { applyMat4 } from './scan/geometry.js';
import { MAX_SCAN_BYTES, MAX_SUBJECT_SPLATS, MIN_SUBJECT_SPLATS, ScanError } from './scan/scan-errors.js';

/** Heights outside this range (canonical units) mean the scan is not metric; it is scaled to NORMAL_HEIGHT. */
const METRIC_RANGE = [1.0, 2.4];
const NORMAL_HEIGHT = 1.7;
/** Fewest rendered views that must show a person before the scan counts as one. */
export const MIN_POSE_VIEWS = 3;

/** Acceptance thresholds for the fit; a scan failing any of them is rejected as bad_fit. */
export const FIT_LIMITS = Object.freeze({
	triangulationError: 1.2, // mean reprojection error, as a multiple of the RANSAC threshold
	skeletonResidual: 0.035, // mean joint-to-landmark distance, fraction of height
	bindingWithin: 0.8, // fraction of splats within 4% of height of the proxy surface
	proxyCoverage: 0.7, // fraction of fitted proxy vertices with a scan splat within 3% of height (0.99 on a clean scan)
});

export const PREPARE_STEPS = Object.freeze(['read', 'decode', 'orient', 'crop']);
export const RIG_STEPS = Object.freeze(['render', 'detect', 'triangulate', 'pose', 'skeleton', 'proxy', 'binding', 'package']);

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Payload to canonical, including the normalising scale for non-metric scans (column-major). */
export function canonicalMatrix(state) {
	const m = state.frame.matrix.slice();
	const s = state.scale;
	for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14]) m[i] *= s;
	return m;
}

function webglAvailable() {
	try {
		const c = document.createElement('canvas');
		return !!c.getContext('webgl2');
	} catch {
		return false;
	}
}

function extensionOf(name) {
	const m = /\.[a-z0-9]+$/i.exec(name || '');
	return m ? m[0].toLowerCase() : '';
}

/**
 * Refuse a file the decoder cannot read before handing it to Spark, whose
 * worker logs its own console warning on a bad file.
 * @param {{ name: string, sniffed: string|undefined, byteLength: number }} file
 *   `sniffed` is Spark's getSplatFileType on the first bytes.
 * @returns {ScanError|null}
 */
export function scanIntakeError({ name, sniffed, byteLength }) {
	if (sniffed) return null;
	const ext = extensionOf(name);
	if (!SPLAT_EXTENSIONS.includes(ext)) {
		return new ScanError('unsupported_format', `"${name}" is not a .ply, .spz, .splat or .sog file.`);
	}
	if (ext === '.ply') {
		return new ScanError('decode_failed', `"${name}" is named .ply but does not start with a PLY header.`);
	}
	if (ext === '.splat' && byteLength % 32 !== 0) {
		return new ScanError('decode_failed', `A .splat file is a whole number of 32-byte records; this one is ${byteLength} bytes.`);
	}
	return null;
}

/**
 * Decode and orient a scan file, and propose a crop.
 * @param {File|Blob|{ name: string, bytes: Uint8Array }} input
 * @param {{ onStep?: (step: string, info?: object) => void }} [opts]
 */
export async function prepareScan(input, { onStep = () => {} } = {}) {
	const name = input.name || 'scan';
	const size = input.size ?? input.bytes?.byteLength ?? 0;
	if (size > MAX_SCAN_BYTES) {
		throw new ScanError('file_too_large', `The file is ${(size / 1048576).toFixed(0)} MB; the limit is ${MAX_SCAN_BYTES / 1048576} MB.`);
	}
	if (!webglAvailable()) throw new ScanError('webgl_unavailable', 'WebGL 2 is not available in this browser.');

	onStep('read');
	const bytes = input.bytes ? input.bytes : new Uint8Array(await input.arrayBuffer());
	const SPARK = await loadSpark();
	const THREE = await import('three');
	const intakeError = scanIntakeError({ name, sniffed: SPARK.getSplatFileType(bytes.subarray(0, 1024)), byteLength: bytes.byteLength });
	if (intakeError) throw intakeError;

	onStep('decode');
	let scan;
	try {
		scan = await decodeScan(SPARK, bytes, detectSplatFormat(name, bytes, SPARK));
	} catch (err) {
		throw new ScanError('decode_failed', err?.message || String(err));
	}
	if (scan.count < MIN_SUBJECT_SPLATS) {
		throw new ScanError('too_few_splats', `The whole file holds ${scan.count.toLocaleString()} splats; a person needs at least ${MIN_SUBJECT_SPLATS.toLocaleString()}.`);
	}

	onStep('orient');
	let frame;
	try {
		frame = estimateOrientation(scan);
	} catch (err) {
		if (err.code === 'too_few_splats') throw new ScanError('too_few_splats', 'Fewer than 500 splats are opaque enough to measure.');
		throw err;
	}
	const scale = frame.height < METRIC_RANGE[0] || frame.height > METRIC_RANGE[1] ? NORMAL_HEIGHT / frame.height : 1;

	const state = {
		name, bytes: bytes.byteLength, SPARK, THREE, scan, frame, scale,
		autoFrame: frame, turnDeg: 0, flipped: false,
		box: null, removeFloor: true, crop: null,
	};
	onStep('crop');
	state.box = defaultCropBox({ height: frame.height * scale, radius: frame.radius * scale });
	cropScan(state, state.box);
	return state;
}

/** Apply a manual turn (degrees about the up axis) and flip on top of the automatic orientation. */
export function setOrientation(state, { turnDeg = state.turnDeg, flipped = state.flipped } = {}) {
	let frame = state.autoFrame;
	if (flipped) frame = flipFrame(frame);
	if (turnDeg) frame = turnFrame(frame, turnDeg);
	state.frame = frame;
	state.turnDeg = turnDeg;
	state.flipped = flipped;
	state.box = defaultCropBox({ height: frame.height * state.scale, radius: frame.radius * state.scale });
	cropScan(state, state.box);
	return state;
}

/**
 * Crop to a canonical box, with optional floor removal.
 * @param {object} state from prepareScan
 * @param {{min:number[], max:number[]}} box canonical units
 * @param {{ removeFloor?: boolean, seeds?: number[][] }} [opts]
 */
export function cropScan(state, box, { removeFloor = state.removeFloor, seeds = null } = {}) {
	state.box = { min: box.min.slice(), max: box.max.slice() };
	state.removeFloor = removeFloor;
	state.crop = computeKeepMask({
		positions: state.scan.positions,
		opacities: state.scan.opacities,
		matrix: canonicalMatrix(state),
		box: state.box,
		height: state.frame.height * state.scale,
		removeFloor,
		seeds,
	});
	return state.crop;
}

function subjectOf(bounds) {
	const radius = Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0]), Math.abs(bounds.min[2]), Math.abs(bounds.max[2]));
	return { height: Math.max(bounds.max[1], 0.1), radius };
}

async function detectAll(detector, views, onView) {
	const out = [];
	for (let k = 0; k < views.length; k++) {
		const r = detector.detect(views[k].canvas);
		out.push({ camera: views[k].camera, landmarks: r.landmarks, people: r.people, canvas: views[k].canvas });
		onView?.(k + 1, views.length);
	}
	return out;
}

/** (x, y, z) -> (-x, h - y, z): the canonical frame of the same scan held upside down. */
function flipCanonical(m, h) {
	const out = m.slice();
	for (const c of [0, 4, 8, 12]) {
		out[c] = -m[c];
		out[c + 1] = (c === 12 ? h : 0) - m[c + 1];
	}
	return out;
}

/**
 * Run the fit in a module worker; fall back to the main thread when workers are unavailable.
 * @returns {Promise<ReturnType<typeof fitBody>>}
 */
function runFit({ landmarks, centers, height, onStep }) {
	const templateUrl = new URL(TEMPLATE_URL, location.href).href;
	const inline = async () => fitBody({ tpl: await loadTemplate(templateUrl), landmarks, centers, height, onStep });
	if (typeof Worker === 'undefined') return inline();
	return new Promise((resolve, reject) => {
		let worker;
		try {
			worker = new Worker(new URL('./scan/fit.worker.js', import.meta.url), { type: 'module' });
		} catch {
			inline().then(resolve, reject);
			return;
		}
		let started = false;
		worker.onmessage = (e) => {
			started = true;
			const d = e.data;
			if (d.step) { onStep(d.step); return; }
			worker.terminate();
			if (d.error) reject(Object.assign(new Error(d.error.message), { code: d.error.code }));
			else resolve(d.result);
		};
		worker.onerror = (e) => {
			worker.terminate();
			if (!started) inline().then(resolve, reject);
			else reject(new Error(e.message || 'the fitting worker stopped'));
		};
		// Copy the centres: the caller keeps its array for the crop preview.
		const copy = centers.slice();
		worker.postMessage({ id: 1, landmarks, centers: copy, height, templateUrl }, [copy.buffer]);
	});
}

/**
 * Rig the cropped scan.
 * @param {object} state from prepareScan (after any setOrientation / cropScan)
 * @param {{ onStep?: (step: string, info?: object) => void, detector?: object }} [opts]
 * @returns {Promise<{ glb: ArrayBuffer, thumbnail: string, moderationViews: string[], quality: object, splatCount: number, pose: string, height: number, landmarks: Record<string, number[]>, matrix: number[], detections: object[] }>}
 *   matrix is the final payload-to-canonical matrix; detections are the per-view 2D pose landmarks with
 *   their cameras, in the frame the views were rendered in (before the landmark refinement)
 */
export async function rigScan(state, { onStep = () => {}, detector = null } = {}) {
	const { SPARK, THREE, scan } = state;
	if (state.crop.kept < MIN_SUBJECT_SPLATS) {
		throw new ScanError('too_few_splats', `The crop keeps ${state.crop.kept.toLocaleString()} splats; a person needs at least ${MIN_SUBJECT_SPLATS.toLocaleString()}.`);
	}
	const detectorReady = detector ? Promise.resolve(detector) : createPoseDetector();
	detectorReady.catch(() => {});

	// 1. Render the subject from the ring of cameras.
	onStep('render', { done: 0, total: 0 });
	const subjectPacked = filterPackedSplats(SPARK, scan.packed, state.crop.keep);
	const subject = subjectOf(state.crop.bounds);
	const cameras = ringCameras(subject);
	let matrix = canonicalMatrix(state);
	let views = await renderViews({ THREE, SPARK, packed: subjectPacked, matrix, cameras, onView: (done, total) => onStep('render', { done, total }) });

	// 2. Pose landmarks per view.
	let pose;
	try {
		pose = await detectorReady;
	} catch (err) {
		subjectPacked.dispose?.();
		throw new ScanError('pose_model_failed', err?.message || String(err));
	}
	onStep('detect', { done: 0, total: views.length });
	let detected = await detectAll(pose, views, (done, total) => onStep('detect', { done, total }));
	let flippedForPose = false;
	if (detected.filter((v) => v.landmarks).length < MIN_POSE_VIEWS) {
		// The automatic up axis may be upside down when the scan has no floor; retry the other way up.
		const h = state.frame.height * state.scale;
		views = await renderViews({ THREE, SPARK, packed: subjectPacked, matrix: flipCanonical(matrix, h), cameras });
		const retry = await detectAll(pose, views);
		if (retry.filter((v) => v.landmarks).length > detected.filter((v) => v.landmarks).length) {
			detected = retry;
			flippedForPose = true;
			matrix = flipCanonical(matrix, h);
		}
	}
	if (!detector) pose.close();
	const withPose = detected.filter((v) => v.landmarks);
	const moderationViews = [0, 2, 4, 6].map((k) => views[k]).filter(Boolean).map((v) => viewToDataUrl(v.canvas, { max: 384 }));
	if (withPose.length < MIN_POSE_VIEWS) {
		subjectPacked.dispose?.();
		throw new ScanError('not_a_person', `A person was found in ${withPose.length} of ${detected.length} rendered views; at least ${MIN_POSE_VIEWS} are needed.`, { views: detected.length, withPose: withPose.length, detections: detectionsOf(detected) });
	}
	const crowded = detected.filter((v) => v.people > 1).length;
	if (crowded > detected.length / 2) {
		subjectPacked.dispose?.();
		throw new ScanError('multiple_people', `Two people were detected in ${crowded} of ${detected.length} views.`);
	}

	// 3. Triangulate.
	onStep('triangulate');
	const tri = triangulateLandmarks(detected.map((v) => ({ camera: v.camera, landmarks: v.landmarks })));

	// 4. Refine the orientation from the body itself, then re-crop with the landmarks as body seeds.
	if (flippedForPose) {
		state.frame = flipFrame(state.frame);
		state.flipped = !state.flipped;
	}
	const sOld = state.scale;
	const oldFrame = state.frame;
	const lmFrame = {};
	for (const [k, p] of Object.entries(tri.points)) lmFrame[k] = p.map((v) => v / sOld);
	let refined;
	try {
		refined = refineOrientationFromLandmarks(oldFrame, lmFrame);
	} catch (err) {
		subjectPacked.dispose?.();
		throw new ScanError('partial_body', err.message);
	}
	state.frame = refined.frame;
	const newMatrix = canonicalMatrix(state);
	const landmarks = {};
	for (const [k, p] of Object.entries(lmFrame)) landmarks[k] = applyMat4(newMatrix, applyInverse(oldFrame.matrix, p));

	onStep('pose');
	const poseCheck = checkPose(landmarks);
	if (!poseCheck.ok) {
		subjectPacked.dispose?.();
		throw new ScanError(poseCheck.code, poseCheck.detail, { metrics: poseCheck.metrics, detections: detectionsOf(detected) });
	}

	const seeds = CORE_LANDMARKS.map((k) => landmarks[k]).filter(Boolean);
	const H = state.frame.height * state.scale;
	const box = flippedForPose
		? defaultCropBox({ height: H, radius: state.frame.radius * state.scale })
		: state.box;
	cropScan(state, box, { seeds });
	const kept = state.crop.kept;
	if (kept < MIN_SUBJECT_SPLATS) throw new ScanError('too_few_splats', `The person holds ${kept.toLocaleString()} splats; at least ${MIN_SUBJECT_SPLATS.toLocaleString()} are needed.`);
	if (kept > MAX_SUBJECT_SPLATS) throw new ScanError('too_many_splats', `The person holds ${kept.toLocaleString()} splats; the limit is ${MAX_SUBJECT_SPLATS.toLocaleString()}.`);
	subjectPacked.dispose?.();

	// 5. Skeleton, proxy and binding, off the main thread.
	const centers = keptCanonicalCenters(scan.positions, state.crop.keep, newMatrix);
	const height = Math.max(state.crop.bounds.max[1], H * 0.5);
	let body;
	try {
		body = await runFit({ landmarks, centers, height, onStep: (step) => onStep(step) });
	} catch (err) {
		if (err.code === 'landmarks_missing') throw new ScanError('partial_body', err.message);
		throw err;
	}

	// 6. Quality, with a reason for every rejection.
	const quality = {
		orientation: { score: clamp01(1 - refined.upCorrectionDeg / 45), method: state.frame.method, upCorrectionDeg: refined.upCorrectionDeg, turnDeg: refined.turnDeg, scale: state.scale },
		detection: { score: withPose.length / detected.length, views: detected.length, withPose: withPose.length, mirroredViews: tri.swapped.length },
		triangulation: { score: clamp01(1 - tri.meanError / (2 * tri.threshold)), meanErrorPx: tri.meanError, thresholdPx: tri.threshold },
		pose: { score: 1, pose: poseCheck.pose, detail: poseCheck.detail, metrics: poseCheck.metrics },
		skeleton: { score: clamp01(1 - body.fit.meanResidual / (height * 2 * FIT_LIMITS.skeletonResidual)), meanResidual: body.fit.meanResidual, scale: body.fit.scale },
		proxy: { score: clamp01(body.proxy.coverage), coverage: body.proxy.coverage, meanAbsOffset: body.proxy.meanAbsOffset },
		binding: { score: clamp01(body.binding.within), within: body.binding.within, medianDistance: body.binding.medianDistance, p95Distance: body.binding.p95Distance },
	};
	quality.overall = Math.min(...Object.values(quality).map((q) => q.score));
	const reasons = [];
	if (tri.meanError > tri.threshold * FIT_LIMITS.triangulationError) reasons.push(`the views disagree by ${tri.meanError.toFixed(1)} px on average (limit ${(tri.threshold * FIT_LIMITS.triangulationError).toFixed(1)} px)`);
	if (body.fit.meanResidual > height * FIT_LIMITS.skeletonResidual) reasons.push(`the skeleton misses the joints by ${(body.fit.meanResidual * 100).toFixed(1)} cm on average`);
	if (body.binding.within < FIT_LIMITS.bindingWithin) reasons.push(`only ${(body.binding.within * 100).toFixed(0)}% of the splats lie on the fitted body`);
	if (body.proxy.coverage < FIT_LIMITS.proxyCoverage) reasons.push(`the body surface was found for only ${(body.proxy.coverage * 100).toFixed(0)}% of the template`);
	if (reasons.length) throw new ScanError('bad_fit', `Rejected because ${reasons.join('; ')}.`, { quality });

	// 7. Package: the kept splats as SPZ, bound to the proxy skeleton.
	onStep('package');
	const finalPacked = filterPackedSplats(SPARK, scan.packed, state.crop.keep);
	const splatBytes = await encodeSpz(SPARK, finalPacked);
	const glb = writeSplatAvatarGlb({
		glb: body.proxyGlb,
		splatBytes,
		splatMimeType: SPLAT_MIME_SPZ,
		joints: body.joints,
		weights: body.weights,
		restMatrices: body.restMatrices,
		splatMatrix: newMatrix,
		binding: { style: 'bone4', source: 'triangle-barycentric' },
		source: { name: 'three.ws scan rig', licence: 'owner scan' },
	});

	const thumbCam = makeCamera({
		id: 'thumbnail',
		position: [0, height * 0.62, height * 1.55],
		target: [0, height * 0.52, 0],
		fovDeg: 38, width: 512, height: 512, near: 0.05, far: height * 6,
	});
	const [thumbView] = await renderViews({ THREE, SPARK, packed: finalPacked, matrix: newMatrix, cameras: [thumbCam], background: 0x1c1f26 });
	finalPacked.dispose?.();
	return {
		glb,
		thumbnail: thumbView.canvas.toDataURL('image/png'),
		moderationViews,
		quality,
		splatCount: kept,
		pose: poseCheck.pose,
		height,
		landmarks,
		matrix: newMatrix,
		detections: detectionsOf(detected),
	};
}

/** The per-view detections without their canvases: serialisable, for diagnostics and fixtures. */
function detectionsOf(detected) {
	return detected.map((v) => ({ camera: v.camera, landmarks: v.landmarks, people: v.people }));
}
