// Geometry for "Edit a part" (Forge G7): cut one region out of a model, fit a
// newly generated part into the space it leaves, and join that part as its own
// node. Everything outside the region keeps its exact bytes.
//
// A region is a face set: for each glTF node and primitive, the triangle
// indices chosen. The browser builds it with a brush or a part click on the
// loaded model (src/forge-region-edit.js reads the node and primitive index
// from three.js GLTFLoader's parser.associations), an agent names a part or a
// world-space box (regenerate_region in api/_mcp3d/tools/studio.js), and the
// job (api/_lib/region-edit-job.js) runs the steps below on the server.
//
// What stays identical: no vertex array is rewritten. Cutting faces only writes
// a new index list for the primitives the region touches, so every vertex
// attribute of every primitive (touched or not) keeps its bytes, and an
// untouched primitive keeps its index list too. A primitive the cut empties is
// dropped rather than written as a zero-length accessor, which glTF forbids.
//
// The fit: the region's oriented box (its own yaw found by principal axes in
// the ground plane, the model's +Y kept as up) receives the part's oriented
// box. Of the four yaws that line the two boxes up, the smallest wins: the part
// was generated from a front view of the region, so it already faces the way
// the region does and needs the least turn. The part is scaled per axis to fill
// the box, then baked into world space under one node named edited_<n>. No
// boolean weld at the seam yet: the part's own volume covers it.

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { copyToDocument, transformMesh, unpartition } from '@gltf-transform/functions';

const TRIANGLES = 4;
// A region cut from a flat surface has almost no thickness. Fitting a part to
// that would press it flat, so an axis thinner than this share of the box's
// widest axis takes the part's own proportion instead.
const THIN_AXIS_RATIO = 0.05;
const COMPRESSION_EXTENSIONS = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression']);

export class RegionEditError extends Error {
	constructor(message, { code = 'invalid_region', status = 400 } = {}) {
		super(message);
		this.name = 'RegionEditError';
		this.code = code;
		this.status = status;
	}
}

// ── GLB I/O ─────────────────────────────────────────────────────────────────

let ioPromise = null;

// Draco and meshopt decoders are registered when present, so a compressed
// source reads. Output is written uncompressed (see writeGlb).
async function getIO() {
	if (!ioPromise) {
		ioPromise = (async () => {
			const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
			const deps = {};
			try {
				const draco = await import('draco3dgltf');
				deps['draco3d.decoder'] = await (draco.default ?? draco).createDecoderModule();
			} catch {
				// Only a Draco-compressed source needs it; that one fails to read below.
			}
			try {
				const { MeshoptDecoder } = await import('meshoptimizer');
				await MeshoptDecoder.ready;
				deps['meshopt.decoder'] = MeshoptDecoder;
			} catch {
				// Same for meshopt.
			}
			if (Object.keys(deps).length) io.registerDependencies(deps);
			return io;
		})();
	}
	return ioPromise;
}

export async function readGlb(bytes) {
	const io = await getIO();
	try {
		return await io.readBinary(new Uint8Array(bytes));
	} catch (err) {
		throw new RegionEditError(`The model could not be read as a GLB: ${err.message}`, { code: 'invalid_glb', status: 415 });
	}
}

/** Write a document as one-buffer, uncompressed GLB bytes. */
export async function writeGlb(doc) {
	for (const ext of doc.getRoot().listExtensionsUsed()) {
		if (COMPRESSION_EXTENSIONS.has(ext.extensionName)) ext.dispose();
	}
	if (doc.getRoot().listBuffers().length > 1) await doc.transform(unpartition());
	const io = await getIO();
	return new Uint8Array(await io.writeBinary(doc));
}

// ── selection ───────────────────────────────────────────────────────────────

const MAX_FACES = 2_000_000;

const keyOf = (node, primitive) => `${node}:${primitive}`;

function parseKey(key) {
	const [node, primitive] = key.split(':').map(Number);
	return { node, primitive };
}

function isIndex(n) {
	return Number.isInteger(n) && n >= 0 && n <= 0x7fffffff;
}

