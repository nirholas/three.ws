import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { readPlyCenters, sampleSkinnedSurface, writeGaussianPly } from '../src/index.js';
import { SH_C0, quatFromZTo } from '../src/surface-splats.js';

// A 1 m x 0.2 m strip facing +Z whose joint 1 weighs x, so the weight of every splat is known.
function strip() {
	const xs = [0, 0.5, 1, 0, 0.5, 1];
	return {
		positions: Float32Array.from(xs.flatMap((x, i) => [x, i < 3 ? 0 : 0.2, 0])),
		normals: Float32Array.from(xs.flatMap(() => [0, 0, 1])),
		uvs: Float32Array.from(xs.flatMap((x, i) => [x, i < 3 ? 0 : 1])),
		index: Uint32Array.of(0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4),
		joints: Uint16Array.from(xs.flatMap(() => [0, 1, 0, 0])),
		weights: Float32Array.from(xs.flatMap((x) => [1 - x, x, 0, 0])),
	};
}

test('every splat carries the blend of its triangle', () => {
	const s = sampleSkinnedSurface({ parts: [strip()], count: 4000, seed: 7, discScale: 1 });
	assert.ok(Math.abs(s.area - 0.2) < 1e-6);
	assert.ok(Math.abs(s.sigma - Math.sqrt(0.2 / 4000)) < 1e-9);
	let left = 0;
	for (let i = 0; i < s.count; i++) {
		const x = s.centers[i * 3];
		if (x < 0.5) left++;
		let w = 0;
		for (let k = i * 4; k < i * 4 + 4; k++) if (s.joints[k] === 1) w += s.weights[k];
		assert.ok(Math.abs(w / 255 - x) <= 1 / 255 + 1e-6);
	}
	assert.ok(Math.abs(left / s.count - 0.5) < 0.03, 'splats spread by area');
});

test('a seed always gives the same splats', () => {
	const run = (seed) => [...sampleSkinnedSurface({ parts: [strip()], count: 200, seed }).centers];
	assert.deepEqual(run(11), run(11));
	assert.notDeepEqual(run(11), run(12));
});

test('colour is texture times factor, and hidden texels are redrawn', () => {
	const part = { ...strip(), color: [0.5, 1, 1, 1], sampleTexel: (u) => (u < 0.5 ? [0, 0, 0, 0] : [1, 0, 0, 1]), alphaCutoff: 0.5 };
	const s = sampleSkinnedSurface({ parts: [part], count: 500, opacity: 0.9 });
	for (let i = 0; i < s.count; i++) {
		assert.ok(s.centers[i * 3] >= 0.5 - 1e-6);
		assert.deepEqual([...s.colors.subarray(i * 4, i * 4 + 4)], [0.5, 0, 0, 0.9].map(Math.fround));
	}
});

test('surfaces that cannot be sampled are refused', () => {
	const run = (part, count = 10) => () => sampleSkinnedSurface({ parts: part ? [{ ...strip(), ...part }] : [], count });
	assert.throws(run(null), /no surface parts/);
	assert.throws(run({}, 1.5), /positive integer/);
	assert.throws(run({ positions: new Float32Array(18) }), /zero area/);
	assert.throws(run({ sampleTexel: () => [1, 1, 1, 0], alphaCutoff: 0.5 }), /alpha cutoff/);
	assert.throws(run({ joints: strip().joints.map((j) => j * 300) }), /uses joint 300/);
});

test('discs lie in the surface', () => {
	for (const n of [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0.3, -0.5, 0.81], [0, 0, -1], [-0.6, 0.8, 0]]) {
		const want = new Vector3(...n).normalize();
		const [w, x, y, z] = quatFromZTo(want.x, want.y, want.z);
		assert.ok(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(x, y, z, w)).distanceTo(want) < 1e-6);
	}
});

test('the PLY holds the same splats', () => {
	const s = sampleSkinnedSurface({ parts: [{ ...strip(), color: [0.2, 0.4, 0.9, 1] }], count: 300, thickness: 0.1 });
	const ply = writeGaussianPly(s);
	const { positions, opacities, header } = readPlyCenters(ply);
	assert.deepEqual(positions, s.centers);
	const view = new DataView(ply.buffer, header.dataOffset + 299 * header.stride);
	const f = (name) => view.getFloat32(header.properties.find((p) => p.name === name).offset, true);
	const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`);
	close(0.5 + SH_C0 * f('f_dc_2'), 0.9);
	close(opacities[299], 0.96);
	close(Math.exp(f('scale_0')), s.sigma);
	close(Math.exp(f('scale_2')), s.sigma * 0.1);
	close(f('rot_0'), 1);
});
