// Turn a full-body Gaussian-splat scan into a rigged splat avatar in the browser.
//
// prepareScan(file) decodes the scan with Spark, finds the floor and the
// subject, and proposes a crop. setOrientation() and cropScan() apply a manual
// turn, flip and crop box. rigScan() renders the subject from a ring of virtual
// cameras, asks the pose detector for landmarks in every view, triangulates them
// with RANSAC, checks the pose, fits the template skeleton and proxy mesh (in a
// Web Worker), binds every splat to the proxy, and writes one splat-avatar GLB
// (format.js, version 1).
//
// A scan that cannot be used is rejected with a ScanError, whose code
// describeScanError() turns into a title, the measured facts and a fix.

import { SPLAT_EXTENSIONS, loadSpark } from './spark.js';
import { SPLAT_MIME_SPZ, detectSplatMimeType, payloadSplatCount, writeSplatAvatarGlb } from './format.js';
import { decodeScan, encodeSpz, filterPackedSplats } from './scan/spark-scan.js';
import { estimateOrientation, flipFrame, refineOrientationFromLandmarks, turnFrame, applyInverse } from './scan/orient.js';
import { computeKeepMask, defaultCropBox, keptCanonicalCenters } from './scan/crop.js';
import { makeCamera, ringCameras } from './scan/cameras.js';
import { renderViews, viewToDataUrl } from './scan/render-views.js';
import { triangulateLandmarks } from './scan/triangulate.js';
import { CORE_LANDMARKS } from './scan/landmarks.js';
import { checkPose } from './scan/pose-check.js';
import { loadTemplate } from './scan/template.js';
import { fitBody } from './scan/fit-body.js';
import { applyMat4 } from './scan/geometry.js';
import { MAX_SCAN_BYTES, MAX_SCAN_SPLATS, MAX_SUBJECT_SPLATS, MIN_SUBJECT_SPLATS, ScanError } from './scan/scan-errors.js';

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
	proxyCoverage: 0.7, // fraction of fitted proxy vertices with a scan splat within 3% of height
});

export const PREPARE_STEPS = Object.freeze(['read', 'decode', 'orient', 'crop']);
export const RIG_STEPS = Object.freeze(['render', 'detect', 'triangulate', 'pose', 'skeleton', 'proxy', 'binding', 'package']);

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** What Spark may recognise by its first bytes. It also knows RAD, which declares no count this package can read. */
const SNIFFED_TYPES = ['ply', 'spz', 'pcsogszip'];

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
		const gl = c.getContext('webgl2');
		// Browsers allow only a few live contexts, so give the probe's back at once.
		gl?.getExtension('WEBGL_lose_context')?.loseContext();
		return !!gl;
	} catch {
		return false;
	}
}

function extensionOf(name) {
	const m = /\.[a-z0-9]+$/i.exec(name || '');
	return m ? m[0].toLowerCase() : '';
}

/**
 * Refuse a file the decoder cannot read, or one that declares too many splats, before handing it to Spark.
 * @param {{ name: string, sniffed: string|undefined, bytes: Uint8Array }} file
 *   `sniffed` is Spark's getSplatFileType on the bytes
 * @returns {ScanError|null}
 */
export function scanIntakeError({ name, sniffed, bytes }) {
	const ext = extensionOf(name);
	if (sniffed ? !SNIFFED_TYPES.includes(sniffed) : !SPLAT_EXTENSIONS.includes(ext)) {
		return new ScanError('unsupported_format', `"${name}" is not a .ply, .spz, .splat or .sog file.`);
	}
	if (sniffed === 'ply' || sniffed === 'spz') {
		try {
			return countError(payloadSplatCount(bytes, detectSplatMimeType(bytes)));
		} catch (err) {
			// Spark might still read it, but then nothing would have checked its size.
			return new ScanError('decode_failed', err.message);
		}
	}
	if (sniffed) return null;
	if (ext === '.ply') {
		return new ScanError('decode_failed', `"${name}" is named .ply but does not start with a PLY header.`);
	}
	if (ext === '.spz') {
		return new ScanError('decode_failed', `"${name}" is named .spz but does not start with an SPZ header.`);
	}
	if (ext === '.splat') {
		if (bytes.byteLength % 32 !== 0) return new ScanError('decode_failed', `A .splat file is a whole number of 32-byte records; this one is ${bytes.byteLength} bytes.`);
		return countError(bytes.byteLength / 32);
	}
	return null;
}

