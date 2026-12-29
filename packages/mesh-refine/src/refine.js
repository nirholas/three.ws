// Geometry passes for meshes that are already loaded in three.js. They need no
// DOM and no renderer, so they run in Node as well as in the browser.
//
// Except for recomputeSmoothNormals, no function changes the geometry it is
// given: each returns a new one, or the same one when there is nothing to do.

import { BufferAttribute, BufferGeometry } from 'three';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const DEFAULT_TOLERANCE = 1e-4;
const MAX_SMOOTH_PASSES = 100;
const MAX_SUBDIVIDE_PASSES = 3;
const DEFAULT_MAX_TRIANGLES = 2_000_000;

// Two coincident vertices whose surfaces face away from each other are the two
// sides of a thin sheet, not a seam. Joining them would cancel their normals.
const OPPOSED = -0.9;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const numberOr = (v, fallback) => (Number.isNaN(Number(v ?? NaN)) ? fallback : Number(v));

// ── stats ────────────────────────────────────────────────────────────────────

/** Triangle and vertex counts of one geometry. */
export function geometryStats(geometry) {
	const vertices = geometry.getAttribute?.('position')?.count ?? 0;
	const index = geometry.getIndex?.();
	return { vertices, triangles: Math.floor((index ? index.count : vertices) / 3) };
}

/** Triangle and vertex counts summed over every mesh under `root`. */
export function sceneStats(root) {
	let vertices = 0;
	let triangles = 0;
	root?.traverse?.((obj) => {
		if (!obj.isMesh || !obj.geometry) return;
		const s = geometryStats(obj.geometry);
		vertices += s.vertices;
		triangles += s.triangles;
	});
	return { vertices, triangles };
}

// ── helpers ──────────────────────────────────────────────────────────────────

// Changing the triangles would leave material groups pointing at the wrong
// ones. A single group over the whole geometry is easy to restore.
function hasMaterialGroups(geometry) {
	const { groups } = geometry;
	if (!groups?.length) return false;
	return groups.length > 1 || groups[0].start > 0 || groups[0].count < cornerCount(geometry);
}

function cornerCount(geometry) {
	return (geometry.getIndex() ?? geometry.getAttribute('position')).count;
}

// Per-instance attributes can sit on the same geometry with their own count.
function isPerVertex(attribute, geometry) {
	return !attribute.isInstancedBufferAttribute && attribute.count === geometry.getAttribute('position').count;
}

// Positions as packed floats, whatever the source is (interleaved, quantized).
function packedPositions(geometry) {
	const attribute = geometry.getAttribute('position');
	const out = new Float32Array(attribute.count * 3);
	for (let i = 0; i < attribute.count; i++) {
		out[i * 3] = attribute.getX(i);
		out[i * 3 + 1] = attribute.getY(i);
		out[i * 3 + 2] = attribute.getZ(i);
	}
	return out;
}

function indexAttribute(indices, vertexCount) {
	const Type = vertexCount > 65535 ? Uint32Array : Uint16Array;
	return new BufferAttribute(indices instanceof Type ? indices : Type.from(indices), 1);
}

// A geometry with new vertices and triangles and the source's other data.
// `map(attribute, name)` makes each new per-vertex attribute.
function rebuild(source, indices, vertexCount, map) {
	const make = (attribute, name, target) => {
		const made = map(attribute, name, target);
		// A shader reads an attribute as integers only if it is marked so.
		if (attribute.gpuType && made.array.constructor === attribute.array.constructor) made.gpuType = attribute.gpuType;
		return made;
	};
	const out = new BufferGeometry();
	out.name = source.name;
	out.userData = source.userData;
	out.morphTargetsRelative = source.morphTargetsRelative;
	for (const [name, attribute] of Object.entries(source.attributes)) {
		out.setAttribute(name, isPerVertex(attribute, source) ? make(attribute, name) : attribute.clone());
	}
	for (const [name, targets] of Object.entries(source.morphAttributes)) {
		out.morphAttributes[name] = targets.map((attribute, i) => make(attribute, name, i));
	}
	out.setIndex(indexAttribute(indices, vertexCount));
	const sameCorners = indices.length === cornerCount(source);
	if (sameCorners) out.setDrawRange(source.drawRange.start, source.drawRange.count);
	for (const g of source.groups) out.addGroup(g.start, sameCorners ? g.count : indices.length, g.materialIndex);
	return out;
}

