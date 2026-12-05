// Splat-to-bone binding for skinned Gaussian-splat avatars.
//
// Two halves:
//   1. Offline: computeSplatBindingFromMesh() gives every splat four bone
//      indices and four byte weights by projecting its centre onto a skinned
//      proxy mesh posed exactly as the splats were captured, and blending the
//      skin weights there.
//   2. Per frame: computeBoneSkinTransforms() turns the animated skeleton into
//      one rigid transform per bone, in the splat payload's own coordinate
//      space, ready for Spark's dual-quaternion SplatSkinning. skinSplatDQ() is
//      the CPU twin of Spark's shader, used by the tests and for bounds.
//
// Why rigid transforms written against identity rests: Spark's DQ path stores
// relQuat = inverse(restQuat) * quat and relPos = pos - restPos, which maps
// x to R x + t about the origin, not about the bone's pivot. Feeding it the
// full skin transform jointWorld(t) * inverse(jointWorld(rest)) with every
// rest left at identity makes that formula exact.

import { BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export const BINDING_TRIANGLE = 'triangle-barycentric';
export const BINDING_NEAREST_VERTEX = 'nearest-vertex';

/**
 * Collapse a bone-weight map to the four heaviest bones, quantized to bytes
 * that sum to exactly 255 (largest-remainder rounding).
 *
 * @param {Map<number, number>} map bone index to weight (any positive scale)
 * @param {Uint8Array} joints output, 4 entries written at `offset`
 * @param {Uint8Array} weights output, 4 entries written at `offset`
 * @param {number} offset
 */
export function quantizeTop4(map, joints, weights, offset) {
	const top = [...map.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4);
	if (top.length === 0) throw new Error('splat binding: a splat has no positive bone weight');
	const total = top.reduce((s, [, w]) => s + w, 0);
	const exact = top.map(([, w]) => (w / total) * 255);
	const floors = exact.map(Math.floor);
	let left = 255 - floors.reduce((s, v) => s + v, 0);
	const order = exact.map((v, i) => [v - floors[i], i]).sort((a, b) => b[0] - a[0]);
	for (let k = 0; left > 0; k = (k + 1) % order.length, left--) floors[order[k][1]]++;
	for (let k = 0; k < 4; k++) {
		joints[offset + k] = k < top.length ? top[k][0] : top[0][0];
		weights[offset + k] = k < top.length ? floors[k] : 0;
	}
}

/**
 * Bake the posed, world-space surface of one or more skinned meshes that share
 * a skeleton, with every vertex's skin weights remapped onto `bones`.
 *
 * @param {import('three').SkinnedMesh[]} meshes matrixWorld must be current
 * @param {import('three').Bone[]} bones target joint order (the skin's joints)
 */
export function bakeSkinnedSurface(meshes, bones) {
	const boneIndex = new Map(bones.map((b, i) => [b, i]));
	let vertexCount = 0;
	let indexCount = 0;
	for (const m of meshes) {
		const n = m.geometry.attributes.position.count;
		vertexCount += n;
		indexCount += m.geometry.index ? m.geometry.index.count : n;
	}
	const positions = new Float32Array(vertexCount * 3);
	const skinJoints = new Uint16Array(vertexCount * 4);
	const skinWeights = new Float32Array(vertexCount * 4);
	const index = new Uint32Array(indexCount);
	const v = new Vector3();
	let vBase = 0;
	let iAt = 0;
	for (const mesh of meshes) {
		const g = mesh.geometry;
		const si = g.attributes.skinIndex;
		const sw = g.attributes.skinWeight;
		if (!si || !sw || !mesh.skeleton) throw new Error(`splat binding: mesh "${mesh.name}" is not skinned`);
		const remap = mesh.skeleton.bones.map((b) => {
			const idx = boneIndex.get(b);
			return idx == null ? -1 : idx;
		});
		const n = g.attributes.position.count;
		for (let i = 0; i < n; i++) {
			mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
			positions.set([v.x, v.y, v.z], (vBase + i) * 3);
			let sum = 0;
			for (let k = 0; k < 4; k++) {
				const w = sw.getComponent(i, k);
				const j = remap[si.getComponent(i, k)];
				if (w > 0 && j < 0) throw new Error(`splat binding: mesh "${mesh.name}" is weighted to a bone outside the target skin`);
				skinJoints[(vBase + i) * 4 + k] = j < 0 ? 0 : j;
				skinWeights[(vBase + i) * 4 + k] = j < 0 ? 0 : w;
				sum += w;
			}
			if (sum <= 0) throw new Error(`splat binding: vertex ${i} of mesh "${mesh.name}" has no skin weight`);
		}
		if (g.index) {
			for (let i = 0; i < g.index.count; i++) index[iAt++] = g.index.getX(i) + vBase;
		} else {
			for (let i = 0; i < n; i++) index[iAt++] = i + vBase;
		}
		vBase += n;
	}
	return { positions, skinJoints, skinWeights, index };
}

/**
 * Compute per-splat bone bindings from a skinned proxy posed as the splats were
 * captured.
 *
 * @param {Float32Array} splatCenters xyz per splat, in the meshes' world space
 * @param {import('three').SkinnedMesh|import('three').SkinnedMesh[]} skinnedMesh
 * @param {object} [opts]
 * @param {'triangle-barycentric'|'nearest-vertex'} [opts.source]
 * @param {import('three').Bone[]} [opts.bones] joint order (default: the first mesh's skeleton)
 * @returns {{ joints: Uint8Array, weights: Uint8Array, distance: Float32Array }}
 *   `distance` is each splat's distance to the proxy surface (or vertex), for
 *   floater filtering and binding diagnostics.
 */
export function computeSplatBindingFromMesh(splatCenters, skinnedMesh, opts = {}) {
	const meshes = Array.isArray(skinnedMesh) ? skinnedMesh : [skinnedMesh];
	const bones = opts.bones || meshes[0]?.skeleton?.bones;
	if (!bones?.length) throw new Error('splat binding: no skeleton to bind to');
	if (bones.length > 256) throw new Error(`splat binding: ${bones.length} bones; at most 256 are supported`);
	const source = opts.source || BINDING_TRIANGLE;
	const surface = bakeSkinnedSurface(meshes, bones);
	const count = splatCenters.length / 3;
	const joints = new Uint8Array(count * 4);
	const weights = new Uint8Array(count * 4);
	const distance = new Float32Array(count);
	const map = new Map();
	const addVertex = (vi, f) => {
		for (let k = 0; k < 4; k++) {
			const w = surface.skinWeights[vi * 4 + k] * f;
			if (w > 0) {
				const j = surface.skinJoints[vi * 4 + k];
				map.set(j, (map.get(j) || 0) + w);
			}
		}
	};

	if (source === BINDING_NEAREST_VERTEX) {
		const grid = new VertexGrid(surface.positions);
		for (let i = 0; i < count; i++) {
			const { index: vi, distance: d } = grid.nearest(splatCenters[i * 3], splatCenters[i * 3 + 1], splatCenters[i * 3 + 2]);
			map.clear();
			addVertex(vi, 1);
			quantizeTop4(map, joints, weights, i * 4);
			distance[i] = d;
		}
		return { joints, weights, distance };
	}
	if (source !== BINDING_TRIANGLE) throw new Error(`splat binding: unknown binding source ${source}`);

	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(surface.positions, 3));
	geometry.setIndex(new BufferAttribute(surface.index, 1));
	const bvh = new MeshBVH(geometry);
	const p = new Vector3();
	const a = new Vector3();
	const b = new Vector3();
	const c = new Vector3();
	const bary = new Vector3();
	const hit = {};
	for (let i = 0; i < count; i++) {
		p.set(splatCenters[i * 3], splatCenters[i * 3 + 1], splatCenters[i * 3 + 2]);
		bvh.closestPointToPoint(p, hit);
		const f = hit.faceIndex;
		const ia = surface.index[f * 3];
		const ib = surface.index[f * 3 + 1];
		const ic = surface.index[f * 3 + 2];
		a.fromArray(surface.positions, ia * 3);
		b.fromArray(surface.positions, ib * 3);
		c.fromArray(surface.positions, ic * 3);
		barycentric(hit.point, a, b, c, bary);
		map.clear();
		addVertex(ia, bary.x);
		addVertex(ib, bary.y);
		addVertex(ic, bary.z);
		quantizeTop4(map, joints, weights, i * 4);
		distance[i] = hit.distance;
	}
	geometry.dispose();
	return { joints, weights, distance };
}

