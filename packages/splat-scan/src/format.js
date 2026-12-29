// The splat-avatar container: one GLB that carries a skinned proxy body (the
// rig, its skin and a mesh) plus a Gaussian-splat payload and the per-splat bone
// bindings, under the root extension THREEWS_splat_avatar.
//
// The extension is listed in extensionsUsed only, never extensionsRequired, so
// the same file opens in any glTF tool, which then shows the proxy mesh.
//
// Version 1:
//
//   extensions.THREEWS_splat_avatar = {
//     version: 1,
//     splats:  { bufferView, mimeType: 'application/x-spz' | 'application/x-ply', count },
//     skin:    index into skins[],
//     joints:  accessor, VEC4 UNSIGNED_BYTE, indices into skins[skin].joints
//     weights: accessor, VEC4 UNSIGNED_BYTE normalized, the four sum to 255
//     restMatrices: optional accessor, MAT4 FLOAT, one per skin joint: the joint
//              world matrix (glTF scene space) at the pose the splats were
//              captured in. Absent means the bind pose (inverse of each
//              inverseBindMatrix).
//     splatMatrix: optional 16 numbers, column-major: splat payload space to
//              glTF scene space. Absent means identity.
//     binding: { style: 'bone4', source: 'triangle-barycentric' | 'nearest-vertex' | 'gvrm-vertex' },
//     source:  { name, licence, url } (optional provenance)
//   }
//
// Pure JS with no DOM: runs in the browser, in a worker and in Node.

import { Gunzip } from 'fflate';
import { canonicalizeGLBBones } from '@three-ws/retarget';

export const SPLAT_AVATAR_EXTENSION = 'THREEWS_splat_avatar';
export const SPLAT_AVATAR_VERSION = 1;
export const SPLAT_MIME_SPZ = 'application/x-spz';
export const SPLAT_MIME_PLY = 'application/x-ply';
export const BINDING_SOURCES = Object.freeze(['triangle-barycentric', 'nearest-vertex', 'gvrm-vertex']);
// Spark's skin texture stores each bone index in one byte.
export const MAX_SPLAT_AVATAR_JOINTS = 256;

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const SPZ_MAGIC = 0x5053474e; // 'NGSP'
const UNSIGNED_BYTE = 5121;
const FLOAT = 5126;

/** True when a parsed glTF JSON object (for example GLTFLoader's parser.json) carries the extension. */
export function hasSplatAvatarExtension(json) {
	return !!json?.extensions?.[SPLAT_AVATAR_EXTENSION];
}

/** Split a GLB into its parsed JSON and its BIN chunk (or null). Throws on a malformed container. */
export function readGlb(buffer) {
	const ab = toArrayBuffer(buffer);
	if (ab.byteLength < 20) throw new Error('splat avatar: buffer too small to be a GLB');
	const view = new DataView(ab);
	if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('splat avatar: not a GLB (bad magic)');
	if (view.getUint32(4, true) !== 2) throw new Error('splat avatar: only GLB version 2 is supported');
	const jsonLen = view.getUint32(12, true);
	if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error('splat avatar: GLB chunk 0 must be JSON');
	if (20 + jsonLen > ab.byteLength) throw new Error('splat avatar: GLB JSON chunk is truncated');
	let json;
	try {
		json = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 20, jsonLen)));
	} catch (err) {
		throw new Error(`splat avatar: GLB JSON chunk does not parse (${err.message})`);
	}
	let bin = null;
	const binOffset = 20 + jsonLen;
	if (binOffset + 8 <= ab.byteLength) {
		const binLen = view.getUint32(binOffset, true);
		if (view.getUint32(binOffset + 4, true) === CHUNK_BIN) {
			if (binOffset + 8 + binLen > ab.byteLength) throw new Error('splat avatar: GLB BIN chunk is truncated');
			bin = new Uint8Array(ab, binOffset + 8, binLen);
		}
	}
	return { json, bin };
}