/**
 * Validate a face selection from the wire:
 *   [{ node, primitive, faces: [faceIndex | [first, last], ...] }]
 * Ranges are inclusive. Returns Map<"node:primitive", Set<faceIndex>>.
 */
export function normalizeSelection(raw) {
	if (!Array.isArray(raw) || raw.length === 0) {
		throw new RegionEditError('Select at least one face of the model to edit.', { code: 'empty_selection' });
	}
	if (raw.length > 4096) throw new RegionEditError('The selection names too many mesh pieces (4096 at most).');
	const out = new Map();
	let total = 0;
	for (const entry of raw) {
		if (!isIndex(entry?.node)) throw new RegionEditError('Each selected piece needs a node index (a whole number, 0 or more).');
		if (!isIndex(entry?.primitive)) throw new RegionEditError('Each selected piece needs a primitive index (a whole number, 0 or more).');
		if (!Array.isArray(entry.faces) || entry.faces.length === 0) {
			throw new RegionEditError(`Node ${entry.node} primitive ${entry.primitive} lists no faces.`);
		}
		const key = keyOf(entry.node, entry.primitive);
		const set = out.get(key) || new Set();
		for (const f of entry.faces) {
			if (Array.isArray(f)) {
				const [a, b] = f;
				if (!isIndex(a) || !isIndex(b) || b < a) throw new RegionEditError(`Face range [${a}, ${b}] is not a valid range.`);
				if (total + (b - a + 1) > MAX_FACES) throw new RegionEditError(`A region can hold at most ${MAX_FACES} faces.`);
				for (let i = a; i <= b; i++) if (!set.has(i)) (set.add(i), total++);
			} else if (isIndex(f)) {
				if (!set.has(f)) (set.add(f), total++);
			} else {
				throw new RegionEditError(`Face ${f} is not a face index.`);
			}
			if (total > MAX_FACES) throw new RegionEditError(`A region can hold at most ${MAX_FACES} faces.`);
		}
		out.set(key, set);
	}
	return out;
}

export function selectionFaceCount(selection) {
	let n = 0;
	for (const set of selection.values()) n += set.size;
	return n;
}

/** The wire form of a selection, faces folded into inclusive ranges. */
export function serializeSelection(selection) {
	const out = [];
	for (const [key, set] of selection) {
		const sorted = [...set].sort((a, b) => a - b);
		const faces = [];
		for (let i = 0; i < sorted.length; ) {
			let j = i;
			while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
			faces.push(i === j ? sorted[i] : [sorted[i], sorted[j]]);
			i = j + 1;
		}
		out.push({ ...parseKey(key), faces });
	}
	return out;
}

function faceCountOf(prim) {
	const indices = prim.getIndices();
	const count = indices ? indices.getCount() : prim.getAttribute('POSITION')?.getCount() || 0;
	return Math.floor(count / 3);
}

function sceneOf(doc) {
	const root = doc.getRoot();
	return root.getDefaultScene() || root.listScenes()[0] || null;
}

// Every node in the default scene, parents before children.
function sceneNodes(doc) {
	const scene = sceneOf(doc);
	const out = [];
	if (!scene) return out;
	const walk = (node) => {
		out.push(node);
		for (const child of node.listChildren()) walk(child);
	};
	for (const node of scene.listChildren()) walk(node);
	return out;
}

function allFacesOf(doc, nodes) {
	const index = doc.getRoot().listNodes();
	const out = new Map();
	for (const node of nodes) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		mesh.listPrimitives().forEach((prim, p) => {
			if (prim.getMode() !== TRIANGLES) return;
			const n = faceCountOf(prim);
			if (!n) return;
			const set = new Set();
			for (let i = 0; i < n; i++) set.add(i);
			out.set(keyOf(index.indexOf(node), p), set);
		});
	}
	return out;
}

function descendants(node) {
	const out = [node];
	for (const child of node.listChildren()) out.push(...descendants(child));
	return out;
}