function countError(count) {
	return count > MAX_SCAN_SPLATS ? new ScanError('too_many_splats', `The file holds ${count.toLocaleString()} splats; the limit is ${MAX_SCAN_SPLATS.toLocaleString()}.`) : null;
}

function checkSize(size) {
	if (size > MAX_SCAN_BYTES) {
		throw new ScanError('file_too_large', `The file is ${(size / 1048576).toFixed(0)} MB; the limit is ${MAX_SCAN_BYTES / 1048576} MB.`);
	}
}

/**
 * Decode and orient a scan file, and propose a crop.
 * @param {File|Blob|{ name: string, bytes: Uint8Array }} input
 * @param {{ onStep?: (step: string) => void }} [opts]
 * @returns {Promise<object>} the state the other calls take; release it with disposeScan()
 */
export async function prepareScan(input, { onStep = () => {} } = {}) {
	const name = input.name || 'scan';
	checkSize(input.size ?? 0);
	if (!webglAvailable()) throw new ScanError('webgl_unavailable', 'WebGL 2 is not available in this browser.');

	onStep('read');
	// Not a truth test: Blob has a bytes() method in current browsers.
	const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(await input.arrayBuffer());
	checkSize(bytes.byteLength);
	const SPARK = await loadSpark();
	const sniffed = SPARK.getSplatFileType(bytes);
	const intakeError = scanIntakeError({ name, sniffed, bytes });
	if (intakeError) throw intakeError;

	onStep('decode');
	let scan;
	try {
		scan = await decodeScan(SPARK, bytes, sniffed ?? SPARK.getSplatFileTypeFromPath(name));
	} catch (err) {
		if (err instanceof ScanError) throw err;
		throw new ScanError('decode_failed', err?.message || String(err));
	}
	try {
		if (scan.count < MIN_SUBJECT_SPLATS) {
			throw new ScanError('too_few_splats', `The whole file holds ${scan.count.toLocaleString()} splats; a person needs at least ${MIN_SUBJECT_SPLATS.toLocaleString()}.`);
		}
		onStep('orient');
		const frame = orient(scan);
		const scale = frame.height < METRIC_RANGE[0] || frame.height > METRIC_RANGE[1] ? NORMAL_HEIGHT / frame.height : 1;
		const state = {
			name, bytes: bytes.byteLength, SPARK, scan, frame, scale,
			autoFrame: frame, turnDeg: 0, flipped: false,
			box: null, removeFloor: true, crop: null,
		};
		onStep('crop');
		cropScan(state, defaultCropBox({ height: frame.height * scale, radius: frame.radius * scale }));
		return state;
	} catch (err) {
		scan.packed.dispose();
		throw err;
	}
}

function orient(scan) {
	try {
		return estimateOrientation(scan);
	} catch (err) {
		if (err.code === 'too_few_splats') throw new ScanError('too_few_splats', 'Fewer than 500 splats are opaque enough to measure.');
		if (err.code === 'no_volume') throw new ScanError('not_a_person', 'The splats fill no volume.');
		throw err;
	}
}

/** Release the decoded splats. The state cannot be used afterwards. */
export function disposeScan(state) {
	state.scan.packed.dispose();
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
 * @param {{ removeFloor?: boolean, seeds?: number[][], clip?: { matrix: number[], box: object } }} [opts] see computeKeepMask
 */
export function cropScan(state, box, { removeFloor = state.removeFloor, seeds = null, clip = null } = {}) {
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
		clip,
	});
	return state.crop;
}

function subjectOf(bounds) {
	const radius = Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0]), Math.abs(bounds.min[2]), Math.abs(bounds.max[2]));
	return { height: Math.max(bounds.max[1], 0.1), radius };
}