/** Pack JSON and an optional BIN chunk into a GLB ArrayBuffer (chunks padded per the glTF 2.0 spec). */
export function writeGlb(json, bin) {
	let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
	const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
	if (jsonPad) {
		const padded = new Uint8Array(jsonBytes.length + jsonPad).fill(0x20);
		padded.set(jsonBytes);
		jsonBytes = padded;
	}
	const binLen = bin ? bin.byteLength + ((4 - (bin.byteLength % 4)) % 4) : 0;
	const total = 12 + 8 + jsonBytes.length + (bin ? 8 + binLen : 0);
	const out = new ArrayBuffer(total);
	const view = new DataView(out);
	const u8 = new Uint8Array(out);
	view.setUint32(0, GLB_MAGIC, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, CHUNK_JSON, true);
	u8.set(jsonBytes, 20);
	if (bin) {
		const at = 20 + jsonBytes.length;
		view.setUint32(at, binLen, true);
		view.setUint32(at + 4, CHUNK_BIN, true);
		u8.set(bin, at + 8);
	}
	return out;
}

/**
 * Cheap check that reads only the GLB JSON chunk: true when the buffer is a GLB
 * carrying a THREEWS_splat_avatar extension this build can read.
 */
export function isSplatAvatarGlb(buffer) {
	try {
		const { json } = readGlb(buffer);
		const ext = json?.extensions?.[SPLAT_AVATAR_EXTENSION];
		return !!ext && ext.version === SPLAT_AVATAR_VERSION && Number.isInteger(ext.splats?.bufferView);
	} catch {
		return false;
	}
}

/**
 * Count the splats in a payload by reading its header only.
 * PLY: the `element vertex N` header line. SPZ: the numPoints field of the
 * 16-byte header, gunzipping just enough of a gzipped stream to read it.
 */
export function payloadSplatCount(bytes, mimeType) {
	const u8 = toUint8(bytes);
	if (mimeType === SPLAT_MIME_PLY) {
		const lines = new TextDecoder().decode(u8.subarray(0, Math.min(u8.length, 64 * 1024))).split('\n').map((l) => l.trim().split(/\s+/));
		if (!lines[0][0].startsWith('ply')) throw new Error('splat avatar: PLY payload has no ply header');
		// Whole lines only: a comment may contain the same words, to hide the real count.
		const end = lines.findIndex((l) => l.length === 1 && l[0] === 'end_header');
		if (end < 0) throw new Error('splat avatar: PLY header has no end_header within 64 KiB');
		const vertex = lines.slice(0, end).filter((l) => l[0] === 'element' && l[1] === 'vertex');
		if (vertex.length !== 1 || !/^\d+$/.test(vertex[0][2])) throw new Error('splat avatar: PLY header needs one vertex element with a count');
		return Number(vertex[0][2]);
	}
	if (mimeType === SPLAT_MIME_SPZ) {
		const header = spzHeader(u8);
		if (new DataView(header.buffer, header.byteOffset, 16).getUint32(0, true) !== SPZ_MAGIC) {
			throw new Error('splat avatar: SPZ payload has no NGSP header');
		}
		return new DataView(header.buffer, header.byteOffset, 16).getUint32(8, true);
	}
	throw new Error(`splat avatar: unsupported splat payload type ${mimeType}`);
}

function spzHeader(u8) {
	if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8.subarray(0, 16);
	const out = new Uint8Array(16);
	let have = 0;
	const gz = new Gunzip((chunk) => {
		if (have >= 16) return;
		const n = Math.min(16 - have, chunk.length);
		out.set(chunk.subarray(0, n), have);
		have += n;
	});
	const STEP = 16 * 1024;
	for (let at = 0; at < u8.length && have < 16; at += STEP) {
		gz.push(u8.subarray(at, Math.min(u8.length, at + STEP)), at + STEP >= u8.length);
	}
	if (have < 16) throw new Error('splat avatar: SPZ payload is shorter than its header');
	return out;
}

/** Detect the payload mime type from its leading bytes. */
export function detectSplatMimeType(bytes) {
	const u8 = toUint8(bytes);
	if (u8[0] === 0x70 && u8[1] === 0x6c && u8[2] === 0x79) return SPLAT_MIME_PLY; // 'ply'
	if (u8[0] === 0x1f && u8[1] === 0x8b) return SPLAT_MIME_SPZ;
	if (u8.length >= 4 && new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true) === SPZ_MAGIC) return SPLAT_MIME_SPZ;
	return null;
}

/**
 * Parse and validate a splat-avatar GLB.
 *
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{ json: object, bin: Uint8Array, ext: object, splatBytes: Uint8Array,
 *   splatMimeType: string, count: number, skin: number, joints: Uint8Array,
 *   weights: Uint8Array, restMatrices: Float32Array|null, splatMatrix: number[] }}
 */