/** Every face under the node(s) named `name` (the segmenter writes parts as named nodes). */
export function selectionFromPartName(doc, name) {
	const wanted = String(name || '').trim();
	const nodes = doc.getRoot().listNodes();
	let hits = nodes.filter((n) => n.getName() === wanted);
	if (!hits.length) hits = nodes.filter((n) => n.getName().toLowerCase() === wanted.toLowerCase());
	const sel = hits.length ? allFacesOf(doc, hits.flatMap(descendants)) : new Map();
	if (!sel.size) {
		const named = [...new Set(nodes.filter((n) => n.getMesh() && n.getName()).map((n) => n.getName()))].slice(0, 40);
		throw new RegionEditError(
			`This model has no part named "${wanted}".` +
				(named.length ? ` Parts it has: ${named.join(', ')}.` : ' Its nodes carry no names, so select faces or a box instead.'),
			{ code: 'unknown_part' },
		);
	}
	return sel;
}

/** Every face whose world-space centre lies inside { min:[x,y,z], max:[x,y,z] }. */
export function selectionFromBox(doc, box) {
	const min = box?.min;
	const max = box?.max;
	const ok = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
	if (!ok(min) || !ok(max) || min.some((v, k) => v > max[k])) {
		throw new RegionEditError('bbox needs min and max as [x, y, z] numbers, with min at or below max on every axis.');
	}
	const index = doc.getRoot().listNodes();
	const out = new Map();
	for (const node of sceneNodes(doc)) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const world = node.getWorldMatrix();
		mesh.listPrimitives().forEach((prim, p) => {
			if (prim.getMode() !== TRIANGLES) return;
			const set = new Set();
			forEachTriangle(prim, world, (f, a, b, c) => {
				const cx = (a[0] + b[0] + c[0]) / 3;
				const cy = (a[1] + b[1] + c[1]) / 3;
				const cz = (a[2] + b[2] + c[2]) / 3;
				if (cx >= min[0] && cx <= max[0] && cy >= min[1] && cy <= max[1] && cz >= min[2] && cz <= max[2]) set.add(f);
			});
			if (set.size) out.set(keyOf(index.indexOf(node), p), set);
		});
	}
	if (!out.size) throw new RegionEditError('No face of the model lies inside that box.', { code: 'empty_selection' });
	return out;
}

// Resolve every selected piece to live objects, refusing anything the model lacks.
function resolveSelection(doc, selection) {
	const nodes = doc.getRoot().listNodes();
	const out = [];
	for (const [key, faces] of selection) {
		const { node: n, primitive: p } = parseKey(key);
		const node = nodes[n];
		if (!node) throw new RegionEditError(`The selection names node ${n}, and this model has ${nodes.length} nodes.`);
		const mesh = node.getMesh();
		if (!mesh) throw new RegionEditError(`The selection names node ${n}, which has no mesh.`);
		const prim = mesh.listPrimitives()[p];
		if (!prim) throw new RegionEditError(`The selection names primitive ${p} of node ${n}, which does not exist.`);
		if (prim.getMode() !== TRIANGLES) throw new RegionEditError(`Node ${n} primitive ${p} is not made of triangles.`);
		const count = faceCountOf(prim);
		for (const f of faces) {
			if (f >= count) throw new RegionEditError(`The selection names face ${f} of node ${n} primitive ${p}, which has ${count} faces.`);
		}
		out.push({ node, mesh, prim, primIndex: p, faces });
	}
	return out;
}

// ── math ────────────────────────────────────────────────────────────────────

function transformPoint(m, x, y, z) {
	return [
		m[0] * x + m[4] * y + m[8] * z + m[12],
		m[1] * x + m[5] * y + m[9] * z + m[13],
		m[2] * x + m[6] * y + m[10] * z + m[14],
	];
}

/** Apply a column-major 4x4 matrix to a point. */
export function applyMat4(m, p) {
	return transformPoint(m, p[0], p[1], p[2]);
}

function multiplyMat4(a, b) {
	const out = new Array(16).fill(0);
	for (let c = 0; c < 4; c++) {
		for (let r = 0; r < 4; r++) {
			let s = 0;
			for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
			out[c * 4 + r] = s;
		}
	}
	return out;
}

