/**
 * Read the axis system and unit scale a binary FBX declares in its
 * GlobalSettings block, without a full FBX parse.
 *
 * Unity and Unreal both read these values on import and convert the file into
 * their own conventions, so they are the facts a Game-Ready package has to
 * report truthfully. Only the binary FBX layout (the one Blender and the remesh
 * worker write) is understood; anything else returns null.
 *
 * Axis values follow the FBX SDK: an axis index (0 = X, 1 = Y, 2 = Z) plus a
 * sign (+1 / -1). UnitScaleFactor is centimetres per file unit (1 = cm,
 * 100 = m).
 */

import { inflateSync } from 'node:zlib';

const MAGIC = 'Kaydara FBX Binary  \0';
const AXIS_NAMES = ['X', 'Y', 'Z'];

const ARRAY_READERS = {
	f: [4, (b, o) => b.readFloatLE(o)],
	d: [8, (b, o) => b.readDoubleLE(o)],
	i: [4, (b, o) => b.readInt32LE(o)],
	l: [8, (b, o) => Number(b.readBigInt64LE(o))],
	b: [1, (b, o) => b[o]],
};

// An array property: element count, encoding (0 raw, 1 zlib) and byte length.
function readArray(buf, o, type) {
	const count = buf.readUInt32LE(o);
	const encoding = buf.readUInt32LE(o + 4);
	const byteLen = buf.readUInt32LE(o + 8);
	const body = buf.subarray(o + 12, o + 12 + byteLen);
	const data = encoding === 1 ? inflateSync(body) : body;
	const [size, read] = ARRAY_READERS[type];
	const out = new Array(count);
	for (let i = 0; i < count; i++) out[i] = read(data, i * size);
	return out;
}

function readProps(buf, offset, count, { arrays = false } = {}) {
	const props = [];
	let o = offset;
	for (let i = 0; i < count; i++) {
		const type = String.fromCharCode(buf[o]);
		o += 1;
		switch (type) {
			case 'Y': props.push(buf.readInt16LE(o)); o += 2; break;
			case 'C': props.push(buf[o] !== 0); o += 1; break;
			case 'I': props.push(buf.readInt32LE(o)); o += 4; break;
			case 'F': props.push(buf.readFloatLE(o)); o += 4; break;
			case 'D': props.push(buf.readDoubleLE(o)); o += 8; break;
			case 'L': props.push(Number(buf.readBigInt64LE(o))); o += 8; break;
			case 'S':
			case 'R': {
				const len = buf.readUInt32LE(o);
				o += 4;
				props.push(type === 'S' ? buf.toString('utf8', o, o + len) : null);
				o += len;
				break;
			}
			case 'f': case 'd': case 'l': case 'i': case 'b': {
				// Arrays are only decoded when the caller asked for them (the
				// scene read below); the settings read skips them.
				const compLen = buf.readUInt32LE(o + 8);
				props.push(arrays ? readArray(buf, o, type) : null);
				o += 12 + compLen;
				break;
			}
			default:
				throw new Error(`unknown FBX property type ${type}`);
		}
	}
	return props;
}

function walk(buf, start, end, wide, visit, path) {
	let o = start;
	const headerLen = wide ? 25 : 13;
	while (o + headerLen <= end) {
		const endOffset = wide ? Number(buf.readBigUInt64LE(o)) : buf.readUInt32LE(o);
		const numProps = wide ? Number(buf.readBigUInt64LE(o + 8)) : buf.readUInt32LE(o + 4);
		const propLen = wide ? Number(buf.readBigUInt64LE(o + 16)) : buf.readUInt32LE(o + 8);
		const nameLen = buf[o + (wide ? 24 : 12)];
		if (endOffset === 0) return; // null record terminates a node list
		if (endOffset > end || endOffset <= o) throw new Error('corrupt FBX record');
		const nameStart = o + headerLen;
		const name = buf.toString('latin1', nameStart, nameStart + nameLen);
		const propStart = nameStart + nameLen;
		const nextPath = [...path, name];
		visit(nextPath, (opts) => readProps(buf, propStart, numProps, opts));
		const childStart = propStart + propLen;
		if (childStart < endOffset) walk(buf, childStart, endOffset, wide, visit, nextPath);
		o = endOffset;
	}
}

