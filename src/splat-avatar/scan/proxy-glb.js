// Write the fitted proxy as a skinned GLB: the mixamorig skeleton in its bind
// pose (identity rotations, the fitted bone lengths), the Body mesh un-posed to
// that bind pose, and inverse bind matrices. format.js then appends the splat
// payload and the per-splat bindings to this same file.

import { writeGlb } from '../format.js';

const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;

/**
 * @param {object} p
 * @param {ReturnType<import('./template.js').parseTemplate>} p.tpl
 * @param {ReturnType<import('./skeleton-fit.js').fitSkeleton>} p.fit
 * @param {Float32Array} p.positions bind-pose vertices
 * @param {Float32Array} p.normals bind-pose normals
 * @param {string} [p.name]
 * @returns {ArrayBuffer}
 */
export function buildProxyGlb({ tpl, fit, positions, normals, name = 'SplatAvatar' }) {
	const numJoints = tpl.names.length;
	const vertexCount = positions.length / 3;
	const chunks = [];
	let byteLength = 0;
	const bufferViews = [];
	const accessors = [];
	const addView = (typed, target) => {
		const pad = (4 - (byteLength % 4)) % 4;
		if (pad) { chunks.push(new Uint8Array(pad)); byteLength += pad; }
		const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
		chunks.push(bytes);
		const view = { buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength };
		if (target) view.target = target;
		byteLength += bytes.byteLength;
		return bufferViews.push(view) - 1;
	};
	const addAccessor = (typed, componentType, type, count, extra = {}, target = undefined) =>
		accessors.push({ bufferView: addView(typed, target), componentType, count, type, ...extra }) - 1;

	let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < vertexCount; i++) for (let a = 0; a < 3; a++) {
		const v = positions[i * 3 + a];
		if (v < min[a]) min[a] = v;
		if (v > max[a]) max[a] = v;
	}
	const pos = addAccessor(positions, FLOAT, 'VEC3', vertexCount, { min, max }, 34962);
	const nrm = addAccessor(normals, FLOAT, 'VEC3', vertexCount, {}, 34962);
	const joints = addAccessor(Uint8Array.from(tpl.skinJoints), UNSIGNED_BYTE, 'VEC4', vertexCount, {}, 34962);
	const weights = addAccessor(Float32Array.from(tpl.skinWeights), FLOAT, 'VEC4', vertexCount, {}, 34962);
	const idxTyped = vertexCount <= 65535 ? Uint16Array.from(tpl.index) : Uint32Array.from(tpl.index);
	const indices = addAccessor(idxTyped, vertexCount <= 65535 ? UNSIGNED_SHORT : UNSIGNED_INT, 'SCALAR', tpl.index.length, {}, 34963);

	// Inverse bind matrices: bind rotations are identity, so each is a pure translation by -bindWorld.
	const ibm = new Float32Array(numJoints * 16);
	for (let j = 0; j < numJoints; j++) {
		const w = fit.bindWorld[j];
		ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1], j * 16);
	}
	const ibmAcc = addAccessor(ibm, FLOAT, 'MAT4', numJoints);

	// Nodes: 0 = scene root, 1..numJoints = joints (skin order), last = Body.
	const nodes = [{ name, children: [] }];
	tpl.names.forEach((jointName, j) => {
		const t = fit.bindLocal[j];
		nodes.push({ name: jointName, translation: [t[0], t[1], t[2]] });
	});
	tpl.parent.forEach((p, j) => {
		if (p < 0) nodes[0].children.push(j + 1);
		else (nodes[p + 1].children ||= []).push(j + 1);
	});
	const bodyNode = nodes.push({ name: 'Body', mesh: 0, skin: 0 }) - 1;
	nodes[0].children.push(bodyNode);

	const bin = new Uint8Array(byteLength + ((4 - (byteLength % 4)) % 4));
	let at = 0;
	for (const c of chunks) { bin.set(c, at); at += c.byteLength; }

	const json = {
		asset: { version: '2.0', generator: 'three.ws splat-avatar scan rig' },
		scene: 0,
		scenes: [{ name, nodes: [0] }],
		nodes,
		meshes: [{
			name: 'Body',
			primitives: [{ attributes: { POSITION: pos, NORMAL: nrm, JOINTS_0: joints, WEIGHTS_0: weights }, indices, material: 0 }],
		}],
		materials: [{ name: 'Proxy', pbrMetallicRoughness: { baseColorFactor: [0.72, 0.72, 0.74, 1], metallicFactor: 0, roughnessFactor: 0.9 } }],
		skins: [{ name: 'Armature', inverseBindMatrices: ibmAcc, joints: tpl.names.map((_, j) => j + 1), skeleton: tpl.parent.findIndex((p) => p < 0) + 1 }],
		accessors,
		bufferViews,
		buffers: [{ byteLength: bin.byteLength }],
	};
	return writeGlb(json, bin);
}