export function parseSplatAvatarGlb(buffer) {
	const { json, bin } = readGlb(buffer);
	const ext = json?.extensions?.[SPLAT_AVATAR_EXTENSION];
	if (!ext) throw new Error('splat avatar: GLB has no THREEWS_splat_avatar extension');
	if (!bin) throw new Error('splat avatar: GLB has no BIN chunk');
	const data = readSplatAvatarExtension(json, (index) => bufferViewBytes(json, bin, index));
	return { json, bin, ext, ...data };
}

/**
 * Validate the extension and pull its arrays out through a bufferView reader.
 * Shared by parseSplatAvatarGlb (raw bytes) and runtime.js (GLTFLoader's
 * parser), so both read exactly the same way.
 *
 * @param {object} json parsed glTF JSON
 * @param {(bufferViewIndex: number) => Uint8Array} readView
 */
export function readSplatAvatarExtension(json, readView) {
	const ext = json?.extensions?.[SPLAT_AVATAR_EXTENSION];
	if (!ext) throw new Error('splat avatar: no THREEWS_splat_avatar extension');
	if (ext.version !== SPLAT_AVATAR_VERSION) {
		throw new Error(`splat avatar: version ${ext.version} is not supported (this build reads version ${SPLAT_AVATAR_VERSION})`);
	}
	const splatMimeType = ext.splats?.mimeType;
	if (splatMimeType !== SPLAT_MIME_SPZ && splatMimeType !== SPLAT_MIME_PLY) {
		throw new Error(`splat avatar: splat payload type ${splatMimeType} is not supported`);
	}
	const skinIndex = ext.skin;
	const skin = json.skins?.[skinIndex];
	if (!skin || !Array.isArray(skin.joints)) throw new Error(`splat avatar: skin ${skinIndex} does not exist`);
	if (skin.joints.length > MAX_SPLAT_AVATAR_JOINTS) {
		throw new Error(`splat avatar: skin has ${skin.joints.length} joints; at most ${MAX_SPLAT_AVATAR_JOINTS} are supported`);
	}

	const splatBytes = readView(ext.splats.bufferView);
	const count = ext.splats.count;
	if (!Number.isInteger(count) || count <= 0) throw new Error('splat avatar: splats.count must be a positive integer');
	const payloadCount = payloadSplatCount(splatBytes, splatMimeType);
	if (payloadCount !== count) {
		throw new Error(`splat avatar: splats.count is ${count} but the payload holds ${payloadCount} splats`);
	}

	const joints = readAccessor(json, readView, ext.joints, { type: 'VEC4', componentType: UNSIGNED_BYTE, count, name: 'joints' });
	const weights = readAccessor(json, readView, ext.weights, { type: 'VEC4', componentType: UNSIGNED_BYTE, count, name: 'weights', normalized: true });
	for (let i = 0; i < joints.length; i++) {
		if (joints[i] >= skin.joints.length) {
			throw new Error(`splat avatar: splat ${i >> 2} references joint ${joints[i]}, beyond the skin's ${skin.joints.length}`);
		}
	}
	let restMatrices = null;
	if (ext.restMatrices != null) {
		restMatrices = readAccessor(json, readView, ext.restMatrices, { type: 'MAT4', componentType: FLOAT, count: skin.joints.length, name: 'restMatrices' });
	}
	let splatMatrix = IDENTITY.slice();
	if (ext.splatMatrix != null) {
		if (!Array.isArray(ext.splatMatrix) || ext.splatMatrix.length !== 16 || !ext.splatMatrix.every(Number.isFinite)) {
			throw new Error('splat avatar: splatMatrix must be 16 finite numbers');
		}
		splatMatrix = ext.splatMatrix.slice();
	}
	return { ext, splatBytes, splatMimeType, count, skin: skinIndex, joints, weights, restMatrices, splatMatrix };
}

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMPONENT_BYTES = { [UNSIGNED_BYTE]: 1, [FLOAT]: 4 };