function forEachTriangle(prim, world, fn, only = null) {
	const pos = prim.getAttribute('POSITION');
	if (!pos) return;
	const indices = prim.getIndices();
	const idx = indices ? indices.getArray() : null;
	const n = faceCountOf(prim);
	const el = [0, 0, 0];
	const vert = (i) => {
		pos.getElement(i, el);
		return transformPoint(world, el[0], el[1], el[2]);
	};
	const visit = (f) => {
		const i0 = idx ? idx[f * 3] : f * 3;
		const i1 = idx ? idx[f * 3 + 1] : f * 3 + 1;
		const i2 = idx ? idx[f * 3 + 2] : f * 3 + 2;
		fn(f, vert(i0), vert(i1), vert(i2));
	};
	if (only) for (const f of only) visit(f);
	else for (let f = 0; f < n; f++) visit(f);
}

/** World-space vertex positions of the selected triangles, flat [x, y, z, ...]. */
export function regionPoints(doc, selection) {
	const out = [];
	for (const { node, prim, faces } of resolveSelection(doc, selection)) {
		forEachTriangle(prim, node.getWorldMatrix(), (_f, a, b, c) => out.push(...a, ...b, ...c), faces);
	}
	return out;
}

function allPoints(doc) {
	const out = [];
	for (const node of sceneNodes(doc)) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const world = node.getWorldMatrix();
		for (const prim of mesh.listPrimitives()) {
			if (prim.getMode() !== TRIANGLES) continue;
			forEachTriangle(prim, world, (_f, a, b, c) => out.push(...a, ...b, ...c));
		}
	}
	return out;
}

/**
 * Oriented box of a point cloud with +Y kept as up: the horizontal axes are the
 * principal axes of the points projected on the ground plane. Returns
 * { center, axes: [x', up, z'] (right-handed, unit), half: half extents }.
 */
export function orientedBox(points) {
	const n = Math.floor(points.length / 3);
	if (!n) throw new RegionEditError('There are no points to measure.', { code: 'empty_geometry' });
	let mx = 0;
	let mz = 0;
	for (let i = 0; i < n; i++) {
		mx += points[i * 3];
		mz += points[i * 3 + 2];
	}
	mx /= n;
	mz /= n;
	let cxx = 0;
	let czz = 0;
	let cxz = 0;
	for (let i = 0; i < n; i++) {
		const dx = points[i * 3] - mx;
		const dz = points[i * 3 + 2] - mz;
		cxx += dx * dx;
		czz += dz * dz;
		cxz += dx * dz;
	}
	// Eigenvalues of the 2x2 covariance; equal ones (a square or a circle seen
	// from above) leave the yaw undefined, so the world axes are used.
	const tr = cxx + czz;
	const gap = Math.sqrt((cxx - czz) ** 2 + 4 * cxz * cxz);
	const theta = tr > 0 && gap > 1e-6 * tr ? 0.5 * Math.atan2(2 * cxz, cxx - czz) : 0;
	const c = Math.cos(theta);
	const s = Math.sin(theta);
	const axes = [
		[c, 0, s],
		[0, 1, 0],
		[-s, 0, c],
	];
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < n; i++) {
		const x = points[i * 3];
		const y = points[i * 3 + 1];
		const z = points[i * 3 + 2];
		for (let k = 0; k < 3; k++) {
			const d = x * axes[k][0] + y * axes[k][1] + z * axes[k][2];
			if (d < lo[k]) lo[k] = d;
			if (d > hi[k]) hi[k] = d;
		}
	}
	const mid = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
	const center = [0, 1, 2].map((j) => mid[0] * axes[0][j] + mid[1] * axes[1][j] + mid[2] * axes[2][j]);
	return { center, axes, half: [0, 1, 2].map((k) => (hi[k] - lo[k]) / 2) };
}

const yawOf = (axis) => Math.atan2(axis[2], axis[0]);

