// The canonical template body the scan is fitted to: public/avatars/parametric-base.glb
// (CC0 MakeHuman topology via Anny, mixamorig skeleton, A-pose, faces +Z, feet on
// y = 0, every joint's rest rotation identity). Only the Body mesh is kept; the
// eyes, teeth and tongue are interior parts that a splat shell never shows.

import { readGlb } from '../format.js';

export const TEMPLATE_URL = '/avatars/parametric-base.glb';

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

/** Read a glTF accessor into a tightly packed typed array (honours byteStride and normalized ints). */
export function readAccessor(json, bin, index) {
	const acc = json.accessors[index];
	const view = json.bufferViews[acc.bufferView];
	const n = COMPONENTS[acc.type];
	const Ctor = ARRAYS[acc.componentType];
	const elem = Ctor.BYTES_PER_ELEMENT;
	const stride = view.byteStride || n * elem;
	const base = bin.byteOffset + (view.byteOffset || 0) + (acc.byteOffset || 0);
	const out = new (acc.normalized ? Float32Array : Ctor)(acc.count * n);
	const dv = new DataView(bin.buffer);
	const get = {
		5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true),
		5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true),
	}[acc.componentType];
	const norm = acc.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[acc.componentType] : 1;
	for (let i = 0; i < acc.count; i++) {
		for (let c = 0; c < n; c++) out[i * n + c] = get(base + i * stride + c * elem) / norm;
	}
	return out;
}

/**
 * Parse the template GLB.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {{
 *   names: string[], parent: number[], offsets: number[][], world: number[][], children: number[][],
 *   positions: Float32Array, normals: Float32Array, index: Uint32Array, skinJoints: Uint8Array, skinWeights: Float32Array,
 *   height: number, byName: Record<string, number>
 * }} joints in skin order; offsets are rest local translations, world the rest world positions
 */
export function parseTemplate(bytes) {
	const { json, bin } = readGlb(bytes);
	const skin = json.skins?.[0];
	if (!skin) throw new Error('template: no skin');
	const skinned = json.nodes.map((n, i) => (n.skin === 0 && n.mesh != null ? i : -1)).filter((i) => i >= 0);
	const bodyNode = skinned.find((i) => json.meshes[json.nodes[i].mesh].name === 'Body') ?? skinned[0] ?? -1;
	if (bodyNode < 0) throw new Error('template: no skinned body mesh');
	const prim = json.meshes[json.nodes[bodyNode].mesh].primitives[0];

	const nodeToJoint = new Map(skin.joints.map((ni, k) => [ni, k]));
	const nodeParent = new Map();
	json.nodes.forEach((n, i) => (n.children || []).forEach((c) => nodeParent.set(c, i)));
	const names = skin.joints.map((ni) => json.nodes[ni].name);
	const parent = skin.joints.map((ni) => (nodeToJoint.has(nodeParent.get(ni)) ? nodeToJoint.get(nodeParent.get(ni)) : -1));
	const offsets = skin.joints.map((ni) => {
		const n = json.nodes[ni];
		if (n.rotation && Math.abs(Math.abs(n.rotation[3]) - 1) > 1e-6) throw new Error(`template: joint ${n.name} has a rest rotation; the fit expects identity rest rotations`);
		return (n.translation || [0, 0, 0]).slice();
	});
	// Rest world positions: the joint's ancestors outside the skin contribute too (the scene root).
	const nodeWorld = (ni) => {
		let p = (json.nodes[ni].translation || [0, 0, 0]).slice();
		let cur = nodeParent.get(ni);
		while (cur != null) {
			const t = json.nodes[cur].translation || [0, 0, 0];
			p = [p[0] + t[0], p[1] + t[1], p[2] + t[2]];
			cur = nodeParent.get(cur);
		}
		return p;
	};
	const world = skin.joints.map(nodeWorld);
	const children = names.map(() => []);
	parent.forEach((p, k) => { if (p >= 0) children[p].push(k); });

	const positions = readAccessor(json, bin, prim.attributes.POSITION);
	const normals = readAccessor(json, bin, prim.attributes.NORMAL);
	const rawIndex = readAccessor(json, bin, prim.indices);
	const index = rawIndex instanceof Uint32Array ? rawIndex : Uint32Array.from(rawIndex);
	const rawJoints = readAccessor(json, bin, prim.attributes.JOINTS_0);
	const skinWeights = readAccessor(json, bin, prim.attributes.WEIGHTS_0);
	const skinJoints = Uint8Array.from(rawJoints);
	let minY = Infinity, maxY = -Infinity;
	for (let i = 1; i < positions.length; i += 3) { if (positions[i] < minY) minY = positions[i]; if (positions[i] > maxY) maxY = positions[i]; }
	const byName = Object.fromEntries(names.map((n, k) => [n.replace(/^mixamorig:/, ''), k]));
	return { names, parent, offsets, world, children, positions, normals, index, skinJoints, skinWeights, height: maxY - minY, byName };
}

/** Fetch and parse the template (browser). */
export async function loadTemplate(url = TEMPLATE_URL) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`template: ${url} returned ${res.status}`);
	return parseTemplate(new Uint8Array(await res.arrayBuffer()));
}