/**
 * @param {Buffer|Uint8Array} input binary FBX bytes
 * @returns {{ version:number, upAxis:string, frontAxis:string, coordAxis:string,
 *   unitScaleFactor:number, metresPerUnit:number, raw:object } | null}
 */
export function readFbxGlobalSettings(input) {
	const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
	if (buf.length < 27 || buf.toString('latin1', 0, MAGIC.length) !== MAGIC) return null;
	const version = buf.readUInt32LE(23);
	const raw = {};
	try {
		walk(buf, 27, buf.length, version >= 7500, (path, props) => {
			if (path.length === 3 && path[0] === 'GlobalSettings' && path[1] === 'Properties70' && path[2] === 'P') {
				const p = props();
				if (typeof p[0] === 'string') raw[p[0]] = p[p.length - 1];
			}
		}, []);
	} catch {
		return null;
	}
	if (raw.UpAxis === undefined) return null;
	const axis = (idx, sign) => `${Number(sign) < 0 ? '-' : '+'}${AXIS_NAMES[Number(idx)] ?? '?'}`;
	const unitScaleFactor = Number(raw.UnitScaleFactor ?? 1);
	return {
		version,
		upAxis: axis(raw.UpAxis, raw.UpAxisSign ?? 1),
		frontAxis: axis(raw.FrontAxis, raw.FrontAxisSign ?? 1),
		coordAxis: axis(raw.CoordAxis, raw.CoordAxisSign ?? 1),
		unitScaleFactor,
		metresPerUnit: unitScaleFactor / 100,
		raw,
	};
}

// ── Scene read: models, their transforms and the geometry they carry ────────

const DEG = Math.PI / 180;

function identity() {
	return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

// Column-major 4x4 multiply, a * b.
function multiply(a, b) {
	const out = new Array(16).fill(0);
	for (let c = 0; c < 4; c++) {
		for (let r = 0; r < 4; r++) {
			let sum = 0;
			for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
			out[c * 4 + r] = sum;
		}
	}
	return out;
}

// FBX's default rotation order (eEulerXYZ) applies X, then Y, then Z, so the
// matrix is Rz * Ry * Rx.
function rotation([x, y, z]) {
	const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * DEG), Math.sin(x * DEG), Math.cos(y * DEG), Math.sin(y * DEG), Math.cos(z * DEG), Math.sin(z * DEG)];
	const rx = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1];
	const ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
	const rz = [cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	return multiply(rz, multiply(ry, rx));
}

function localMatrix(model) {
	const t = identity();
	[t[12], t[13], t[14]] = model.translation;
	const s = identity();
	[s[0], s[5], s[10]] = model.scaling;
	return multiply(t, multiply(rotation(model.preRotation), multiply(rotation(model.rotation), s)));
}