// Copy the listed vertices of an attribute, in its own number format.
function gather(attribute, vertices) {
	const { array, itemSize, normalized } = attribute;
	const stride = attribute.isInterleavedBufferAttribute ? attribute.data.stride : itemSize;
	const offset = attribute.isInterleavedBufferAttribute ? attribute.offset : 0;
	const out = new array.constructor(vertices.length * itemSize);
	for (let i = 0; i < vertices.length; i++) {
		for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = array[vertices[i] * stride + offset + k];
	}
	return new BufferAttribute(out, itemSize, normalized);
}

// An absolute 1e-4 would collapse the detail of very small models.
function defaultTolerance(positions) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i++) {
		if (positions[i] < lo[i % 3]) lo[i % 3] = positions[i];
		if (positions[i] > hi[i % 3]) hi[i % 3] = positions[i];
	}
	const diagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	return diagonal > 0 && diagonal < 1 ? DEFAULT_TOLERANCE * diagonal : DEFAULT_TOLERANCE;
}

// Give every vertex the number of the first vertex it matches: same position
// within `tolerance`, same values in the `compared` attributes, and a surface
// that does not face the other way.
function matchVertices(geometry, tolerance, compared = []) {
	const positions = packedPositions(geometry);
	const wanted = numberOr(tolerance, 0) > 0 ? Number(tolerance) : defaultTolerance(positions);

	// mergeVertices has one tolerance for all attributes, so scale positions to it.
	const scale = DEFAULT_TOLERANCE / wanted;
	const work = new BufferGeometry();
	work.setAttribute('position', new BufferAttribute(positions.map((v) => v * scale), 3));
	compared.forEach((attribute, i) => work.setAttribute(`compared${i}`, attribute));
	// Without an index in, the index that comes out has one entry per vertex.
	const classes = mergeVertices(work, DEFAULT_TOLERANCE).getIndex().array;

	const facing = new BufferGeometry();
	facing.setAttribute('position', new BufferAttribute(positions, 3));
	facing.setIndex(geometry.getIndex());
	facing.computeVertexNormals();
	const n = facing.getAttribute('normal').array;

	const NONE = 0xffffffff;
	const first = new Uint32Array(positions.length / 3).fill(NONE);
	const next = new Uint32Array(positions.length / 3).fill(NONE);
	const match = new Uint32Array(positions.length / 3);
	for (let i = 0; i < match.length; i++) {
		let rep = first[classes[i]];
		while (rep !== NONE) {
			const dot = n[i * 3] * n[rep * 3] + n[i * 3 + 1] * n[rep * 3 + 1] + n[i * 3 + 2] * n[rep * 3 + 2];
			if (!(dot <= OPPOSED)) break;
			rep = next[rep];
		}
		if (rep === NONE) {
			next[i] = first[classes[i]];
			first[classes[i]] = i;
			rep = i;
		}
		match[i] = rep;
	}
	return match;
}

function tangentSigns(tangent) {
	const signs = new Float32Array(tangent.count);
	for (let i = 0; i < tangent.count; i++) signs[i] = Math.sign(tangent.getW(i));
	return new BufferAttribute(signs, 1);
}

// ── passes ───────────────────────────────────────────────────────────────────

/**
 * Join vertices that share a position and all other data, and return indexed
 * geometry. UV seams stay split, because joining them would break the texture.
 *
 * Normals are not compared, since split normals are what faceted shading is
 * made of; if the geometry had normals, the result has new smooth ones. Pass
 * `keepNormals: true` to compare them and keep them as they are.
 *
 * @param {BufferGeometry} geometry
 * @param {number} [tolerance]  largest distance to join, default 1e-4, or 1e-4
 *   of the bounding box diagonal when that is shorter than 1
 */