function wrapAngle(a) {
	let x = a % (2 * Math.PI);
	if (x > Math.PI) x -= 2 * Math.PI;
	if (x <= -Math.PI) x += 2 * Math.PI;
	return x;
}

/**
 * The column-major 4x4 that carries the `source` oriented box onto `target`:
 * a turn about +Y (the smallest of the four that line the boxes up), then a
 * scale along the target's axes, then a move to its centre.
 */
export function fitTransform(source, target) {
	const base = yawOf(target.axes[0]) - yawOf(source.axes[0]);
	let psi = wrapAngle(base);
	for (let k = 1; k < 4; k++) {
		const cand = wrapAngle(base - (k * Math.PI) / 2);
		if (Math.abs(cand) < Math.abs(psi) - 1e-9) psi = cand;
	}
	// Rotation about +Y by psi in the x-z plane, matching yawOf's convention
	// (yaw measured from +X toward +Z): (x, z) -> (x cos - z sin, x sin + z cos).
	const c = Math.cos(psi);
	const s = Math.sin(psi);
	const R = [
		[c, 0, -s],
		[0, 1, 0],
		[s, 0, c],
	]; // rows
	const rot = (v) => [R[0][0] * v[0] + R[0][2] * v[2], v[1], R[2][0] * v[0] + R[2][2] * v[2]];

	// Which source half extent lands on each target axis after the turn.
	const sourceHalfOn = (axis) => {
		let best = 0;
		let bestDot = -1;
		for (let i = 0; i < 3; i++) {
			const d = Math.abs(dot(rot(source.axes[i]), axis));
			if (d > bestDot) {
				bestDot = d;
				best = i;
			}
		}
		return source.half[best];
	};
	const widest = Math.max(...target.half);
	const scales = target.axes.map((axis, j) => {
		const from = sourceHalfOn(axis);
		return from > 1e-12 ? target.half[j] / from : 1;
	});
	// A target axis too thin to fill takes the smaller of the other two scales,
	// so the part keeps its own proportion there instead of being pressed flat.
	for (let j = 0; j < 3; j++) {
		if (target.half[j] < THIN_AXIS_RATIO * widest) {
			const others = scales.filter((_, k) => k !== j && target.half[k] >= THIN_AXIS_RATIO * widest);
			if (others.length) scales[j] = Math.min(...others);
		}
	}
	// A = (sum_j s_j a_j a_j^T) R, t = target.center - A source.center.
	const S = [
		[0, 0, 0],
		[0, 0, 0],
		[0, 0, 0],
	];
	target.axes.forEach((a, j) => {
		for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) S[r][q] += scales[j] * a[r] * a[q];
	});
	const A = [0, 1, 2].map((r) => [0, 1, 2].map((q) => S[r][0] * R[0][q] + S[r][1] * R[1][q] + S[r][2] * R[2][q]));
	const ac = [0, 1, 2].map((r) => A[r][0] * source.center[0] + A[r][1] * source.center[1] + A[r][2] * source.center[2]);
	const t = [0, 1, 2].map((r) => target.center[r] - ac[r]);
	return [A[0][0], A[1][0], A[2][0], 0, A[0][1], A[1][1], A[2][1], 0, A[0][2], A[1][2], A[2][2], 0, t[0], t[1], t[2], 1];
}

function dot(a, b) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * The views that show a region best, for the reference crops: the front
 * (azimuth 0, the camera on +Z) always, then the two of right, back, left and
 * above that see the most of the region's surface.
 * @returns {Array<{ azimuth: number, elevation: number, area: number }>}
 */
