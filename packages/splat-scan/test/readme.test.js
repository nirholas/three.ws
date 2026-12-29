// Runs the README's mesh-to-splats script as printed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseSplatAvatarGlb, readPlyCenters } from '../src/index.js';
import { computeBoneSkinTransforms } from '../src/binding.js';
import { readGlb, writeGlb } from '../src/format.js';
import { bodyGlb } from './helpers/body.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = readFileSync(join(root, 'README.md'), 'utf8').match(/```js\n(import \{ readFile, writeFile \}[^]*?)```/)[1];

/** The test body as Blender and Mixamo export one: in centimetres and Z-up, below a node that undoes both. */
function underArmature() {
	const { json, bin } = readGlb(bodyGlb());
	const node = new Matrix4().compose(new Vector3(), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2), new Vector3(0.01, 0.01, 0.01));
	const inverse = node.clone().invert();
	const floats = (accessor) => {
		const { byteOffset, byteLength } = json.bufferViews[json.accessors[accessor].bufferView];
		return new Float32Array(bin.buffer, bin.byteOffset + byteOffset, byteLength / 4);
	};
	const position = json.meshes[0].primitives[0].attributes.POSITION;
	const p = floats(position), v = new Vector3();
	for (let i = 0; i < p.length; i += 3) v.fromArray(p, i).applyMatrix4(inverse).toArray(p, i);
	for (const [key, pick] of [['min', Math.min], ['max', Math.max]]) json.accessors[position][key] = [0, 1, 2].map((a) => p.reduce((m, x, i) => (i % 3 === a ? pick(m, x) : m), p[a]));
	const { joints, inverseBindMatrices } = json.skins[0];
	// The node has no translation, so its inverse also converts offsets.
	for (const j of joints) json.nodes[j].translation = v.fromArray(json.nodes[j].translation).applyMatrix4(inverse).toArray();
	const ibm = floats(inverseBindMatrices);
	for (let k = 12; k < ibm.length; k += 16) v.fromArray(ibm, k).applyMatrix4(inverse).toArray(ibm, k);
	Object.assign(json.nodes[0], { name: 'Armature', matrix: node.toArray() });
	return writeGlb(json, bin);
}

for (const [what, input] of [['a plain body', bodyGlb], ['a body below a scaled and turned armature node', underArmature]]) {
	test(`mesh to splats: ${what} stands where it was made`, async () => {
		const dir = mkdtempSync(join(tmpdir(), 'splat-scan-'));
		let out;
		try {
			writeFileSync(join(dir, 'in.glb'), new Uint8Array(input()));
			// Node leaves the script's own name out of argv with --eval.
			execFileSync(process.execPath, ['--input-type=module', '--eval', script, '--', 'mesh-to-splats.mjs', join(dir, 'in.glb'), join(dir, 'out.glb')], { cwd: root });
			out = new Uint8Array(readFileSync(join(dir, 'out.glb')));
		} finally {
			rmSync(dir, { recursive: true });
		}
		const { json, splatBytes, restMatrices } = parseSplatAvatarGlb(out);
		const { positions: centers, count } = readPlyCenters(splatBytes);
		assert.equal(count, 100_000);
		let top = 0;
		for (let i = 1; i < centers.length; i += 3) top = Math.max(top, centers[i]);
		assert.ok(Math.abs(top - 1.76) < 0.02, `head at y = ${top}`);

		// What the player does with the file before any bone moves.
		const { scene, parser } = await new GLTFLoader().parseAsync(out.buffer, '');
		scene.updateMatrixWorld(true);
		const bones = await Promise.all(json.skins[0].joints.map((n) => parser.getDependency('node', n)));
		const ibm = (await parser.getDependency('accessor', json.skins[0].inverseBindMatrices)).array;
		const restInverses = bones.map((_, j) => (restMatrices ? new Matrix4().fromArray(restMatrices, j * 16).invert() : new Matrix4().fromArray(ibm, j * 16)));
		const quats = new Float32Array(bones.length * 4), positions = new Float32Array(bones.length * 3), same = new Matrix4();
		computeBoneSkinTransforms({ bones, restInverses, rootInverse: same, splatMatrix: same, splatInverse: same, quats, positions });
		assert.ok(positions.every((v) => Math.abs(v) < 1e-4), 'no bone moves its splats');
		assert.ok(quats.every((v, i) => Math.abs(Math.abs(v) - (i % 4 === 3 ? 1 : 0)) < 1e-4), 'no bone turns its splats');
	});
}
