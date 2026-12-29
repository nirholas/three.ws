// Splat-avatar skinning math (src/splat-avatar/binding.js, runtime.js).
//
// The covariance checks build every reference rotation independently of the
// code under test: Rodrigues' formula from an axis and an angle, never from a
// quaternion, so a sign or ordering slip in the quaternion-to-matrix path (or
// in the dual-quaternion blend that rotates each splat) cannot cancel out.

import { describe, it, expect } from 'vitest';
import { Bone, Group, Matrix4, Quaternion, Vector3 } from 'three';
import {
	computeBoneSkinTransforms,
	quantizeTop4,
	quatMul,
	skinSplatDQ,
	splatCovariance,
} from '../src/splat-avatar/binding.js';
import { selectSplatsByImportance, LOW_POWER_SPLAT_CAP } from '../src/splat-avatar/runtime.js';

// Rotation matrix (row-major 3x3) from a unit axis and an angle: Rodrigues.
function rodrigues(axis, angle) {
	const n = Math.hypot(...axis);
	const [x, y, z] = axis.map((v) => v / n);
	const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
	return [
		t * x * x + c, t * x * y - s * z, t * x * z + s * y,
		t * x * y + s * z, t * y * y + c, t * y * z - s * x,
		t * x * z - s * y, t * y * z + s * x, t * z * z + c,
	];
}

// The xyzw quaternion of the same rotation, from the half-angle definition.
function axisAngleQuat(axis, angle) {
	const n = Math.hypot(...axis);
	const s = Math.sin(angle / 2);
	return [(axis[0] / n) * s, (axis[1] / n) * s, (axis[2] / n) * s, Math.cos(angle / 2)];
}

const mul3 = (a, b) => {
	const out = new Array(9).fill(0);
	for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
	return out;
};
const transpose3 = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
const apply3 = (m, v) => [
	m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
	m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
	m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const diag = (s) => [s[0] ** 2, 0, 0, 0, s[1] ** 2, 0, 0, 0, s[2] ** 2];

function expectClose(actual, expected, digits = 6) {
	expect(actual.length).toBe(expected.length);
	for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i], digits);
}

const CASES = [
	{ axis: [0, 0, 1], angle: Math.PI / 2 },
	{ axis: [1, 2, 3], angle: 0.7 },
	{ axis: [-0.3, 0.9, 0.2], angle: 2.6 },
	{ axis: [1, -1, 0.5], angle: -1.1 },
];

describe('splatCovariance', () => {
	it.each(CASES)('equals R diag(s^2) R^T for an axis-angle rotation ($angle rad)', ({ axis, angle }) => {
		const scale = [0.03, 0.008, 0.015];
		const R = rodrigues(axis, angle);
		const reference = mul3(mul3(R, diag(scale)), transpose3(R));
		expectClose(splatCovariance(axisAngleQuat(axis, angle), scale), reference, 10);
	});

	it('is symmetric and keeps the trace (sum of variances) under rotation', () => {
		const scale = [0.2, 0.05, 0.1];
		const cov = splatCovariance(axisAngleQuat([0.4, -0.2, 0.9], 1.9), scale);
		expect(cov[1]).toBeCloseTo(cov[3], 12);
		expect(cov[2]).toBeCloseTo(cov[6], 12);
		expect(cov[5]).toBeCloseTo(cov[7], 12);
		expect(cov[0] + cov[4] + cov[8]).toBeCloseTo(0.2 ** 2 + 0.05 ** 2 + 0.1 ** 2, 12);
	});
});