export function weldGeometry(geometry, tolerance, { keepNormals = false } = {}) {
	if (!geometry.getAttribute('position')?.count) return geometry;
	const compared = [];
	for (const [name, attribute] of Object.entries(geometry.attributes)) {
		if (name === 'position' || !isPerVertex(attribute, geometry)) continue;
		if (keepNormals || (name !== 'normal' && name !== 'tangent')) compared.push(attribute);
		// Mirrored UVs share everything but the sign of the tangent.
		else if (name === 'tangent') compared.push(tangentSigns(attribute));
	}
	// Lips touch in the base shape and part in a morph target.
	for (const [name, targets] of Object.entries(geometry.morphAttributes)) {
		if (keepNormals || name !== 'normal') compared.push(...targets);
	}
	const match = matchVertices(geometry, tolerance, compared);

	const index = geometry.getIndex();
	const indices = new Uint32Array(cornerCount(geometry));
	const slot = new Int32Array(match.length).fill(-1);
	const kept = [];
	for (let i = 0; i < indices.length; i++) {
		const vertex = match[index ? index.getX(i) : i];
		if (vertex === undefined) throw new RangeError('The geometry index points past its last vertex.');
		if (slot[vertex] < 0) slot[vertex] = kept.push(vertex) - 1;
		indices[i] = slot[vertex];
	}
	const out = rebuild(geometry, indices, kept.length, (attribute) => gather(attribute, kept));
	return !keepNormals && geometry.getAttribute('normal') ? recomputeSmoothNormals(out) : out;
}

function ensureIndexed(geometry, tolerance) {
	const index = geometry.getIndex();
	if (!index) return weldGeometry(geometry, tolerance, { keepNormals: true });
	const { count } = geometry.getAttribute('position');
	for (let i = 0; i < index.count; i++) {
		if (!(index.getX(i) < count)) throw new RangeError('The geometry index points past its last vertex.');
	}
	return geometry;
}

/**
 * Replace the normals with smooth ones, in place. Vertices at the same position
 * get the same normal, so UV seams do not show as creases. `tolerance` is the
 * one of weldGeometry.
 */
export function recomputeSmoothNormals(geometry, tolerance) {
	if (!geometry.getAttribute('position')) return geometry;
	const p = packedPositions(geometry);
	const match = matchVertices(geometry, tolerance);
	const index = geometry.getIndex();
	const corners = cornerCount(geometry);
	const sums = new Float64Array(p.length);
	for (let i = 0; i + 2 < corners; i += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k) * 3);
		const [abx, aby, abz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
		const [acx, acy, acz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
		// Not normalized, so larger triangles weigh more.
		const [nx, ny, nz] = [aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx];
		for (const v of [a, b, c]) {
			const g = match[v / 3] * 3;
			sums[g] += nx;
			sums[g + 1] += ny;
			sums[g + 2] += nz;
		}
	}

	const old = geometry.getAttribute('normal');
	const normals = new Float32Array(p.length);
	for (let i = 0; i < match.length; i++) {
		const g = match[i] * 3;
		const length = Math.hypot(sums[g], sums[g + 1], sums[g + 2]);
		// A vertex with no area around it has no direction: keep what it had.
		if (length > 0) normals.set([sums[g] / length, sums[g + 1] / length, sums[g + 2] / length], i * 3);
		else normals.set(old ? [old.getX(i), old.getY(i), old.getZ(i)] : [0, 1, 0], i * 3);
	}
	geometry.setAttribute('normal', new BufferAttribute(normals, 3));
	if (geometry.getAttribute('tangent')) alignTangents(geometry);
	return geometry;
}

// Turn each tangent back to a right angle with its new normal. The sign stays,
// because its convention differs between file formats.
function alignTangents(geometry) {
	const normal = geometry.getAttribute('normal');
	const old = geometry.getAttribute('tangent');
	const out = new Float32Array(old.count * 4);
	for (let i = 0; i < old.count; i++) {
		const n = [normal.getX(i), normal.getY(i), normal.getZ(i)];
		const t = [old.getX(i), old.getY(i), old.getZ(i)];
		const dot = n[0] * t[0] + n[1] * t[1] + n[2] * t[2];
		const flat = t.map((v, k) => v - n[k] * dot);
		const length = Math.hypot(...flat);
		out.set(length > 1e-6 ? flat.map((v) => v / length) : t, i * 4);
		out[i * 4 + 3] = old.getW(i);
	}
	geometry.setAttribute('tangent', new BufferAttribute(out, 4));
}

/**
 * Laplacian smoothing: move each vertex a fraction (`lambda`, 0 to 1) toward the
 * average of its neighbours, `iterations` times (at most 100). Open borders are
 * pinned. Vertices at the same position, within `tolerance`, move together, so
 * UV seams stay closed.
 */
