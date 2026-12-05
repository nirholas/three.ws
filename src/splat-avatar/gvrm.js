// Clean-room reader for .gvrm splat avatars (the container format of the MIT
// gaussian-vrm project) and its conversion into the three.ws canonical
// splat-avatar GLB (format.js).
//
// Written from the format's observable behaviour, not copied: a .gvrm is a zip
// of three entries.
//   model.vrm  a VRM GLB, the template body the splats were fitted to
//   model.ply  a standard 3D Gaussian Splatting PLY
//   data.json  modelScale, boneOperations (the capture pose), gsPosition and
//              gsQuaternion (the splat placement), and per splat: the body
//              vertex it rides on (splatVertexIndices), a nearest bone used
//              only to cull floaters (splatBoneIndices) and its offset from
//              that vertex (splatRelativePoses; older files call it
//              relativePoses).
//
// The capture pose is replayed straight from the glTF node graph, with the VRM
// humanoid's normalized-bone convention (a normalized rotation r on a bone
// whose raw parent has rest world rotation P and whose rest local rotation is
// L becomes the raw local rotation P^-1 r P L). No three-vrm instance, no
// GLTFLoader and no textures are involved, so the conversion runs the same in
// the browser, in Node and in tests.
//
// Where a splat is drawn: the reference viewer ignores the PLY's own centres
// and draws each splat at M * (v_posed + offset) in its scene, where M is the
// template's scene transform (ground offset, model scale, the VRM 0 half-turn),
// while each splat's orientation and shape stay in the frame of the splat
// placement G. So the converter writes inverse(G) * M * (v_posed + offset) as
// the payload centre and records splatMatrix = inverse(M) * G.
//
// The output is a plain canonical glTF, not a VRM: every VRM extension is
// dropped and the VRM 0 half-turn is baked into the scene's root nodes (with
// the same turn applied to restMatrices and splatMatrix). A VRM runtime drives
// its raw bones from a normalized humanoid every frame, which would overwrite
// the canonical animation clips the viewer plays on the rig.
//
// The stored PLY centres still have to agree with that to within a few
// centimetres (measured on the public samples: median 4.5 cm, mostly a constant
// offset left by the capture tool). A file whose centres land further away was
// fitted to a different template, and is rejected rather than shown broken.

import { strFromU8, unzipSync } from 'fflate';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { readGlb, writeGlb, writeSplatAvatarGlb, SPLAT_MIME_PLY } from './format.js';
import { quantizeTop4 } from './binding.js';

export { isGvrmUrl } from './detect.js';

const ENTRIES = ['model.vrm', 'model.ply', 'data.json'];
// Splats further than this (metres) from the vertex they ride on are capture
// floaters. The head gets more room for hair; the feet less, because floor
// splats gather under them. Same thresholds as the reference viewer.
export const FLOATER_LIMITS = Object.freeze({ default: 0.2, head: 0.3, foot: 0.1 });
// Median distance (as a fraction of body height) allowed between the stored
// PLY centres and the vertex-plus-offset centres before the template is
// judged not to belong to the splats. The public samples sit near 0.028.
const MAX_MEDIAN_RESIDUAL = 0.08;

/** Cheap check: a zip whose local file headers include model.vrm, model.ply and data.json. */
export function isGvrm(bytes) {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (u8.length < 4 || u8[0] !== 0x50 || u8[1] !== 0x4b || u8[2] !== 0x03 || u8[3] !== 0x04) return false;
	try {
		const names = new Set();
		unzipSync(u8, { filter: (f) => { names.add(f.name); return false; } });
		return ENTRIES.every((n) => names.has(n));
	} catch {
		return false;
	}
}

/**
 * Unpack a .gvrm.
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {{ vrm: Uint8Array, ply: Uint8Array, data: object }}
 */
export function readGvrm(bytes) {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let files;
	try {
		files = unzipSync(u8, { filter: (f) => ENTRIES.includes(f.name) });
	} catch (err) {
		throw new Error(`gvrm: not a readable zip (${err.message})`);
	}
	for (const name of ENTRIES) if (!files[name]) throw new Error(`gvrm: the archive has no ${name}`);
	let data;
	try {
		data = JSON.parse(strFromU8(files['data.json']));
	} catch (err) {
		throw new Error(`gvrm: data.json does not parse (${err.message})`);
	}
	if (data.splatRelativePoses == null && data.relativePoses != null) data.splatRelativePoses = data.relativePoses;
	for (const key of ['boneOperations', 'gsPosition', 'gsQuaternion', 'splatVertexIndices', 'splatBoneIndices', 'splatRelativePoses']) {
		if (!Array.isArray(data[key])) throw new Error(`gvrm: data.json has no ${key} array`);
	}
	const n = data.splatVertexIndices.length;
	if (data.splatBoneIndices.length !== n || data.splatRelativePoses.length !== n * 3) {
		throw new Error('gvrm: data.json per-splat arrays disagree in length');
	}
	if (!(data.modelScale > 0)) data.modelScale = 1;
	return { vrm: files['model.vrm'], ply: files['model.ply'], data };
}