// Barycentric coordinates of p (already on the triangle) clamped to the
// triangle, so a degenerate face still yields a valid convex blend.
function barycentric(p, a, b, c, out) {
	const v0x = b.x - a.x, v0y = b.y - a.y, v0z = b.z - a.z;
	const v1x = c.x - a.x, v1y = c.y - a.y, v1z = c.z - a.z;
	const v2x = p.x - a.x, v2y = p.y - a.y, v2z = p.z - a.z;
	const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
	const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
	const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
	const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
	const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
	const den = d00 * d11 - d01 * d01;
	if (!(Math.abs(den) > 1e-20)) return out.set(1, 0, 0);
	let v = (d11 * d20 - d01 * d21) / den;
	let w = (d00 * d21 - d01 * d20) / den;
	v = Math.min(1, Math.max(0, v));
	w = Math.min(1 - v, Math.max(0, w));
	return out.set(1 - v - w, v, w);
}

// Uniform hash grid over vertex positions for exact nearest-vertex queries.
class VertexGrid {
	constructor(positions) {
		this.positions = positions;
		const n = positions.length / 3;
		let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
		for (let i = 0; i < n; i++) {
			const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
			if (x < minX) minX = x; if (x > maxX) maxX = x;
			if (y < minY) minY = y; if (y > maxY) maxY = y;
			if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
		}
		const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
		this.cell = extent / Math.max(1, Math.cbrt(n / 4));
		this.min = [minX, minY, minZ];
		this.cells = new Map();
		for (let i = 0; i < n; i++) {
			const key = this.key(this.ix(positions[i * 3], 0), this.ix(positions[i * 3 + 1], 1), this.ix(positions[i * 3 + 2], 2));
			let list = this.cells.get(key);
			if (!list) this.cells.set(key, (list = []));
			list.push(i);
		}
	}
	ix(v, axis) { return Math.floor((v - this.min[axis]) / this.cell); }
	key(x, y, z) { return `${x},${y},${z}`; }
	nearest(x, y, z) {
		const cx = this.ix(x, 0), cy = this.ix(y, 1), cz = this.ix(z, 2);
		let best = -1;
		let bestD2 = Infinity;
		// Grow the search shell until no unvisited cell can beat the best hit.
		for (let r = 0; r < 1e4; r++) {
			for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
				if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
				const list = this.cells.get(this.key(cx + dx, cy + dy, cz + dz));
				if (!list) continue;
				for (const i of list) {
					const ex = this.positions[i * 3] - x, ey = this.positions[i * 3 + 1] - y, ez = this.positions[i * 3 + 2] - z;
					const d2 = ex * ex + ey * ey + ez * ez;
					if (d2 < bestD2) { bestD2 = d2; best = i; }
				}
			}
			if (best >= 0 && r * this.cell >= Math.sqrt(bestD2)) break;
		}
		return { index: best, distance: Math.sqrt(bestD2) };
	}
}