export function regionViews(doc, selection) {
	const candidates = [
		{ azimuth: 0, elevation: 0 },
		{ azimuth: 90, elevation: 0 },
		{ azimuth: 180, elevation: 0 },
		{ azimuth: -90, elevation: 0 },
		{ azimuth: 0, elevation: 60 },
	].map((v) => {
		const az = (v.azimuth * Math.PI) / 180;
		const el = (v.elevation * Math.PI) / 180;
		return { ...v, dir: [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], area: 0 };
	});
	for (const { node, prim, faces } of resolveSelection(doc, selection)) {
		forEachTriangle(
			prim,
			node.getWorldMatrix(),
			(_f, a, b, c) => {
				const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
				const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
				const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
				for (const cand of candidates) cand.area += Math.max(0, dot(n, cand.dir)) / 2;
			},
			faces,
		);
	}
	const [front, ...rest] = candidates;
	const best = rest
		.map((v, order) => ({ v, order }))
		.sort((x, y) => y.v.area - x.v.area || x.order - y.order)
		.slice(0, 2)
		.map((x) => x.v);
	return [front, ...best].map(({ azimuth, elevation, area }) => ({ azimuth, elevation, area }));
}

// ── cutting ─────────────────────────────────────────────────────────────────

function indexArrayFor(vertexCount, length) {
	return vertexCount > 65535 ? new Uint32Array(length) : new Uint16Array(length);
}

// Give each node in `nodes` a mesh of its own, so a cut made for one node
// never reaches another node that instanced the same mesh.
function unshareMeshes(doc, nodes) {
	for (const node of new Set(nodes)) {
		const mesh = node.getMesh();
		if (!mesh || mesh.listParents().filter((p) => p.propertyType === 'Node').length < 2) continue;
		const copy = doc.createMesh(mesh.getName());
		for (const p of mesh.listPrimitives()) copy.addPrimitive(p.clone());
		node.setMesh(copy);
	}
}

const onlyRoot = (prop) => prop.listParents().every((p) => p.propertyType === 'Root');

// Keep only the faces `keep` says yes to on one primitive of a node whose mesh
// is its own. Vertex attributes are never touched. Returns the faces cut.
function rewriteFaces(doc, node, prim, keep) {
	const mesh = node.getMesh();
	const old = prim.getIndices();
	const src = old ? old.getArray() : null;
	const n = faceCountOf(prim);
	const kept = [];
	for (let f = 0; f < n; f++) if (keep(f)) kept.push(f);
	const removed = n - kept.length;
	if (!removed) return 0;
	if (!kept.length) {
		prim.dispose();
		if (old && onlyRoot(old)) old.dispose();
		if (!mesh.listPrimitives().length) {
			node.setMesh(null);
			mesh.dispose();
		}
		return removed;
	}
	const vertexCount = prim.getAttribute('POSITION')?.getCount() || 0;
	const arr = src ? new src.constructor(kept.length * 3) : indexArrayFor(vertexCount, kept.length * 3);
	kept.forEach((f, i) => {
		arr[i * 3] = src ? src[f * 3] : f * 3;
		arr[i * 3 + 1] = src ? src[f * 3 + 1] : f * 3 + 1;
		arr[i * 3 + 2] = src ? src[f * 3 + 2] : f * 3 + 2;
	});
	const buffer = old?.getBuffer() || prim.getAttribute('POSITION')?.getBuffer() || doc.getRoot().listBuffers()[0];
	prim.setIndices(doc.createAccessor(old?.getName() || '').setType('SCALAR').setArray(arr).setBuffer(buffer));
	if (old && onlyRoot(old)) old.dispose();
	return removed;
}

// Run `keepFor(nodeIndex, primIndex)` over every triangle primitive of `nodes`,
// highest primitive first so a dropped primitive never shifts one still to do.
function rewriteNodes(doc, nodes, keepFor) {
	unshareMeshes(doc, nodes);
	const index = doc.getRoot().listNodes();
	let removed = 0;
	for (const node of new Set(nodes)) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const prims = mesh.listPrimitives();
		for (let p = prims.length - 1; p >= 0; p--) {
			if (prims[p].getMode() !== TRIANGLES) continue;
			const keep = keepFor(index.indexOf(node), p);
			if (keep) removed += rewriteFaces(doc, node, prims[p], keep);
		}
	}
	return removed;
}

/** Cut the selected faces out of `doc` in place. Returns how many were cut. */
export function removeFaces(doc, selection) {
	const pieces = resolveSelection(doc, selection);
	return rewriteNodes(
		doc,
		pieces.map((p) => p.node),
		(n, p) => {
			const faces = selection.get(keyOf(n, p));
			return faces ? (f) => !faces.has(f) : null;
		},
	);
}