function bufferViewBytes(json, bin, index) {
	const bv = json.bufferViews?.[index];
	if (!bv) throw new Error(`splat avatar: bufferView ${index} does not exist`);
	if ((bv.buffer ?? 0) !== 0 || json.buffers?.[0]?.uri) throw new Error('splat avatar: payload must live in the GLB BIN chunk');
	const start = bv.byteOffset ?? 0;
	if (!isSize(start) || !isSize(bv.byteLength) || start + bv.byteLength > bin.byteLength) throw new Error(`splat avatar: bufferView ${index} runs past the BIN chunk`);
	return bin.subarray(start, start + bv.byteLength);
}

const isSize = (v) => Number.isInteger(v) && v >= 0;

function readAccessor(json, readView, index, want) {
	const acc = json.accessors?.[index];
	if (!acc) throw new Error(`splat avatar: ${want.name} accessor ${index} does not exist`);
	if (acc.type !== want.type || acc.componentType !== want.componentType) {
		throw new Error(`splat avatar: ${want.name} must be ${want.type} of component type ${want.componentType}`);
	}
	if (acc.count !== want.count) throw new Error(`splat avatar: ${want.name} has ${acc.count} entries, expected ${want.count}`);
	if (want.normalized && !acc.normalized) throw new Error(`splat avatar: ${want.name} must be normalized`);
	if (acc.sparse) throw new Error(`splat avatar: ${want.name} must not be sparse`);
	const bv = json.bufferViews?.[acc.bufferView];
	const elemBytes = TYPE_SIZE[want.type] * COMPONENT_BYTES[want.componentType];
	if (bv?.byteStride && bv.byteStride !== elemBytes) throw new Error(`splat avatar: ${want.name} must be tightly packed`);
	const view = readView(acc.bufferView);
	const start = acc.byteOffset ?? 0;
	const length = acc.count * elemBytes;
	if (!isSize(start) || start + length > view.byteLength) throw new Error(`splat avatar: ${want.name} runs past its bufferView`);
	// Copy so the result is aligned and independent of the source buffer.
	const copy = view.slice(start, start + length);
	return want.componentType === FLOAT ? new Float32Array(copy.buffer, copy.byteOffset, length / 4) : copy;
}

/**
 * Build a splat-avatar GLB from a skinned proxy GLB, a splat payload and the
 * per-splat bindings. Bone names are rewritten to the canonical humanoid names of
 * @three-ws/retarget (mixamorig:LeftArm becomes LeftArm), so its clips drive the rig.
 *
 * @param {object} p
 * @param {ArrayBuffer|Uint8Array} p.glb skinned proxy GLB (rig, skin, mesh)
 * @param {Uint8Array} p.splatBytes SPZ or PLY bytes
 * @param {string} [p.splatMimeType] detected from the bytes when omitted
 * @param {Uint8Array} p.joints 4 per splat, indices into skins[skin].joints
 * @param {Uint8Array} p.weights 4 per splat, summing to 255
 * @param {Float32Array} [p.restMatrices] 16 per skin joint, column-major
 * @param {number[]} [p.splatMatrix] 16 numbers, column-major
 * @param {number} [p.skin=0]
 * @param {{style?: string, source: string}} [p.binding]
 * @param {{name?: string, licence?: string, url?: string}} [p.source]
 * @returns {ArrayBuffer}
 */