const _m = new Matrix4();
const _q = new Quaternion();
const _t = new Vector3();
const _s = new Vector3();

/**
 * One rigid transform per bone, in splat payload space:
 *   T_j = splatInverse * rootInverse * bone_j.matrixWorld * restInverse_j * splatMatrix
 * written as a unit quaternion (4 floats) and a translation (3 floats).
 *
 * @param {object} p
 * @param {import('three').Object3D[]} p.bones matrixWorld must be current
 * @param {Matrix4[]} p.restInverses inverse of each bone's capture-pose matrix, scene space
 * @param {Matrix4} p.rootInverse inverse of the scene root's matrixWorld
 * @param {Matrix4} p.splatMatrix payload space to scene space
 * @param {Matrix4} p.splatInverse its inverse
 * @param {Float32Array} p.quats out, 4 per bone
 * @param {Float32Array} p.positions out, 3 per bone
 */
export function computeBoneSkinTransforms({ bones, restInverses, rootInverse, splatMatrix, splatInverse, quats, positions }) {
	for (let j = 0; j < bones.length; j++) {
		_m.multiplyMatrices(rootInverse, bones[j].matrixWorld)
			.multiply(restInverses[j])
			.premultiply(splatInverse)
			.multiply(splatMatrix);
		_m.decompose(_t, _q, _s);
		_q.normalize();
		quats[j * 4] = _q.x;
		quats[j * 4 + 1] = _q.y;
		quats[j * 4 + 2] = _q.z;
		quats[j * 4 + 3] = _q.w;
		positions[j * 3] = _t.x;
		positions[j * 3 + 1] = _t.y;
		positions[j * 3 + 2] = _t.z;
	}
}