export function laplacianSmooth(geometry, { iterations = 1, lambda = 0.5, tolerance } = {}) {
	if (!geometry.getAttribute('position')?.count) return geometry;
	const source = ensureIndexed(geometry, tolerance);
	const geo = source === geometry ? geometry.clone() : source;
	const passes = clamp(Math.round(numberOr(iterations, 1)), 0, MAX_SMOOTH_PASSES);
	const step = clamp(numberOr(lambda, 0.5), 0, 1);
	if (!passes || !step) return recomputeSmoothNormals(geo, tolerance);

	const match = matchVertices(geo, tolerance);
	const count = match.length;
	const index = geo.getIndex();
	// Each edge as one number, sorted so that repeats are next to each other.
	const keys = new Float64Array(index.count);
	let used = 0;
	for (let i = 0; i + 2 < index.count; i += 3) {
		const [a, b, c] = [match[index.getX(i)], match[index.getX(i + 1)], match[index.getX(i + 2)]];
		if (a === b || b === c || c === a) continue;
		for (const [u, v] of [[a, b], [b, c], [c, a]]) keys[used++] = Math.min(u, v) * count + Math.max(u, v);
	}
	const sorted = keys.subarray(0, used).sort();

	const pinned = new Uint8Array(count);
	const degree = new Uint32Array(count);
	const edges = [];
	for (let i = 0; i < used; ) {
		let end = i + 1;
		while (end < used && sorted[end] === sorted[i]) end++;
		const u = Math.floor(sorted[i] / count);
		const v = sorted[i] % count;
		edges.push(u, v);
		degree[u]++;
		degree[v]++;
		// Only one triangle uses this edge: it is an open border.
		if (end - i === 1) pinned[u] = pinned[v] = 1;
		i = end;
	}

	const p = packedPositions(geo);
	const sums = new Float64Array(p.length);
	for (let pass = 0; pass < passes; pass++) {
		sums.fill(0);
		for (let e = 0; e < edges.length; e += 2) {
			const u = edges[e] * 3;
			const v = edges[e + 1] * 3;
			for (let k = 0; k < 3; k++) {
				sums[u + k] += p[v + k];
				sums[v + k] += p[u + k];
			}
		}
		for (let i = 0; i < count; i++) {
			if (pinned[i] || !degree[i]) continue;
			for (let k = i * 3; k < i * 3 + 3; k++) p[k] += step * (sums[k] / degree[i] - p[k]);
		}
	}
	for (let i = 0; i < count; i++) {
		const g = match[i];
		if (g !== i && !pinned[g] && degree[g]) p.copyWithin(i * 3, g * 3, g * 3 + 3);
	}
	geo.setAttribute('position', new BufferAttribute(p, 3));
	geo.boundingBox = null;
	geo.boundingSphere = null;
	return recomputeSmoothNormals(geo, tolerance);
}

/**
 * Split every triangle into four, `iterations` times (1 to 3). A pass that would
 * give more than `maxTriangles` is not run. Geometry with several material
 * groups is returned unchanged.
 */
export function subdivideGeometry(
	geometry,
	{ iterations = 1, maxTriangles = DEFAULT_MAX_TRIANGLES, tolerance } = {},
) {
	if (!geometry.getAttribute('position')?.count || hasMaterialGroups(geometry)) return geometry;
	const passes = clamp(Math.round(numberOr(iterations, 1)), 1, MAX_SUBDIVIDE_PASSES);
	const limit = numberOr(maxTriangles, DEFAULT_MAX_TRIANGLES);
	let geo = geometry;
	for (let pass = 0; pass < passes && geometryStats(geo).triangles * 4 <= limit; pass++) {
		geo = splitTriangles(ensureIndexed(geo, tolerance));
	}
	return geo === geometry ? geometry : recomputeSmoothNormals(geo, tolerance);
}

