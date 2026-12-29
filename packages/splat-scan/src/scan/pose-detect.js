// Pose landmarks for the rendered views, with MediaPipe Pose Landmarker. The
// caller passes the @mediapipe/tasks-vision module and says where its wasm files
// and the model are, so nothing is downloaded from an address chosen here.

import { ScanError } from './scan-errors.js';

/**
 * @param {object} p
 * @param {object} p.vision the @mediapipe/tasks-vision module
 * @param {string} p.wasmUrl folder with that package's wasm files
 * @param {string} p.modelUrl a Pose Landmarker .task file. It runs once per still view, so the heavy one is worth its time.
 * @param {number} [p.timeoutMs=60000] limit for each of the three loading steps
 * @returns {Promise<{ detect: (image: HTMLCanvasElement) => { landmarks: {x:number,y:number,z:number,visibility:number,presence:number}[] | null, people: number }, delegate: string, close: () => void }>}
 *   the caller closes it
 */
export async function createPoseDetector({ vision, wasmUrl, modelUrl, timeoutMs = 60_000 }) {
	if (!vision?.PoseLandmarker || !wasmUrl || !modelUrl) throw new TypeError('createPoseDetector needs vision, wasmUrl and modelUrl');
	try {
		const fileset = await within(vision.FilesetResolver.forVisionTasks(wasmUrl), timeoutMs, 'the pose runtime');
		const create = (delegate) => within(vision.PoseLandmarker.createFromOptions(fileset, {
			baseOptions: { modelAssetPath: modelUrl, delegate },
			runningMode: 'IMAGE',
			numPoses: 2,
			minPoseDetectionConfidence: 0.5,
			minPosePresenceConfidence: 0.5,
		}), timeoutMs, 'the pose model');
		// Some browsers have no usable GPU path for it (headless Chromium, some Linux drivers).
		try {
			return wrap(await create('GPU'), 'GPU');
		} catch {
			return wrap(await create('CPU'), 'CPU');
		}
	} catch (err) {
		throw new ScanError('pose_model_failed', err?.message || String(err));
	}
}

function within(promise, ms, what) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => {
			reject(new Error(`${what} did not load within ${ms / 1000} s`));
			// A detector that arrives after all has no owner left to close it.
			promise.then((loaded) => loaded?.close?.(), () => {});
		}, ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function wrap(landmarker, delegate) {
	return {
		delegate,
		detect(image) {
			const res = landmarker.detect(image);
			const people = res.landmarks?.length || 0;
			if (!people) return { landmarks: null, people };
			// Keep the larger of two detections; the count is reported for the "one person" check.
			let best = 0, bestArea = -1;
			res.landmarks.forEach((lms, i) => {
				const xs = lms.map((l) => l.x), ys = lms.map((l) => l.y);
				const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
				if (area > bestArea) { bestArea = area; best = i; }
			});
			return {
				people,
				landmarks: res.landmarks[best].map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 1, presence: l.presence ?? 1 })),
			};
		},
		close() {
			landmarker.close();
		},
	};
}