function apply(m, [x, y, z]) {
	return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

const cleanName = (s) => String(s ?? '').split('\u0000\u0001')[0];
const vec3 = (p, fallback) => (p && p.length >= 7 ? [Number(p[4]), Number(p[5]), Number(p[6])] : fallback);

/**
 * Read what a binary FBX holds: its GlobalSettings, every model node with its
 * local transform and parent, and the world-space bounds of every mesh, in
 * file units and the file's own axes. sizeMetres multiplies by the declared
 * unit, so it is the size an engine shows after import.
 *
 * Only plain translation, pre-rotation, rotation (XYZ order) and scaling are
 * applied, which is everything Blender's exporter writes for meshes and
 * empties; pivots and geometric offsets are not part of its output.
 *
 * @param {Buffer|Uint8Array} input
 * @returns {null | { settings: object, models: object[], meshes: object[],
 *   extent: { min:number[], max:number[], size:number[] } | null, sizeMetres: number[] | null }}
 */
export function readFbxScene(input) {
	const settings = readFbxGlobalSettings(input);
	if (!settings) return null;
	const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
	const models = new Map();
	const geometries = new Map();
	const links = [];
	let currentModel = null;
	let currentGeometry = null;
	try {
		walk(buf, 27, buf.length, settings.version >= 7500, (path, props) => {
			const key = path.join('/');
			if (key === 'Objects/Model') {
				const [id, name, type] = props();
				currentModel = { id, name: cleanName(name), type, translation: [0, 0, 0], rotation: [0, 0, 0], preRotation: [0, 0, 0], scaling: [1, 1, 1], parent: null };
				models.set(id, currentModel);
				currentGeometry = null;
			} else if (key === 'Objects/Model/Properties70/P' && currentModel) {
				const p = props();
				if (p[0] === 'Lcl Translation') currentModel.translation = vec3(p, currentModel.translation);
				else if (p[0] === 'Lcl Rotation') currentModel.rotation = vec3(p, currentModel.rotation);
				else if (p[0] === 'PreRotation') currentModel.preRotation = vec3(p, currentModel.preRotation);
				else if (p[0] === 'Lcl Scaling') currentModel.scaling = vec3(p, currentModel.scaling);
			} else if (key === 'Objects/Geometry') {
				const [id, name] = props();
				currentGeometry = { id, name: cleanName(name), vertices: null };
				geometries.set(id, currentGeometry);
				currentModel = null;
			} else if (key === 'Objects/Geometry/Vertices' && currentGeometry) {
				currentGeometry.vertices = props({ arrays: true })[0];
			} else if (key === 'Connections/C') {
				const [kind, child, parent] = props();
				if (kind === 'OO') links.push([child, parent]);
			} else if (path.length === 2 && path[0] === 'Objects') {
				currentModel = null;
				currentGeometry = null;
			}
		}, []);
	} catch {
		return null;
	}

	const meshOwner = new Map();
	for (const [child, parent] of links) {
		if (models.has(child) && models.has(parent)) models.get(child).parent = parent;
		else if (geometries.has(child) && models.has(parent)) meshOwner.set(child, parent);
	}

	const worldOf = (id, seen = new Set()) => {
		const model = models.get(id);
		if (!model || seen.has(id)) return identity();
		seen.add(id);
		const parent = model.parent == null ? identity() : worldOf(model.parent, seen);
		return multiply(parent, localMatrix(model));
	};

	const meshes = [];
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const geometry of geometries.values()) {
		const owner = meshOwner.get(geometry.id);
		const v = geometry.vertices;
		if (owner == null || !Array.isArray(v) || v.length < 3) continue;
		const world = worldOf(owner);
		const mMin = [Infinity, Infinity, Infinity];
		const mMax = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i + 2 < v.length; i += 3) {
			const p = apply(world, [v[i], v[i + 1], v[i + 2]]);
			for (let k = 0; k < 3; k++) {
				if (p[k] < mMin[k]) mMin[k] = p[k];
				if (p[k] > mMax[k]) mMax[k] = p[k];
			}
		}
		for (let k = 0; k < 3; k++) {
			min[k] = Math.min(min[k], mMin[k]);
			max[k] = Math.max(max[k], mMax[k]);
		}
		meshes.push({ name: models.get(owner).name, geometry: geometry.name, vertexCount: v.length / 3, min: mMin, max: mMax });
	}

	const extent = meshes.length ? { min, max, size: max.map((x, k) => x - min[k]) } : null;
	return {
		settings,
		models: [...models.values()].map(({ id, ...m }) => m).map((m) => ({ ...m, parent: m.parent == null ? null : models.get(m.parent)?.name ?? null })),
		meshes,
		extent,
		sizeMetres: extent ? extent.size.map((x) => x * settings.metresPerUnit) : null,
	};
}