function splitTriangles(geometry) {
	const index = geometry.getIndex();
	const count = geometry.getAttribute('position').count;
	const parents = []; // two per new vertex
	const middles = new Map();
	const middle = (a, b) => {
		const key = Math.min(a, b) * count + Math.max(a, b);
		let vertex = middles.get(key);
		if (vertex === undefined) {
			vertex = count + parents.length / 2;
			parents.push(a, b);
			middles.set(key, vertex);
		}
		return vertex;
	};
	const triangles = Math.floor(index.count / 3);
	const indices = new Uint32Array(triangles * 12);
	for (let t = 0; t < triangles; t++) {
		const [a, b, c] = [index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2)];
		const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
		indices.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], t * 12);
	}

	const total = count + parents.length / 2;
	const skin = blendSkin(geometry, parents);
	return rebuild(geometry, indices, total, (attribute, name) => skin?.[name] ?? withMiddles(attribute, name, parents));
}

// Joint and feature numbers are names, not amounts: averaging them is wrong.
function isBlendable(attribute, name) {
	return attribute.normalized || attribute.array instanceof Float32Array || /^(position|normal|tangent|color|uv\d*)$/.test(name);
}

function withMiddles(attribute, name, parents) {
	const { count, itemSize } = attribute;
	const added = parents.length / 2;
	if (!isBlendable(attribute, name)) {
		const from = Uint32Array.from({ length: count + added }, (_, i) => (i < count ? i : parents[(i - count) * 2]));
		return gather(attribute, from);
	}
	const out = new Float32Array((count + added) * itemSize);
	for (let k = 0; k < itemSize; k++) {
		for (let i = 0; i < count; i++) out[i * itemSize + k] = attribute.getComponent(i, k);
		for (let i = 0; i < added; i++) {
			const a = out[parents[i * 2] * itemSize + k];
			const b = out[parents[i * 2 + 1] * itemSize + k];
			// The fourth tangent component is a sign.
			out[(count + i) * itemSize + k] = name === 'tangent' && k === 3 ? a : (a + b) / 2;
		}
	}
	return new BufferAttribute(out, itemSize);
}

// A new vertex can be influenced by the joints of both its parents. Add the
// weights joint by joint and keep the four strongest.
function blendSkin(geometry, parents) {
	const joints = geometry.getAttribute('skinIndex');
	const weights = geometry.getAttribute('skinWeight');
	if (!joints || !weights) return null;
	const { count } = joints;
	const added = parents.length / 2;
	const skinIndex = gather(joints, Uint32Array.from({ length: count + added }, (_, i) => (i < count ? i : 0)));
	const skinWeight = new BufferAttribute(new Float32Array((count + added) * 4), 4);
	for (let i = 0; i < count; i++) {
		for (let k = 0; k < 4; k++) skinWeight.setComponent(i, k, weights.getComponent(i, k));
	}
	for (let i = 0; i < added; i++) {
		const total = new Map();
		for (const parent of [parents[i * 2], parents[i * 2 + 1]]) {
			for (let k = 0; k < 4; k++) {
				const weight = weights.getComponent(parent, k);
				const joint = joints.getComponent(parent, k);
				if (weight > 0) total.set(joint, (total.get(joint) ?? 0) + weight);
			}
		}
		const strongest = [...total].sort((a, b) => b[1] - a[1]).slice(0, 4);
		const sum = strongest.reduce((s, [, weight]) => s + weight, 0) || 1;
		for (let k = 0; k < 4; k++) {
			skinIndex.setComponent(count + i, k, strongest[k]?.[0] ?? 0);
			skinWeight.setComponent(count + i, k, (strongest[k]?.[1] ?? 0) / sum);
		}
	}
	return { skinIndex, skinWeight };
}

/**
 * Reduce the triangle count with meshoptimizer's simplifier. `keep` is the
 * fraction to aim for, limited to 0.05 to 0.95. All vertex data is carried
 * over. Geometry with several material groups is returned unchanged.
 */