const PLY_TYPES = {
	char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1],
	short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2],
	int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4],
	float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8],
};

/**
 * Parse a binary little-endian PLY header whose first element is `vertex`.
 * @returns {{ count: number, stride: number, dataOffset: number, headerText: string,
 *   props: Map<string, {offset: number, getter: string}> }}
 */
export function parsePlyHeader(u8) {
	const probe = new TextDecoder().decode(u8.subarray(0, Math.min(u8.length, 64 * 1024)));
	const endIdx = probe.indexOf('end_header');
	if (!probe.startsWith('ply') || endIdx < 0) throw new Error('gvrm: model.ply has no PLY header');
	const nl = probe.indexOf('\n', endIdx);
	const headerText = probe.slice(0, nl + 1);
	const dataOffset = new TextEncoder().encode(headerText).length;
	const lines = headerText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (!lines.includes('format binary_little_endian 1.0')) throw new Error('gvrm: model.ply must be binary little-endian');
	let count = -1;
	let inVertex = false;
	let stride = 0;
	const props = new Map();
	for (const line of lines) {
		const parts = line.split(/\s+/);
		if (parts[0] === 'element') {
			if (count >= 0 && parts[1] !== 'vertex') break;
			inVertex = parts[1] === 'vertex';
			if (inVertex) count = Number(parts[2]);
		} else if (parts[0] === 'property' && inVertex) {
			if (parts[1] === 'list') throw new Error('gvrm: list properties are not supported in the vertex element');
			const t = PLY_TYPES[parts[1]];
			if (!t) throw new Error(`gvrm: unknown PLY property type ${parts[1]}`);
			props.set(parts[2], { offset: stride, getter: t[0] });
			stride += t[1];
		}
	}
	if (!(count > 0)) throw new Error('gvrm: model.ply has no vertices');
	for (const p of ['x', 'y', 'z']) if (!props.has(p)) throw new Error(`gvrm: model.ply has no ${p} property`);
	if (dataOffset + count * stride > u8.length) throw new Error('gvrm: model.ply is truncated');
	return { count, stride, dataOffset, headerText, props };
}

/** Read the splat centres from a 3DGS PLY. */
export function readPlyCenters(u8, header = parsePlyHeader(u8)) {
	const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
	const out = new Float32Array(header.count * 3);
	const px = header.props.get('x'), py = header.props.get('y'), pz = header.props.get('z');
	for (let i = 0; i < header.count; i++) {
		const base = header.dataOffset + i * header.stride;
		out[i * 3] = view[px.getter](base + px.offset, true);
		out[i * 3 + 1] = view[py.getter](base + py.offset, true);
		out[i * 3 + 2] = view[pz.getter](base + pz.offset, true);
	}
	return out;
}

/**
 * Write a PLY that keeps only the listed vertex rows (header count rewritten).
 * With `centers` (xyz per original row) the kept rows get those positions.
 */
export function filterPlyRows(u8, keep, header = parsePlyHeader(u8), centers = null) {
	const text = header.headerText.replace(/element\s+vertex\s+\d+/, `element vertex ${keep.length}`);
	const head = new TextEncoder().encode(text);
	const out = new Uint8Array(head.length + keep.length * header.stride);
	out.set(head, 0);
	for (let k = 0; k < keep.length; k++) {
		const src = header.dataOffset + keep[k] * header.stride;
		out.set(u8.subarray(src, src + header.stride), head.length + k * header.stride);
	}
	if (centers) {
		const view = new DataView(out.buffer);
		const axes = ['x', 'y', 'z'].map((a) => header.props.get(a));
		if (axes.some((p) => p.getter !== 'getFloat32')) throw new Error('gvrm: model.ply positions must be float32 to be re-placed');
		for (let k = 0; k < keep.length; k++) {
			const row = head.length + k * header.stride;
			for (let c = 0; c < 3; c++) view.setFloat32(row + axes[c].offset, centers[keep[k] * 3 + c], true);
		}
	}
	return out;
}