function detectAll(detector, views, onView) {
	return views.map(({ camera, canvas }, k) => {
		const { landmarks, people } = detector.detect(canvas);
		onView?.(k + 1, views.length);
		return { camera, landmarks, people };
	});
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

/** Axis-aligned box, in the `to` frame, around a box given in the `from` frame. */
function boxInFrame(box, from, to, scale) {
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	for (let k = 0; k < 8; k++) {
		const corner = [0, 1, 2].map((a) => (k & (1 << a) ? box.max[a] : box.min[a]) / scale);
		const p = applyMat4(to.matrix, applyInverse(from.matrix, corner));
		for (let a = 0; a < 3; a++) {
			min[a] = Math.min(min[a], p[a] * scale);
			max[a] = Math.max(max[a], p[a] * scale);
		}
	}
	return { min, max };
}

/**
 * Run the fit in a module worker; fall back to the main thread when workers are unavailable.
 * @returns {Promise<ReturnType<typeof fitBody>>}
 */
function runFit({ landmarks, centers, height, templateUrl, onStep }) {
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
		// Send a copy: the inline fallback still needs the centres.
		const copy = centers.slice();
		worker.postMessage({ landmarks, centers: copy, height, templateUrl }, [copy.buffer]);
	});
}

/**
 * Rig the cropped scan. The state keeps its orientation and crop, so it can be rigged again.
 * @param {object} state from prepareScan (after any setOrientation / cropScan)
 * @param {object} opts
 * @param {{ detect: (canvas: HTMLCanvasElement) => { landmarks: object[]|null, people: number } }} opts.detector
 *   from createPoseDetector, or your own with the same detect(); the caller closes it
 * @param {string} opts.templateUrl the template body GLB (see template.js for what it must hold)
 * @param {{ name?: string, licence?: string, url?: string }} [opts.source] provenance to store in the file
 * @param {(step: string, info?: object) => void} [opts.onStep]
 * @returns {Promise<{ glb: ArrayBuffer, thumbnail: string, views: string[], quality: object, splatCount: number, pose: string, height: number, landmarks: Record<string, number[]>, matrix: number[], detections: object[] }>}
 *   thumbnail is a PNG data URL and views are up to four JPEG data URLs from around the person;
 *   matrix is the final payload-to-canonical matrix; detections are the per-view 2D pose landmarks with
 *   their cameras, in the frame the views were rendered in (before the landmark refinement)
 */