export async function decimateGeometry(geometry, { keep = 0.5, tolerance } = {}) {
	if (!geometry.getAttribute('position')?.count || hasMaterialGroups(geometry)) return geometry;
	const source = ensureIndexed(geometry, tolerance);
	const { count } = source.getAttribute('position');
	const remove = Math.floor(count * (1 - clamp(numberOr(keep, 0.5), 0.05, 0.95)));
	const index = source.getIndex();
	const corners = index.count - (index.count % 3);
	if (remove <= 0 || !corners) return geometry;

	// SimplifyModifier drops morph targets, so hand them over as attributes.
	const work = new BufferGeometry();
	// The simplifier takes only whole triangles and 16 or 32 bit numbers.
	work.setIndex(indexAttribute(index.array.slice(0, corners), count));
	for (const [name, attribute] of Object.entries(source.attributes)) {
		if (isPerVertex(attribute, source)) work.setAttribute(name, attribute);
	}
	for (const [name, targets] of Object.entries(source.morphAttributes)) {
		targets.forEach((attribute, i) => work.setAttribute(`morph:${name}:${i}`, attribute));
	}
	const simplified = await new SimplifyModifier().modify(work, remove);
	const total = simplified.getAttribute('position').count;
	return rebuild(source, simplified.getIndex().array, total, (_, name, target) =>
		simplified.getAttribute(target === undefined ? name : `morph:${name}:${target}`),
	);
}

// ── pipeline ─────────────────────────────────────────────────────────────────

/**
 * Run a spec on one geometry and return the result; the input is not changed.
 * The order is fixed: weld, decimate, subdivide, smooth, normals. Welding comes
 * first because the other passes need to know which triangles are connected.
 */
export async function refineGeometry(geometry, spec = {}) {
	return buildUp(geometry, await reduce(geometry, spec), spec);
}

// The passes that can only lower the triangle count.
async function reduce(geometry, spec) {
	const { weldTolerance: tolerance } = spec;
	let geo = geometry;
	if (spec.weld !== false) geo = weldGeometry(geo, tolerance, { keepNormals: spec.normals === false });
	if (spec.decimate) geo = await decimateGeometry(geo, { keep: spec.decimate, tolerance });
	return geo;
}

function buildUp(geometry, reduced, spec) {
	const { weldTolerance: tolerance, maxTriangles, lambda } = spec;
	let geo = reduced;
	if (spec.subdivide) geo = subdivideGeometry(geo, { iterations: spec.subdivide, maxTriangles, tolerance });
	if (spec.smooth) geo = laplacianSmooth(geo, { iterations: spec.smooth, lambda, tolerance });
	if (spec.normals !== false) geo = recomputeSmoothNormals(geo === geometry ? geometry.clone() : geo, tolerance);
	return geo;
}

// How many of the wanted subdivision passes keep the sum over all geometries
// within the limit. One count for all, so that the detail stays even.
function passesWithin(geometries, { subdivide, maxTriangles }) {
	if (!subdivide) return 0;
	const wanted = clamp(Math.round(numberOr(subdivide, 1)), 1, MAX_SUBDIVIDE_PASSES);
	const limit = numberOr(maxTriangles, DEFAULT_MAX_TRIANGLES);
	let growing = 0;
	let fixed = 0;
	for (const geometry of geometries) {
		const { triangles } = geometryStats(geometry);
		if (hasMaterialGroups(geometry)) fixed += triangles;
		else growing += triangles;
	}
	let passes = 0;
	while (passes < wanted && fixed + growing * 4 ** (passes + 1) <= limit) passes++;
	return passes;
}

/**
 * Refine every mesh under `root` and swap in the results. Meshes that share a
 * geometry still share it afterwards. `maxTriangles` counts all geometries
 * together. If one mesh fails, the scene is left as it was. A mesh that got
 * another geometry in the meantime keeps that one. Resolves to the
 * { before, after } totals of sceneStats.
 */
export async function refineScene(root, spec = {}) {
	const before = sceneStats(root);
	const meshes = [];
	root.traverse((obj) => {
		// These keep more state about their geometry than a refined copy carries.
		if (!obj.isMesh || obj.isBatchedMesh || obj.geometry?.isInstancedBufferGeometry) return;
		if (obj.geometry?.getAttribute?.('position')) meshes.push(obj);
	});
	const refined = new Map();
	for (const { geometry } of meshes) {
		if (!refined.has(geometry)) refined.set(geometry, await reduce(geometry, spec));
	}
	const subdivide = passesWithin(refined.values(), spec);
	for (const [geometry, reduced] of refined) refined.set(geometry, buildUp(geometry, reduced, { ...spec, subdivide }));
	for (const mesh of meshes) mesh.geometry = refined.get(mesh.geometry) ?? mesh.geometry;
	for (const [old, result] of refined) if (old !== result) old.dispose();
	return { before, after: sceneStats(root) };
}
