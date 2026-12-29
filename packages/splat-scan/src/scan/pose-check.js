// Is the scanned person standing in an A-pose or a T-pose? Measured on the
// triangulated 3D landmarks in the canonical frame, so it does not depend on the
// camera angle. Returns the measurements either way, and a ScanError code when
// the pose cannot be rigged well.

import { angleDeg, jointAngleDeg, mid, sub } from './geometry.js';

export const POSE_LIMITS = Object.freeze({
	kneeStraight: 150, // degrees, hip-knee-ankle; below kneeSitting means seated or crouched
	kneeSitting: 130,
	hipStraight: 140, // shoulder-hip-knee
	armDown: 15, // upper arm to torso; below: arms against the body
	aPoseMax: 70, // 15-70: A-pose, 70-120: T-pose
	armRaised: 120,
	elbowStraight: 140, // shoulder-elbow-wrist
});

/**
 * @param {Record<string, number[]>} lm canonical landmarks
 * @returns {{ ok: boolean, pose: 'A' | 'T' | null, code: string | null, detail: string, metrics: Record<string, number> }}
 */
export function checkPose(lm) {
	const need = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist'];
	const missing = need.filter((k) => !lm[k]);
	if (missing.length) {
		return { ok: false, pose: null, code: 'partial_body', detail: `Could not locate: ${missing.map((k) => k.replace('_', ' ')).join(', ')}.`, metrics: {} };
	}
	const torsoDown = sub(mid(lm.left_hip, lm.right_hip), mid(lm.left_shoulder, lm.right_shoulder));
	const m = {
		kneeLeft: jointAngleDeg(lm.left_hip, lm.left_knee, lm.left_ankle),
		kneeRight: jointAngleDeg(lm.right_hip, lm.right_knee, lm.right_ankle),
		hipLeft: jointAngleDeg(lm.left_shoulder, lm.left_hip, lm.left_knee),
		hipRight: jointAngleDeg(lm.right_shoulder, lm.right_hip, lm.right_knee),
		armLeft: angleDeg(sub(lm.left_elbow, lm.left_shoulder), torsoDown),
		armRight: angleDeg(sub(lm.right_elbow, lm.right_shoulder), torsoDown),
		elbowLeft: jointAngleDeg(lm.left_shoulder, lm.left_elbow, lm.left_wrist),
		elbowRight: jointAngleDeg(lm.right_shoulder, lm.right_elbow, lm.right_wrist),
	};
	if (!Object.values(m).every(Number.isFinite)) return { ok: false, pose: null, code: 'partial_body', detail: 'Two joints were found at the same point.', metrics: m };
	const r = (v) => Math.round(v);
	const knee = Math.min(m.kneeLeft, m.kneeRight);
	const hip = Math.min(m.hipLeft, m.hipRight);
	const armLo = Math.min(m.armLeft, m.armRight);
	const armHi = Math.max(m.armLeft, m.armRight);
	const elbow = Math.min(m.elbowLeft, m.elbowRight);
	const fail = (code, detail) => ({ ok: false, pose: null, code, detail, metrics: m });
	if (knee < POSE_LIMITS.kneeSitting || hip < POSE_LIMITS.hipStraight - 20) {
		return fail('pose_sitting', `Knees bent to ${r(knee)} degrees and hips to ${r(hip)} degrees; a standing scan measures about 170 to 180.`);
	}
	if (knee < POSE_LIMITS.kneeStraight || hip < POSE_LIMITS.hipStraight) {
		return fail('pose_sitting', `Legs are not straight (knees ${r(knee)} degrees, hips ${r(hip)} degrees); stand upright for the scan.`);
	}
	if (armLo < POSE_LIMITS.armDown) return fail('pose_arms_down', `An arm is only ${r(armLo)} degrees away from the body; an A-pose holds it at about 45.`);
	if (armHi > POSE_LIMITS.armRaised) return fail('pose_arms_raised', `An arm is raised to ${r(armHi)} degrees from the body; keep both arms at 90 degrees or below.`);
	if (elbow < POSE_LIMITS.elbowStraight) return fail('pose_arms_bent', `An elbow is bent to ${r(elbow)} degrees; straight arms measure about 170 to 180.`);
	const pose = (m.armLeft + m.armRight) / 2 <= POSE_LIMITS.aPoseMax ? 'A' : 'T';
	return { ok: true, pose, code: null, detail: `${pose}-pose: arms ${r(m.armLeft)} and ${r(m.armRight)} degrees out, knees ${r(m.kneeLeft)} and ${r(m.kneeRight)} degrees.`, metrics: m };
}