export function writeSplatAvatarGlb({
	glb, splatBytes, splatMimeType, joints, weights, restMatrices = null,
	splatMatrix = null, skin = 0, binding = { style: 'bone4', source: 'triangle-barycentric' }, source = null,
}) {
	const { json, bin } = readGlb(glb);
	if (json.buffers?.some((b, i) => i > 0 || b.uri)) throw new Error('splat avatar: the proxy GLB must keep all its data in the BIN chunk');
	const skinDef = json.skins?.[skin];
	if (!skinDef) throw new Error(`splat avatar: proxy GLB has no skin ${skin}`);
	const numJoints = skinDef.joints.length;
	if (numJoints > MAX_SPLAT_AVATAR_JOINTS) throw new Error(`splat avatar: skin has ${numJoints} joints; at most ${MAX_SPLAT_AVATAR_JOINTS} are supported`);

	const payload = toUint8(splatBytes);
	const mime = splatMimeType || detectSplatMimeType(payload);
	if (!mime) throw new Error('splat avatar: splat payload is neither SPZ nor PLY');
	const count = payloadSplatCount(payload, mime);
	if (!(joints instanceof Uint8Array) || joints.length !== count * 4) throw new Error(`splat avatar: joints must be a Uint8Array of ${count * 4}`);
	if (!(weights instanceof Uint8Array) || weights.length !== count * 4) throw new Error(`splat avatar: weights must be a Uint8Array of ${count * 4}`);
	for (let i = 0; i < count; i++) {
		const o = i * 4;
		if (weights[o] + weights[o + 1] + weights[o + 2] + weights[o + 3] !== 255) {
			throw new Error(`splat avatar: weights of splat ${i} do not sum to 255`);
		}
		for (let k = 0; k < 4; k++) if (joints[o + k] >= numJoints) throw new Error(`splat avatar: splat ${i} references joint ${joints[o + k]} of ${numJoints}`);
	}
	if (restMatrices && restMatrices.length !== numJoints * 16) throw new Error(`splat avatar: restMatrices must hold ${numJoints * 16} floats`);
	if (splatMatrix && (splatMatrix.length !== 16 || !Array.from(splatMatrix).every(Number.isFinite))) throw new Error('splat avatar: splatMatrix must be 16 finite numbers');
	if (binding?.source && !BINDING_SOURCES.includes(binding.source)) throw new Error(`splat avatar: unknown binding source ${binding.source}`);

	// Append each section to the BIN chunk, 4-byte aligned.
	const parts = [];
	let length = bin ? bin.byteLength : 0;
	if (bin) parts.push(bin);
	json.bufferViews ||= [];
	json.accessors ||= [];
	const append = (bytes) => {
		const pad = (4 - (length % 4)) % 4;
		if (pad) { parts.push(new Uint8Array(pad)); length += pad; }
		const view = { buffer: 0, byteOffset: length, byteLength: bytes.byteLength };
		parts.push(bytes);
		length += bytes.byteLength;
		json.bufferViews.push(view);
		return json.bufferViews.length - 1;
	};
	const splatView = append(payload);
	const jointsAcc = json.accessors.push({ bufferView: append(joints), componentType: UNSIGNED_BYTE, count, type: 'VEC4' }) - 1;
	const weightsAcc = json.accessors.push({ bufferView: append(weights), componentType: UNSIGNED_BYTE, normalized: true, count, type: 'VEC4' }) - 1;
	let restAcc;
	if (restMatrices) {
		const f32 = restMatrices instanceof Float32Array ? restMatrices : Float32Array.from(restMatrices);
		restAcc = json.accessors.push({ bufferView: append(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength)), componentType: FLOAT, count: numJoints, type: 'MAT4' }) - 1;
	}
	const merged = new Uint8Array(length);
	let at = 0;
	for (const p of parts) { merged.set(p, at); at += p.byteLength; }
	json.buffers = [{ byteLength: length }];

	const ext = {
		version: SPLAT_AVATAR_VERSION,
		splats: { bufferView: splatView, mimeType: mime, count },
		skin,
		joints: jointsAcc,
		weights: weightsAcc,
		binding: { style: binding?.style || 'bone4', source: binding?.source || 'triangle-barycentric' },
	};
	if (restAcc != null) ext.restMatrices = restAcc;
	if (splatMatrix) ext.splatMatrix = Array.from(splatMatrix);
	if (source) ext.source = { ...source };
	json.extensions = { ...(json.extensions || {}), [SPLAT_AVATAR_EXTENSION]: ext };
	json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), SPLAT_AVATAR_EXTENSION])];
	if (Array.isArray(json.extensionsRequired)) {
		json.extensionsRequired = json.extensionsRequired.filter((e) => e !== SPLAT_AVATAR_EXTENSION);
		if (!json.extensionsRequired.length) delete json.extensionsRequired;
	}

	return canonicalizeGLBBones(writeGlb(json, merged)).buffer;
}

function toArrayBuffer(buffer) {
	if (buffer instanceof ArrayBuffer) return buffer;
	if (ArrayBuffer.isView(buffer)) {
		return buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength
			? buffer.buffer
			: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
	}
	throw new TypeError('splat avatar: ArrayBuffer or typed array required');
}

function toUint8(bytes) {
	if (bytes instanceof Uint8Array) return bytes;
	if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
	if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	throw new TypeError('splat avatar: bytes must be an ArrayBuffer or typed array');
}