// Cut everything except the selected faces.
function keepOnly(doc, selection) {
	resolveSelection(doc, selection);
	rewriteNodes(
		doc,
		sceneNodes(doc).filter((node) => node.getMesh()),
		(n, p) => {
			const faces = selection.get(keyOf(n, p));
			return faces ? (f) => faces.has(f) : () => false;
		},
	);
}

/**
 * Just the selected faces as GLB bytes, in their place in the scene, for the
 * reference renders. Animations and skins are dropped: the render is a still
 * of the region as it sits in the model's rest frame.
 */
export async function regionGlb(sourceBytes, selection) {
	const doc = await readGlb(sourceBytes);
	keepOnly(doc, selection);
	for (const anim of doc.getRoot().listAnimations()) anim.dispose();
	for (const node of doc.getRoot().listNodes()) if (node.getSkin()) node.setSkin(null);
	for (const skin of doc.getRoot().listSkins()) skin.dispose();
	return writeGlb(doc);
}

// ── replacing ───────────────────────────────────────────────────────────────

function nextEditedName(doc) {
	let max = 0;
	for (const node of doc.getRoot().listNodes()) {
		const m = /^edited_(\d+)$/.exec(node.getName());
		if (m) max = Math.max(max, Number(m[1]));
	}
	return `edited_${max + 1}`;
}

// The part's triangles, every one baked into world space through `fit`, as one
// mesh on one node in the part's own document.
function bakePart(part, fit, name) {
	const combined = part.createMesh(name);
	let tris = 0;
	for (const node of sceneNodes(part)) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const copy = part.createMesh();
		for (const prim of mesh.listPrimitives()) {
			if (prim.getMode() !== TRIANGLES || !prim.getAttribute('POSITION')) continue;
			const p = prim.clone();
			for (const target of p.listTargets()) p.removeTarget(target);
			copy.addPrimitive(p);
			tris += faceCountOf(p);
		}
		if (!copy.listPrimitives().length) {
			copy.dispose();
			continue;
		}
		transformMesh(copy, multiplyMat4(fit, node.getWorldMatrix()));
		for (const p of copy.listPrimitives()) combined.addPrimitive(p);
		copy.dispose();
	}
	if (!tris) throw new RegionEditError('The generated part has no triangles to place.', { code: 'empty_part', status: 502 });
	return part.createNode(name).setMesh(combined);
}

/**
 * Replace the selected region of `sourceBytes` with the part in `partBytes`.
 * @returns {Promise<{ bytes: Uint8Array, nodeName: string, replacedFaces: number,
 *   target: object, source: object }>}
 */
export async function replaceRegion({ sourceBytes, partBytes, selection }) {
	const doc = await readGlb(sourceBytes);
	const target = orientedBox(regionPoints(doc, selection));
	const replacedFaces = removeFaces(doc, selection);

	const part = await readGlb(partBytes);
	const partPoints = allPoints(part);
	if (!partPoints.length) throw new RegionEditError('The generated part has no triangles to place.', { code: 'empty_part', status: 502 });
	const source = orientedBox(partPoints);
	const nodeName = nextEditedName(doc);
	const baked = bakePart(part, fitTransform(source, target), nodeName);

	for (const ext of part.getRoot().listExtensionsUsed()) {
		if (COMPRESSION_EXTENSIONS.has(ext.extensionName)) continue;
		if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === ext.extensionName)) continue;
		const made = doc.createExtension(ext.constructor);
		if (ext.isRequired()) made.setRequired(true);
	}
	const copied = copyToDocument(doc, part, [baked]).get(baked);
	let scene = sceneOf(doc);
	if (!scene) {
		scene = doc.createScene('scene');
		doc.getRoot().setDefaultScene(scene);
	}
	scene.addChild(copied);
	return { bytes: await writeGlb(doc), nodeName, replacedFaces, target, source };
}