// ---------------------------------------------------------------- glTF access

const COMPONENT = {
	5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2],
	5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4],
};
const NORMALIZE = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Read a glTF accessor out of a GLB BIN chunk into a tightly packed typed array (normalized ints become floats). */
export function readGltfAccessor(json, bin, index) {
	const acc = json.accessors?.[index];
	if (!acc) throw new Error(`gvrm: accessor ${index} does not exist`);
	if (acc.sparse) throw new Error('gvrm: sparse accessors are not supported');
	const [Type, bytes] = COMPONENT[acc.componentType] || [];
	if (!Type) throw new Error(`gvrm: component type ${acc.componentType} is not supported`);
	const size = SIZE[acc.type];
	const bv = json.bufferViews[acc.bufferView];
	const stride = bv.byteStride || size * bytes;
	const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
	const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
	const getter = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[acc.componentType];
	const norm = acc.normalized ? NORMALIZE[acc.componentType] : 0;
	const out = norm ? new Float32Array(acc.count * size) : new Type(acc.count * size);
	for (let i = 0; i < acc.count; i++) {
		for (let c = 0; c < size; c++) {
			const v = view[getter](base + i * stride + c * bytes, true);
			out[i * size + c] = norm ? Math.max(v / norm, -1) : v;
		}
	}
	return out;
}

function localMatrices(json) {
	return json.nodes.map((n) => {
		if (n.matrix) return new Matrix4().fromArray(n.matrix);
		return new Matrix4().compose(
			new Vector3().fromArray(n.translation || [0, 0, 0]),
			new Quaternion().fromArray(n.rotation || [0, 0, 0, 1]),
			new Vector3().fromArray(n.scale || [1, 1, 1]),
		);
	});
}

function parentsOf(json) {
	const parent = new Array(json.nodes.length).fill(-1);
	json.nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));
	return parent;
}

function worldMatrices(json, locals, parent) {
	const world = new Array(locals.length);
	const visit = (i) => {
		if (world[i]) return world[i];
		world[i] = parent[i] < 0 ? locals[i].clone() : visit(parent[i]).clone().multiply(locals[i]);
		return world[i];
	};
	for (let i = 0; i < locals.length; i++) visit(i);
	return world;
}

/**
 * A copy of a VRM's glTF JSON with every VRM extension removed (root, nodes,
 * materials, extensionsUsed/Required) and the template's materials replaced
 * by one neutral proxy material. With halfTurn, the VRM 0 convention of
 * facing -Z is turned to the +Z every other avatar uses by rotating each scene
 * root node half a turn about Y, which leaves joint-local transforms and
 * inverse bind matrices untouched.
 */
export function plainGltfFromVrm(json, halfTurn = false) {
	const out = structuredClone(json);
	const isVrmKey = (k) => /^VRM/.test(k);
	const strip = (obj) => {
		if (!obj?.extensions) return;
		for (const k of Object.keys(obj.extensions)) if (isVrmKey(k)) delete obj.extensions[k];
		if (!Object.keys(obj.extensions).length) delete obj.extensions;
	};
	strip(out);
	for (const node of out.nodes || []) strip(node);
	for (const material of out.materials || []) strip(material);
	for (const key of ['extensionsUsed', 'extensionsRequired']) {
		if (!out[key]) continue;
		out[key] = out[key].filter((k) => !isVrmKey(k));
		if (!out[key].length) delete out[key];
	}
	// The template body is only a proxy (shadows, picking, and the fallback
	// when splats cannot render): one neutral clay material, no template textures.
	out.materials = [{ name: 'splat_avatar_proxy', pbrMetallicRoughness: { baseColorFactor: [0.62, 0.6, 0.58, 1], metallicFactor: 0, roughnessFactor: 0.85 } }];
	for (const mesh of out.meshes || []) for (const prim of mesh.primitives) prim.material = 0;
	delete out.textures;
	delete out.images;
	delete out.samplers;
	for (const key of ['extensionsUsed', 'extensionsRequired']) {
		if (!out[key]) continue;
		out[key] = out[key].filter((k) => k !== 'KHR_texture_transform' && k !== 'KHR_materials_unlit');
		if (!out[key].length) delete out[key];
	}
	if (halfTurn) {
		const turn = new Matrix4().makeRotationY(Math.PI);
		const m = new Matrix4();
		const t = new Vector3();
		const q = new Quaternion();
		const sc = new Vector3();
		for (const index of out.scenes?.[out.scene ?? 0]?.nodes || []) {
			const node = out.nodes[index];
			if (node.matrix) m.fromArray(node.matrix);
			else m.compose(t.fromArray(node.translation || [0, 0, 0]), q.fromArray(node.rotation || [0, 0, 0, 1]), sc.fromArray(node.scale || [1, 1, 1]));
			m.premultiply(turn).decompose(t, q, sc);
			delete node.matrix;
			node.translation = t.toArray();
			node.rotation = q.toArray();
			node.scale = sc.toArray();
		}
	}
	return out;
}