/**
 * CPU reference of Spark's dual-quaternion splat skinning shader: blend the
 * four bones' dual quaternions by byte weight (with hemisphere alignment),
 * normalize, and apply to one splat's centre and orientation.
 *
 * @param {number[]|Float32Array} center xyz, payload space
 * @param {number[]|Float32Array} quat xyzw, the splat's orientation
 * @param {ArrayLike<number>} joints 4 bone indices
 * @param {ArrayLike<number>} weights 4 byte weights
 * @param {Float32Array} boneQuats 4 per bone (from computeBoneSkinTransforms)
 * @param {Float32Array} bonePositions 3 per bone
 * @returns {{ center: number[], quat: number[] }}
 */
export function skinSplatDQ(center, quat, joints, weights, boneQuats, bonePositions) {
	const real = [0, 0, 0, 0];
	const dual = [0, 0, 0, 0];
	for (let k = 0; k < 4; k++) {
		const w = weights[k] / 255;
		if (!(w > 0)) continue;
		const j = joints[k];
		let q = [boneQuats[j * 4], boneQuats[j * 4 + 1], boneQuats[j * 4 + 2], boneQuats[j * 4 + 3]];
		const t = [bonePositions[j * 3], bonePositions[j * 3 + 1], bonePositions[j * 3 + 2], 0];
		let d = quatMul(t, q).map((v) => v * 0.5);
		if (k > 0 && real[0] * q[0] + real[1] * q[1] + real[2] * q[2] + real[3] * q[3] < 0) {
			q = q.map((v) => -v);
			d = d.map((v) => -v);
		}
		for (let c = 0; c < 4; c++) { real[c] += w * q[c]; dual[c] += w * d[c]; }
	}
	const n = Math.hypot(real[0], real[1], real[2], real[3]);
	const r = real.map((v) => v / n);
	const du = dual.map((v) => v / n);
	const tq = quatMul(du, [-r[0], -r[1], -r[2], r[3]]);
	const t = [2 * tq[0], 2 * tq[1], 2 * tq[2]];
	const rc = quatMul(quatMul(r, [center[0], center[1], center[2], 0]), [-r[0], -r[1], -r[2], r[3]]);
	return {
		center: [rc[0] + t[0], rc[1] + t[1], rc[2] + t[2]],
		quat: quatMul(r, [quat[0], quat[1], quat[2], quat[3]]),
	};
}

/** Hamilton product of two xyzw quaternions. */
export function quatMul(a, b) {
	return [
		a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
		a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
		a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
		a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
	];
}

/**
 * The 3x3 covariance (row-major, 9 numbers) of a Gaussian with orientation
 * `quat` (xyzw) and per-axis standard deviations `scale`: R diag(s^2) R^T.
 */
export function splatCovariance(quat, scale) {
	const [x, y, z, w] = quat;
	const R = [
		1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
		2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
		2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
	];
	const s2 = [scale[0] ** 2, scale[1] ** 2, scale[2] ** 2];
	const out = new Array(9).fill(0);
	for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
		let v = 0;
		for (let k = 0; k < 3; k++) v += R[r * 3 + k] * s2[k] * R[c * 3 + k];
		out[r * 3 + c] = v;
	}
	return out;
}