describe('skinSplatDQ (CPU twin of the Spark DQ shader)', () => {
	const boneQuats = new Float32Array(8);
	const bonePositions = new Float32Array(6);
	function setBone(j, q, t) {
		boneQuats.set(q, j * 4);
		bonePositions.set(t, j * 3);
	}

	it.each(CASES)('moves a splat rigidly with one bone and rotates its covariance by the bone rotation ($angle rad)', ({ axis, angle }) => {
		const q = axisAngleQuat(axis, angle);
		const t = [0.4, -1.2, 0.25];
		setBone(0, q, t);
		setBone(1, [0, 0, 0, 1], [0, 0, 0]);
		const center = [0.1, 1.5, -0.2];
		const splatQuat = axisAngleQuat([0.2, 1, -0.4], 0.8);
		const scale = [0.02, 0.006, 0.011];
		const out = skinSplatDQ(center, splatQuat, [0, 1, 0, 0], [255, 0, 0, 0], boneQuats, bonePositions);

		const R = rodrigues(axis, angle);
		const moved = apply3(R, center).map((v, i) => v + t[i]);
		expectClose(out.center, moved, 5);

		const before = splatCovariance(splatQuat, scale);
		const reference = mul3(mul3(R, before), transpose3(R));
		expectClose(splatCovariance(out.quat, scale), reference, 6);
	});

	it('blends two bones that agree into the same rigid motion', () => {
		const q = axisAngleQuat([0, 1, 0], 0.6);
		setBone(0, q, [0.1, 0, 0]);
		setBone(1, q, [0.1, 0, 0]);
		const a = skinSplatDQ([0, 1, 0], [0, 0, 0, 1], [0, 0, 0, 0], [255, 0, 0, 0], boneQuats, bonePositions);
		const b = skinSplatDQ([0, 1, 0], [0, 0, 0, 1], [0, 1, 0, 0], [128, 127, 0, 0], boneQuats, bonePositions);
		expectClose(b.center, a.center, 5);
		expectClose(b.quat, a.quat, 5);
	});

	it('aligns hemispheres: a bone stored as -q blends like +q', () => {
		const q = axisAngleQuat([1, 0, 0], 0.9);
		setBone(0, q, [0, 0.5, 0]);
		setBone(1, q.map((v) => -v), [0, 0.5, 0]);
		const out = skinSplatDQ([0, 0, 1], [0, 0, 0, 1], [0, 1, 0, 0], [128, 127, 0, 0], boneQuats, bonePositions);
		const R = rodrigues([1, 0, 0], 0.9);
		expectClose(out.center, apply3(R, [0, 0, 1]).map((v, i) => v + [0, 0.5, 0][i]), 5);
	});

	it('quatMul is the Hamilton product (i*j = k)', () => {
		expect(quatMul([1, 0, 0, 0], [0, 1, 0, 0])).toEqual([0, 0, 1, 0]);
		expect(quatMul([0, 1, 0, 0], [1, 0, 0, 0])).toEqual([0, 0, -1, 0]);
	});
});

