// Splat-to-bone binding for skinned Gaussian-splat avatars.
//
// Two halves:
//   1. Offline: computeSplatBindingFromMesh() gives every splat four bone
//      indices and four byte weights by projecting its centre onto a skinned
//      proxy mesh posed exactly as the splats were captured, and blending the
//      skin weights there.
//   2. Per frame: computeBoneSkinTransforms() turns the animated skeleton into
//      one rigid transform per bone, in the splat payload's own coordinate
//      space, ready for Spark's dual-quaternion SplatSkinning.
//
// Why rigid transforms written against identity rests: Spark's DQ path stores
// relQuat = inverse(restQuat) * quat and relPos = pos - restPos, which maps
// x to R x + t about the origin, not about the bone's pivot. Feeding it the
// full skin transform jointWorld(t) * inverse(jointWorld(rest)) with every
// rest left at identity makes that formula exact.

import { BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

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
 * @param {import('three').Bone[]} [opts.bones] joint order (default: the first mesh's skeleton)
 * @returns {{ joints: Uint8Array, weights: Uint8Array, distance: Float32Array }}
 *   `distance` is each splat's distance to the proxy surface.
 */
export function computeSplatBindingFromMesh(splatCenters, skinnedMesh, opts = {}) {
	const meshes = Array.isArray(skinnedMesh) ? skinnedMesh : [skinnedMesh];
	const bones = opts.bones || meshes[0]?.skeleton?.bones;
	if (!bones?.length) throw new Error('splat binding: no skeleton to bind to');
	if (bones.length > 256) throw new Error(`splat binding: ${bones.length} bones; at most 256 are supported`);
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
		if (!Number.isFinite(p.x + p.y + p.z)) throw new Error(`splat binding: the centre of splat ${i} is not a finite position`);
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
