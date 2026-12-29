import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bone, BufferAttribute, BufferGeometry, Group, Matrix4, Quaternion, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { bakeSkinnedSurface, computeSplatBindingFromMesh } from '../src/index.js';
import { computeBoneSkinTransforms, quantizeTop4 } from '../src/binding.js';
import { selectSplatsByImportance } from '../src/runtime.js';

const near = (a, b, eps = 1e-5) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `[${i}] ${v} is not ${b[i]}`));

/** A 1 m strip along X; joint 0 weighs 1 - x and joint 1 weighs x. Bone 1 sits at x = 0.5. */
function strip() {
	const xs = [0, 0.5, 1];
	const g = new BufferGeometry();
	g.setAttribute('position', new BufferAttribute(Float32Array.from([0, 0.2].flatMap((y) => xs.flatMap((x) => [x, y, 0]))), 3));
	g.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from([0, 0.2].flatMap(() => xs.flatMap(() => [0, 1, 0, 0]))), 4));
	g.setAttribute('skinWeight', new BufferAttribute(Float32Array.from([0, 0.2].flatMap(() => xs.flatMap((x) => [1 - x, x, 0, 0]))), 4));
	g.setIndex([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]);
	const mesh = new SkinnedMesh(g);
	const a = new Bone(), b = new Bone();
	b.position.x = 0.5;
	a.add(b);
	mesh.add(a);
	mesh.updateMatrixWorld(true);
	mesh.bind(new Skeleton([a, b]));
	return { mesh, a, b };
}

test('a splat takes the skin weights of the nearest point on the surface', () => {
	const { mesh } = strip();
	const centers = Float32Array.of(0.25, 0.1, 0.03, 0.9, 0.05, -0.02, 2, 0.1, 0);
	const r = computeSplatBindingFromMesh(centers, mesh);
	const second = [0, 1, 2].map((i) => [0, 1, 2, 3].reduce((s, k) => s + (r.joints[i * 4 + k] === 1 ? r.weights[i * 4 + k] : 0), 0) / 255);
	near(second, [0.25, 0.9, 1], 1 / 255);
	near([...r.distance], [0.03, 0.02, 1]);
	for (let i = 0; i < 3; i++) assert.equal(r.weights.subarray(i * 4, i * 4 + 4).reduce((s, w) => s + w), 255);
});

test('a splat without a position is refused, not bound to its neighbour', () => {
	const { mesh } = strip();
	for (const bad of [NaN, Infinity]) assert.throws(() => computeSplatBindingFromMesh(Float32Array.of(0.25, 0.1, 0, bad, 0, 0), mesh), /splat 1 is not a finite position/);
});

test('the surface is baked in its current pose', () => {
	const { mesh, b } = strip();
	b.rotation.z = Math.PI / 2;
	mesh.updateMatrixWorld(true);
	const s = bakeSkinnedSurface([mesh], mesh.skeleton.bones);
	// The vertex at x = 1 is all bone 1, which turns it about (0.5, 0, 0).
	near([...s.positions.subarray(6, 9)], [0.5, 0.5, 0]);
	assert.throws(() => bakeSkinnedSurface([mesh], [new Bone()]), /outside the target skin/);
});

test('bone transforms are the identity at rest and carry a splat with its bone', () => {
	const root = new Group();
	root.position.set(3, 0, -2);
	root.rotation.y = 0.4;
	const upper = new Bone(), fore = new Bone();
	upper.position.set(0, 1.4, 0);
	fore.position.set(0.3, 0, 0);
	upper.add(fore);
	root.add(upper);
	root.updateWorldMatrix(true, true);
	const inv = () => root.matrixWorld.clone().invert();
	const bones = [upper, fore];
	const restInverses = bones.map((b) => inv().multiply(b.matrixWorld).invert());
	const splatMatrix = new Matrix4().compose(new Vector3(0, -0.9, 0.1), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 2), new Vector3(1.3, 1.3, 1.3));
	const splatInverse = splatMatrix.clone().invert();
	const run = () => {
		root.updateWorldMatrix(true, true);
		const quats = new Float32Array(8), positions = new Float32Array(6);
		computeBoneSkinTransforms({ bones, restInverses, rootInverse: inv(), splatMatrix, splatInverse, quats, positions });
		return { quats, positions };
	};
	// 0.1 past the elbow, in the frame the splats are stored in.
	const payload = new Vector3(0.1, 0, 0).applyMatrix4(fore.matrixWorld).applyMatrix4(inv()).applyMatrix4(splatInverse);

	root.position.set(-5, 2, 7);
	const rest = run();
	near([...rest.positions], [0, 0, 0, 0, 0, 0]);
	near([Math.abs(rest.quats[3]), Math.abs(rest.quats[7])], [1, 1]);

	upper.rotation.z = 0.9;
	fore.rotation.y = -0.5;
	const { quats, positions } = run();
	const moved = payload.clone().applyQuaternion(new Quaternion().fromArray(quats, 4)).add(new Vector3().fromArray(positions, 3));
	const expected = new Vector3(0.1, 0, 0).applyMatrix4(fore.matrixWorld).applyMatrix4(inv()).applyMatrix4(splatInverse);
	near(moved.toArray(), expected.toArray());
	assert.ok(moved.distanceTo(payload) > 0.1);
});

test('weights are cut to the four heaviest bones and sum to 255', () => {
	const joints = new Uint8Array(4), weights = new Uint8Array(4);
	quantizeTop4(new Map([[3, 0.1], [7, 0.4], [1, 0.05], [9, 0.3], [2, 0.15]]), joints, weights, 0);
	assert.deepEqual([...joints], [7, 9, 2, 3]);
	assert.equal(weights.reduce((s, w) => s + w), 255);
	quantizeTop4(new Map([[5, 2]]), joints, weights, 0);
	assert.deepEqual([[...joints], [...weights]], [[5, 5, 5, 5], [255, 0, 0, 0]]);
	assert.throws(() => quantizeTop4(new Map([[0, 0]]), joints, weights, 0), /no positive bone weight/);
});

test('a splat budget keeps the most visible splats in file order', () => {
	// opacity times area: 0.9, 0.1, 1.0, 0.1, 0.8
	assert.deepEqual([...selectSplatsByImportance(Float32Array.of(0.9, 0.1, 0.5, 1, 0.2), Float32Array.of(1, 1, 2, 0.1, 4), 3)], [0, 2, 4]);
	assert.deepEqual([...selectSplatsByImportance(new Float32Array(3), new Float32Array(3), 10)], [0, 1, 2]);
});