/** Map VRM humanoid bone names (VRM 0.x array or VRM 1.0 object form) to node indices. */
export function vrmHumanBones(json) {
	const map = new Map();
	const v0 = json.extensions?.VRM?.humanoid?.humanBones;
	if (Array.isArray(v0)) for (const hb of v0) if (Number.isInteger(hb.node)) map.set(hb.bone, hb.node);
	const v1 = json.extensions?.VRMC_vrm?.humanoid?.humanBones;
	if (v1 && typeof v1 === 'object') for (const [name, hb] of Object.entries(v1)) if (Number.isInteger(hb?.node)) map.set(name, hb.node);
	return map;
}

/**
 * Pose the template with gaussian-vrm boneOperations: positions add to the raw
 * bone, rotations (degrees, XYZ) are normalized-bone rotations, scale replaces
 * the raw scale. The hips' position always comes from the normalized rig, so
 * a position on hips is ignored, as in the reference viewer.
 *
 * @returns {{ restWorld: Matrix4[], poseWorld: Matrix4[], parent: number[] }}
 */
export function poseFromBoneOperations(json, boneOperations) {
	const parent = parentsOf(json);
	const restLocal = localMatrices(json);
	const restWorld = worldMatrices(json, restLocal, parent);
	const humanBones = vrmHumanBones(json);
	const poseLocal = restLocal.map((m) => m.clone());
	const t = new Vector3(), q = new Quaternion(), s = new Vector3();
	const pq = new Quaternion(), tmp = new Vector3(), tmp2 = new Vector3();
	for (const op of boneOperations) {
		const node = humanBones.get(op.boneName);
		if (node == null) throw new Error(`gvrm: boneOperations names "${op.boneName}", which the template does not map`);
		poseLocal[node].decompose(t, q, s);
		if (op.position && op.boneName !== 'hips') t.add(new Vector3(op.position.x || 0, op.position.y || 0, op.position.z || 0));
		if (op.rotation) {
			const r = new Quaternion().setFromEuler(new Euler(
				((op.rotation.x || 0) * Math.PI) / 180, ((op.rotation.y || 0) * Math.PI) / 180, ((op.rotation.z || 0) * Math.PI) / 180, 'XYZ'));
			if (parent[node] >= 0) restWorld[parent[node]].decompose(tmp, pq, tmp2);
			else pq.identity();
			restLocal[node].decompose(tmp, q, tmp2);
			q.premultiply(pq).premultiply(r).premultiply(pq.clone().invert());
		}
		if (op.scale) s.set(op.scale.x, op.scale.y, op.scale.z);
		poseLocal[node].compose(t, q, s);
	}
	return { restWorld, poseWorld: worldMatrices(json, poseLocal, parent), parent };
}

/** Vertex order after removing vertices no triangle references (order preserving). */
export function compactVertexOrder(indices, vertexCount) {
	const used = new Uint8Array(vertexCount);
	for (let i = 0; i < indices.length; i++) used[indices[i]] = 1;
	const order = [];
	for (let i = 0; i < vertexCount; i++) if (used[i]) order.push(i);
	return order;
}

