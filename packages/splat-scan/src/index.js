// Public entry. Importing it is safe in Node; prepareScan, rigScan and
// attachSplatAvatar need a browser with WebGL 2.

// Scan to avatar (browser)
export {
	FIT_LIMITS, MIN_POSE_VIEWS, PREPARE_STEPS, RIG_STEPS,
	canonicalMatrix, cropScan, disposeScan, prepareScan, rigScan, setOrientation,
} from './rig-from-scan.js';
export { filterPackedSplats } from './scan/spark-scan.js';
export { createPoseDetector } from './scan/pose-detect.js';
export {
	MAX_SCAN_BYTES, MAX_SCAN_SPLATS, MAX_SUBJECT_SPLATS, MIN_SUBJECT_SPLATS, SCAN_ERROR_CODES, ScanError, describeScanError,
} from './scan/scan-errors.js';

// The stages behind it that need no browser
export { estimateOrientation, flipFrame, refineOrientationFromLandmarks, turnFrame } from './scan/orient.js';
export { computeKeepMask, defaultCropBox, keptCanonicalCenters } from './scan/crop.js';
export { makeCamera, project, ringCameras } from './scan/cameras.js';
export { CORE_LANDMARKS, POSE_LANDMARKS } from './scan/landmarks.js';
export { triangulateLandmarks } from './scan/triangulate.js';
export { POSE_LIMITS, checkPose } from './scan/pose-check.js';
export { loadTemplate, parseTemplate } from './scan/template.js';
export { fitSkeleton } from './scan/skeleton-fit.js';
export { fitBody } from './scan/fit-body.js';
export { readPlyCenters } from './scan/ply.js';

// Skinned mesh to splats
export { bakeSkinnedSurface, computeSplatBindingFromMesh } from './binding.js';
export { sampleSkinnedSurface, writeGaussianPly } from './surface-splats.js';

// The splat avatar file and its player
export {
	SPLAT_AVATAR_EXTENSION, SPLAT_AVATAR_VERSION, SPLAT_MIME_PLY, SPLAT_MIME_SPZ,
	hasSplatAvatarExtension, isSplatAvatarGlb, parseSplatAvatarGlb, writeSplatAvatarGlb,
} from './format.js';
export { LOW_POWER_SPLAT_CAP, attachSplatAvatar } from './runtime.js';