export async function rigScan(state, { detector, templateUrl, source = null, onStep = () => {} } = {}) {
	if (typeof detector?.detect !== 'function' || !templateUrl) throw new TypeError('rigScan needs a detector and a templateUrl');
	templateUrl = new URL(templateUrl, location.href).href;
	// The frame and crop are refined below. On a copy, so that another try starts from what the caller set.
	state = { ...state };
	const { SPARK, scan } = state;
	if (state.crop.kept < MIN_SUBJECT_SPLATS) {
		throw new ScanError('too_few_splats', `The crop keeps ${state.crop.kept.toLocaleString()} splats; a person needs at least ${MIN_SUBJECT_SPLATS.toLocaleString()}.`);
	}

	// 1 and 2. Render the subject from the ring of cameras and find the pose in each view.
	onStep('render', { done: 0, total: 0 });
	const { detected, views, flippedForPose } = await detectPose(state, detector, onStep);
	const withPose = detected.filter((v) => v.landmarks);
	if (withPose.length < MIN_POSE_VIEWS) {
		throw new ScanError('not_a_person', `A person was found in ${withPose.length} of ${detected.length} rendered views; at least ${MIN_POSE_VIEWS} are needed.`, { views: detected.length, withPose: withPose.length, detections: detected });
	}
	const crowded = detected.filter((v) => v.people > 1).length;
	if (crowded > detected.length / 2) {
		throw new ScanError('multiple_people', `Two people were detected in ${crowded} of ${detected.length} views.`);
	}

	// 3. Triangulate.
	onStep('triangulate');
	const tri = triangulateLandmarks(detected.map((v) => ({ camera: v.camera, landmarks: v.landmarks })));

	// 4. Refine the orientation from the body itself, then re-crop with the landmarks as body seeds.
	const oldFrame = flippedForPose ? flipFrame(state.frame) : state.frame;
	const lmFrame = {};
	for (const [k, p] of Object.entries(tri.points)) lmFrame[k] = p.map((v) => v / state.scale);
	let refined;
	try {
		refined = refineOrientationFromLandmarks(oldFrame, lmFrame);
	} catch (err) {
		throw new ScanError('partial_body', err.message);
	}
	const oldMatrix = canonicalMatrix(state);
	state.frame = refined.frame;
	if (flippedForPose) state.flipped = !state.flipped;
	const newMatrix = canonicalMatrix(state);
	const landmarks = {};
	for (const [k, p] of Object.entries(lmFrame)) landmarks[k] = applyMat4(newMatrix, applyInverse(oldFrame.matrix, p));

	const seeds = CORE_LANDMARKS.map((k) => landmarks[k]).filter(Boolean);
	const H = state.frame.height * state.scale;
	if (flippedForPose) {
		// The box was placed on an upside-down person; start again from the default one.
		cropScan(state, defaultCropBox({ height: H, radius: state.frame.radius * state.scale }), { seeds });
	} else {
		// The person usually turns out to face another way than guessed. Keep cutting along the box the
		// caller placed, not along the same numbers in the turned frame.
		cropScan(state, boxInFrame(state.box, oldFrame, state.frame, state.scale), { seeds, clip: { matrix: oldMatrix, box: state.box } });
	}

	onStep('pose');
	const poseCheck = checkPose(landmarks);
	if (!poseCheck.ok) {
		throw new ScanError(poseCheck.code, poseCheck.detail, { metrics: poseCheck.metrics, detections: detected });
	}
	const kept = state.crop.kept;
	if (kept < MIN_SUBJECT_SPLATS) throw new ScanError('too_few_splats', `The person holds ${kept.toLocaleString()} splats; at least ${MIN_SUBJECT_SPLATS.toLocaleString()} are needed.`);
	if (kept > MAX_SUBJECT_SPLATS) throw new ScanError('too_many_splats', `The person holds ${kept.toLocaleString()} splats; the limit is ${MAX_SUBJECT_SPLATS.toLocaleString()}.`);

	// 5. Skeleton, proxy and binding, off the main thread.
	const centers = keptCanonicalCenters(scan.positions, state.crop.keep, newMatrix);
	const height = Math.max(state.crop.bounds.max[1], H * 0.5);
	let body;
	try {
		body = await runFit({ landmarks, centers, height, templateUrl, onStep: (step) => onStep(step) });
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
	const packed = filterPackedSplats(SPARK, scan.packed, state.crop.keep);
	try {
		const glb = writeSplatAvatarGlb({
			glb: body.proxyGlb,
			splatBytes: await encodeSpz(SPARK, packed),
			splatMimeType: SPLAT_MIME_SPZ,
			joints: body.joints,
			weights: body.weights,
			restMatrices: body.restMatrices,
			splatMatrix: newMatrix,
			source,
		});
		const thumbCam = makeCamera({
			id: 'thumbnail',
			position: [0, height * 0.62, height * 1.55],
			target: [0, height * 0.52, 0],
			fovDeg: 38, width: 512, height: 512, near: 0.05, far: height * 6,
		});
		const [thumbView] = await renderViews({ SPARK, packed, matrix: newMatrix, cameras: [thumbCam], background: 0x1c1f26 });
		return {
			glb,
			thumbnail: thumbView.canvas.toDataURL('image/png'),
			views: [0, 2, 4, 6].map((k) => views[k]).filter(Boolean).map((v) => viewToDataUrl(v.canvas, { max: 384 })),
			quality,
			splatCount: kept,
			pose: poseCheck.pose,
			height,
			landmarks,
			matrix: newMatrix,
			detections: detected,
		};
	} finally {
		packed.dispose();
	}
}

/** Render the cropped subject and run the detector on every view; try upside down when too few views show a person. */
async function detectPose(state, detector, onStep) {
	const { SPARK, scan } = state;
	const packed = filterPackedSplats(SPARK, scan.packed, state.crop.keep);
	try {
		const cameras = ringCameras(subjectOf(state.crop.bounds));
		const matrix = canonicalMatrix(state);
		const views = await renderViews({ SPARK, packed, matrix, cameras, onView: (done, total) => onStep('render', { done, total }) });
		onStep('detect', { done: 0, total: views.length });
		const detected = detectAll(detector, views, (done, total) => onStep('detect', { done, total }));
		const found = countPoses(detected);
		if (found < MIN_POSE_VIEWS) {
			// Without a floor in the scan the guessed up axis may be upside down.
			const retryViews = await renderViews({ SPARK, packed, matrix: flipCanonical(matrix, state.frame.height * state.scale), cameras });
			const retry = detectAll(detector, retryViews);
			if (countPoses(retry) > found) return { detected: retry, views: retryViews, flippedForPose: true };
		}
		return { detected, views, flippedForPose: false };
	} finally {
		packed.dispose();
	}
}

const countPoses = (detected) => detected.filter((v) => v.landmarks).length;