/** Linear-blend-skinned positions of one primitive in glTF scene space. */
export function skinnedPositions(json, bin, nodeIndex, worlds) {
	const node = json.nodes[nodeIndex];
	const prim = json.meshes[node.mesh].primitives[0];
	const skin = json.skins[node.skin];
	const pos = readGltfAccessor(json, bin, prim.attributes.POSITION);
	const joints = readGltfAccessor(json, bin, prim.attributes.JOINTS_0);
	const weights = readGltfAccessor(json, bin, prim.attributes.WEIGHTS_0);
	const ibm = skin.inverseBindMatrices != null ? readGltfAccessor(json, bin, skin.inverseBindMatrices) : null;
	const jointMats = skin.joints.map((j, k) => {
		const m = worlds[j].clone();
		if (ibm) m.multiply(new Matrix4().fromArray(ibm, k * 16));
		return m;
	});
	const n = pos.length / 3;
	const out = new Float32Array(n * 3);
	const v = new Vector3(), acc = new Vector3(), tv = new Vector3();
	for (let i = 0; i < n; i++) {
		v.fromArray(pos, i * 3);
		acc.set(0, 0, 0);
		let wsum = 0;
		for (let k = 0; k < 4; k++) {
			const w = weights[i * 4 + k];
			if (!(w > 0)) continue;
			acc.addScaledVector(tv.copy(v).applyMatrix4(jointMats[joints[i * 4 + k]]), w);
			wsum += w;
		}
		if (wsum > 0) acc.multiplyScalar(1 / wsum);
		out[i * 3] = acc.x; out[i * 3 + 1] = acc.y; out[i * 3 + 2] = acc.z;
	}
	return { positions: out, joints, weights, skinIndex: node.skin };
}

// Joint order three-vrm's removeUnnecessaryJoints produces for a skinned
// primitive (first appearance over every skin-index component), plus the
// head-top bone the reference viewer appends. splatBoneIndices index into it.
function prunedJointNames(json, joints, order, skinIndex) {
	const names = [];
	const seen = new Set();
	for (const vi of order) {
		for (let k = 0; k < 4; k++) {
			const j = joints[vi * 4 + k];
			if (seen.has(j)) continue;
			seen.add(j);
			names.push(json.nodes[json.skins[skinIndex].joints[j]].name || '');
		}
	}
	names.push('J_Bip_C_HeadTop_End');
	return names;
}

function floaterLimit(boneName) {
	if (/head/i.test(boneName)) return FLOATER_LIMITS.head;
	if (/foot/i.test(boneName)) return FLOATER_LIMITS.foot;
	return FLOATER_LIMITS.default;
}

/**
 * Convert a .gvrm into the canonical splat-avatar GLB.
 *
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {object} [opts]
 * @param {{name?: string, licence?: string, url?: string}} [opts.source]
 * @param {boolean} [opts.removeFloaters=true]
 * @returns {{ glb: ArrayBuffer, report: { splats: number, kept: number, floaters: number,
 *   medianResidual: number, p95Residual: number, height: number, bodyNode: string } }}
 */
