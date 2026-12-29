// Reads the template body the scan is fitted to: a skinned GLB with a mixamorig
// skeleton, standing in an A-pose, facing +Z, feet on y = 0, every joint's rest
// rotation identity, the hips above all other joints. Of its meshes only the one named "Body" is used (or the
// first skinned one), because a splat shell never shows eyes, teeth or tongue.

import { readGlb } from '../format.js';

// Joints fitSkeleton cannot do without; the others are optional.
const REQUIRED = ['Hips', 'Neck', 'Head', ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot'].map((b) => s + b))];

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

/** Read a glTF accessor into a tightly packed typed array (honours byteStride and normalized ints). */
export function readAccessor(json, bin, index) {
	const acc = json.accessors?.[index];
	const view = json.bufferViews?.[acc?.bufferView];
	const n = COMPONENTS[acc?.type];
	const Ctor = ARRAYS[acc?.componentType];
	if (!view || !n || !Ctor || acc.sparse) throw new Error(`template: accessor ${index} is missing or not supported (compressed and sparse data are not)`);
	const elem = Ctor.BYTES_PER_ELEMENT;
	const stride = view.byteStride || n * elem;
	const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
	if (!(start >= 0) || !Number.isInteger(acc.count) || acc.count < 1 || start + (acc.count - 1) * stride + n * elem > bin.byteLength) {
		throw new Error(`template: accessor ${index} runs past the BIN chunk`);
	}
	const base = bin.byteOffset + start;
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
 *   positions: Float32Array, index: Uint32Array, skinJoints: Uint8Array, skinWeights: Float32Array,
 *   height: number, byName: Record<string, number>
 * }} joints in skin order; offsets are rest local translations, world the rest world positions
 */
export function parseTemplate(bytes) {
	const { json, bin } = readGlb(bytes);
	const skin = json.skins?.[0];
	if (!skin || !bin) throw new Error('template: no skin');
	if (skin.joints.length > 256) throw new Error(`template: ${skin.joints.length} joints; at most 256 are supported`);
	const skinned = json.nodes.map((n, i) => (n.skin === 0 && n.mesh != null ? i : -1)).filter((i) => i >= 0);
	const bodyNode = skinned.find((i) => json.meshes[json.nodes[i].mesh].name === 'Body') ?? skinned[0] ?? -1;
	if (bodyNode < 0) throw new Error('template: no skinned body mesh');
	const prim = json.meshes[json.nodes[bodyNode].mesh].primitives[0];

	const nodeToJoint = new Map(skin.joints.map((ni, k) => [ni, k]));
	const nodeParent = new Map();
	json.nodes.forEach((n, i) => (n.children || []).forEach((c) => nodeParent.set(c, i)));
	// Only translations are read below, so anything else on a joint or above it would be silently wrong.
	const checked = new Set();
	for (const joint of skin.joints) {
		const path = new Set();
		for (let ni = joint; ni != null && !checked.has(ni); ni = nodeParent.get(ni)) {
			const n = json.nodes[ni];
			if (!n || path.has(ni)) throw new Error('template: the node tree is broken');
			path.add(ni);
			if (n.matrix || (n.rotation && Math.abs(Math.abs(n.rotation[3]) - 1) > 1e-6) || n.scale?.some((v) => Math.abs(v - 1) > 1e-6)) {
				throw new Error(`template: node "${n.name}" has a rest rotation, scale or matrix; the fit expects translations only`);
			}
		}
		for (const ni of path) checked.add(ni);
	}
	const names = skin.joints.map((ni) => String(json.nodes[ni].name));
	const parent = skin.joints.map((ni) => (nodeToJoint.has(nodeParent.get(ni)) ? nodeToJoint.get(nodeParent.get(ni)) : -1));
	const offsets = skin.joints.map((ni) => (json.nodes[ni].translation || [0, 0, 0]).slice());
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
	const rawIndex = readAccessor(json, bin, prim.indices);
	const index = rawIndex instanceof Uint32Array ? rawIndex : Uint32Array.from(rawIndex);
	const rawJoints = readAccessor(json, bin, prim.attributes.JOINTS_0);
	const skinWeights = readAccessor(json, bin, prim.attributes.WEIGHTS_0);
	const skinJoints = Uint8Array.from(rawJoints);
	const vertices = positions.length / 3;
	if (rawJoints.length !== vertices * 4 || skinWeights.length !== vertices * 4) throw new Error('template: every vertex needs four joints and four weights');
	for (let i = 0; i < vertices; i++) {
		let sum = 0;
		for (let c = i * 4; c < i * 4 + 4; c++) {
			sum += skinWeights[c];
			if (rawJoints[c] >= names.length) throw new Error(`template: vertex ${i} names joint ${rawJoints[c]}, beyond the skin's ${names.length}`);
		}
		if (!(sum > 0)) throw new Error(`template: vertex ${i} has no skin weight`);
	}
	for (let i = 0; i < index.length; i++) if (index[i] >= vertices) throw new Error('template: the index names a vertex that does not exist');
	let minY = Infinity, maxY = -Infinity;
	for (let i = 1; i < positions.length; i += 3) { if (positions[i] < minY) minY = positions[i]; if (positions[i] > maxY) maxY = positions[i]; }
	const byName = Object.fromEntries(names.map((n, k) => [n.replace(/^mixamorig:/, ''), k]));
	const absent = REQUIRED.filter((n) => byName[n] == null);
	if (absent.length) throw new Error(`template: the skeleton has no ${absent.join(', ')}`);
	// The fit places a joint without a parent at the person's hips.
	const extra = names.filter((_, k) => parent[k] < 0 && k !== byName.Hips);
	if (extra.length) throw new Error(`template: Hips must be the only joint without a parent joint (found ${extra.join(', ')})`);
	return { names, parent, offsets, world, children, positions, index, skinJoints, skinWeights, height: maxY - minY, byName };
}

/** Fetch and parse the template. */
export async function loadTemplate(url, { timeoutMs = 60_000 } = {}) {
	let bytes;
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		if (!res.ok) throw new Error(`template: ${url} returned ${res.status}`);
		bytes = new Uint8Array(await res.arrayBuffer());
	} catch (err) {
		if (err?.name === 'TimeoutError') throw new Error(`template: ${url} did not load within ${timeoutMs / 1000} s`);
		throw err;
	}
	return parseTemplate(bytes);
}