describe('computeBoneSkinTransforms', () => {
	// A two-bone arm under a scene root that is itself moved, with a payload
	// frame (splatMatrix) that is rotated, scaled and offset from scene space.
	function rig() {
		const root = new Group();
		root.position.set(3, 0, -2);
		root.rotation.y = 0.4;
		const upper = new Bone();
		upper.position.set(0, 1.4, 0);
		const fore = new Bone();
		fore.position.set(0.3, 0, 0);
		upper.add(fore);
		root.add(upper);
		root.updateWorldMatrix(true, true);
		const rootInverse = root.matrixWorld.clone().invert();
		const restInverses = [upper, fore].map((b) => rootInverse.clone().multiply(b.matrixWorld).invert());
		const splatMatrix = new Matrix4().compose(
			new Vector3(0, -0.9, 0.1),
			new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI),
			new Vector3(1, 1, 1),
		);
		return { root, upper, fore, rootInverse, restInverses, splatMatrix, splatInverse: splatMatrix.clone().invert() };
	}

	function transforms(r) {
		r.root.updateWorldMatrix(true, true);
		const quats = new Float32Array(8);
		const positions = new Float32Array(6);
		const rootInverse = r.root.matrixWorld.clone().invert();
		computeBoneSkinTransforms({ bones: [r.upper, r.fore], restInverses: r.restInverses, rootInverse, splatMatrix: r.splatMatrix, splatInverse: r.splatInverse, quats, positions });
		return { quats, positions };
	}

	it('is the identity at the capture pose, wherever the root stands', () => {
		const r = rig();
		r.root.position.set(-5, 2, 7);
		r.root.rotation.y = -1.3;
		const { quats, positions } = transforms(r);
		for (let j = 0; j < 2; j++) {
			expect(Math.abs(quats[j * 4 + 3])).toBeCloseTo(1, 6);
			for (let c = 0; c < 3; c++) expect(positions[j * 3 + c]).toBeCloseTo(0, 6);
		}
	});

	it('carries a splat bound to the forearm along with the forearm', () => {
		const r = rig();
		// A point 0.1 past the forearm's origin, expressed in payload space.
		const sceneRest = new Vector3(0.1, 0, 0).applyMatrix4(r.fore.matrixWorld).applyMatrix4(r.rootInverse);
		const payload = sceneRest.clone().applyMatrix4(r.splatInverse);

		r.upper.rotation.z = 0.9;
		r.fore.rotation.y = -0.5;
		const { quats, positions } = transforms(r);
		const out = skinSplatDQ(payload.toArray(), [0, 0, 0, 1], [1, 0, 0, 0], [255, 0, 0, 0], quats, positions);

		r.root.updateWorldMatrix(true, true);
		const expected = new Vector3(0.1, 0, 0)
			.applyMatrix4(r.fore.matrixWorld)
			.applyMatrix4(r.root.matrixWorld.clone().invert())
			.applyMatrix4(r.splatInverse);
		expectClose(out.center, expected.toArray(), 5);
	});
});

describe('quantizeTop4', () => {
	it('keeps the four heaviest bones and sums to exactly 255', () => {
		const joints = new Uint8Array(4);
		const weights = new Uint8Array(4);
		quantizeTop4(new Map([[3, 0.1], [7, 0.4], [1, 0.05], [9, 0.3], [2, 0.15]]), joints, weights, 0);
		expect([...joints]).toEqual([7, 9, 2, 3]);
		expect(weights.reduce((s, w) => s + w, 0)).toBe(255);
		expect(weights[0]).toBeGreaterThanOrEqual(weights[1]);
	});

	it('pads a single bone with zero-weight copies of itself', () => {
		const joints = new Uint8Array(8);
		const weights = new Uint8Array(8);
		quantizeTop4(new Map([[5, 2]]), joints, weights, 4);
		expect([...joints.subarray(4)]).toEqual([5, 5, 5, 5]);
		expect([...weights.subarray(4)]).toEqual([255, 0, 0, 0]);
	});

	it('refuses a splat with no positive weight', () => {
		expect(() => quantizeTop4(new Map([[0, 0]]), new Uint8Array(4), new Uint8Array(4), 0)).toThrow(/no positive bone weight/);
	});
});

describe('selectSplatsByImportance (low-power cap)', () => {
	it('keeps the cap highest opacity*area splats in payload order', () => {
		const opacity = Float32Array.from([0.9, 0.1, 0.5, 1, 0.2]);
		const area = Float32Array.from([1, 1, 2, 0.1, 4]);
		// scores: 0.9, 0.1, 1.0, 0.1, 0.8
		expect([...selectSplatsByImportance(opacity, area, 3)]).toEqual([0, 2, 4]);
	});

	it('keeps everything under the cap', () => {
		expect([...selectSplatsByImportance(new Float32Array(3).fill(1), new Float32Array(3).fill(1), 10)]).toEqual([0, 1, 2]);
	});

	it('caps low-power devices well under the 300k target', () => {
		expect(LOW_POWER_SPLAT_CAP).toBeGreaterThan(0);
		expect(LOW_POWER_SPLAT_CAP).toBeLessThan(300_000);
	});
});