export function convertGvrmToSplatAvatar(bytes, { source = null, removeFloaters = true } = {}) {
	const { vrm, ply, data } = readGvrm(bytes);
	const { json, bin } = readGlb(vrm);
	if (!bin) throw new Error('gvrm: model.vrm has no BIN chunk');
	const header = parsePlyHeader(ply);
	const n = data.splatVertexIndices.length;
	if (header.count !== n) throw new Error(`gvrm: model.ply has ${header.count} splats but data.json describes ${n}`);
	const centers = readPlyCenters(ply, header);
	const { poseWorld } = poseFromBoneOperations(json, data.boneOperations);

	// Ground offset: half the rest-pose height of every triangle-referenced vertex.
	let minY = Infinity, maxY = -Infinity;
	const sceneRoots = json.scenes[json.scene || 0].nodes;
	const meshNodes = sceneRoots.filter((i) => json.nodes[i].mesh != null);
	for (const i of meshNodes) {
		for (const prim of json.meshes[json.nodes[i].mesh].primitives) {
			const p = readGltfAccessor(json, bin, prim.attributes.POSITION);
			const idx = readGltfAccessor(json, bin, prim.indices);
			for (const vi of compactVertexOrder(idx, p.length / 3)) {
				const y = p[vi * 3 + 1];
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
	}
	const height = maxY - minY;
	const scale = data.modelScale;
	const isVrm0 = !!json.extensions?.VRM;
	const sceneM = new Matrix4().compose(
		new Vector3(0, -height * 0.5 * scale, 0),
		isVrm0 ? new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI) : new Quaternion(),
		new Vector3(scale, scale, scale),
	);
	const G = new Matrix4().compose(
		new Vector3().fromArray(data.gsPosition),
		new Quaternion().fromArray(data.gsQuaternion),
		new Vector3(1, 1, 1),
	);
	const toPly = G.clone().invert().multiply(sceneM);

	// The body the splats ride on: the single-primitive skinned mesh whose
	// posed vertices reproduce the PLY. Candidates are tried in scene order.
	const maxVertex = data.splatVertexIndices.reduce((m, v) => (v > m ? v : m), 0);
	let best = null;
	for (const nodeIndex of meshNodes) {
		const node = json.nodes[nodeIndex];
		const mesh = json.meshes[node.mesh];
		if (node.skin == null || mesh.primitives.length !== 1) continue;
		const prim = mesh.primitives[0];
		const vcount = json.accessors[prim.attributes.POSITION].count;
		const order = compactVertexOrder(readGltfAccessor(json, bin, prim.indices), vcount);
		if (order.length <= maxVertex) continue;
		const skinned = skinnedPositions(json, bin, nodeIndex, poseWorld);
		const residual = new Float32Array(n);
		const placed = new Float32Array(n * 3);
		const v = new Vector3();
		for (let i = 0; i < n; i++) {
			const vi = order[data.splatVertexIndices[i]];
			v.set(
				skinned.positions[vi * 3] + data.splatRelativePoses[i * 3],
				skinned.positions[vi * 3 + 1] + data.splatRelativePoses[i * 3 + 1],
				skinned.positions[vi * 3 + 2] + data.splatRelativePoses[i * 3 + 2],
			).applyMatrix4(toPly);
			placed[i * 3] = v.x; placed[i * 3 + 1] = v.y; placed[i * 3 + 2] = v.z;
			residual[i] = Math.hypot(v.x - centers[i * 3], v.y - centers[i * 3 + 1], v.z - centers[i * 3 + 2]);
		}
		const sorted = Float32Array.from(residual).sort();
		const median = sorted[n >> 1];
		if (!best || median < best.median) best = { nodeIndex, order, skinned, placed, median, p95: sorted[Math.floor(n * 0.95)] };
	}
	if (!best) throw new Error('gvrm: the template has no skinned body that the splat vertex indices fit');
	if (!(best.median <= MAX_MEDIAN_RESIDUAL * height * scale)) {
		throw new Error(`gvrm: the splats do not sit on the template body (median ${best.median.toFixed(3)} m away); the file was fitted to a different model`);
	}

	const boneNames = prunedJointNames(json, best.skinned.joints, best.order, best.skinned.skinIndex);
	const keep = [];
	for (let i = 0; i < n; i++) {
		const d = Math.hypot(data.splatRelativePoses[i * 3], data.splatRelativePoses[i * 3 + 1], data.splatRelativePoses[i * 3 + 2]);
		const bone = boneNames[data.splatBoneIndices[i]] || '';
		if (!removeFloaters || d <= floaterLimit(bone)) keep.push(i);
	}

	const joints = new Uint8Array(keep.length * 4);
	const weights = new Uint8Array(keep.length * 4);
	const map = new Map();
	for (let k = 0; k < keep.length; k++) {
		const vi = best.order[data.splatVertexIndices[keep[k]]];
		map.clear();
		for (let c = 0; c < 4; c++) {
			const w = best.skinned.weights[vi * 4 + c];
			if (w > 0) {
				const j = best.skinned.joints[vi * 4 + c];
				map.set(j, (map.get(j) || 0) + w);
			}
		}
		quantizeTop4(map, joints, weights, k * 4);
	}

	const turn = isVrm0 ? new Matrix4().makeRotationY(Math.PI) : new Matrix4();
	const skinJoints = json.skins[best.skinned.skinIndex].joints;
	const restMatrices = new Float32Array(skinJoints.length * 16);
	const rest = new Matrix4();
	skinJoints.forEach((nodeIdx, k) => restMatrices.set(rest.multiplyMatrices(turn, poseWorld[nodeIdx]).elements, k * 16));
	const splatMatrix = turn.clone().multiply(sceneM.clone().invert()).multiply(G).elements;

	const glb = writeSplatAvatarGlb({
		glb: writeGlb(plainGltfFromVrm(json, isVrm0), bin),
		splatBytes: filterPlyRows(ply, keep, header, best.placed),
		splatMimeType: SPLAT_MIME_PLY,
		joints,
		weights,
		restMatrices,
		splatMatrix,
		skin: best.skinned.skinIndex,
		binding: { style: 'bone4', source: 'gvrm-vertex' },
		source,
	});
	return {
		glb,
		report: {
			splats: n,
			kept: keep.length,
			floaters: n - keep.length,
			medianResidual: best.median,
			p95Residual: best.p95,
			height: height * scale,
			bodyNode: json.nodes[best.nodeIndex].name || String(best.nodeIndex),
		},
	};
}
