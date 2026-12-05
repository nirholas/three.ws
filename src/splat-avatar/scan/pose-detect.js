// MediaPipe Pose Landmarker (Apache-2.0) over the rendered views. The heavy
// model is used: it runs once per view on still images, so accuracy matters more
// than frame rate. GPU delegate first, CPU when the browser has no usable GPU
// path for it (headless Chromium, some Linux drivers).

import { loadVision, modelUrl, visionWasmBase, withVisionDeadline } from '../../shared/mediapipe-assets.js';

export const POSE_MODEL_PATH = 'pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';

/**
 * @returns {Promise<{ detect: (image: HTMLCanvasElement) => { landmarks: {x:number,y:number,z:number,visibility:number,presence:number}[] | null, people: number }, delegate: string, close: () => void }>}
 */
export async function createPoseDetector() {
	const vision = await loadVision();
	const fileset = await withVisionDeadline(vision.FilesetResolver.forVisionTasks(await visionWasmBase()), 'pose runtime');
	const options = (delegate) => ({
		baseOptions: { modelAssetPath: modelUrl(POSE_MODEL_PATH), delegate },
		runningMode: 'IMAGE',
		numPoses: 2,
		minPoseDetectionConfidence: 0.5,
		minPosePresenceConfidence: 0.5,
	});
	let landmarker;
	let delegate = 'GPU';
	try {
		landmarker = await withVisionDeadline(vision.PoseLandmarker.createFromOptions(fileset, options('GPU')), 'pose model');
	} catch {
		delegate = 'CPU';
		landmarker = await withVisionDeadline(vision.PoseLandmarker.createFromOptions(fileset, options('CPU')), 'pose model');
	}
	return {
		delegate,
		detect(image) {
			const res = landmarker.detect(image);
			const people = res.landmarks?.length || 0;
			if (!people) return { landmarks: null, people };
			// Two detections: keep the larger one (the subject); the count is reported for the "one person" check.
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
