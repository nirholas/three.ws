// Carry a model's color across a repair.
//
// Repair (api/_lib/print/repair.js) rebuilds the surface: Manifold re-emits the
// vertices, and the voxel path resamples the whole triangulation, so nothing of
// the source's per-vertex color survives by index. This puts it back by
// geometry: each repaired vertex takes the color of the closest point on the
// source surface, interpolated across that source triangle, or read from its
// base-color texture at the interpolated UV when the source was textured.
//
// Closest point on a triangle, not closest source vertex: a low-poly source has
// a handful of vertices per flat part, and the vertex nearest to a point in the
// middle of a large face is often a corner of the neighbouring part.

import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { sampleTexel } from './mesh-io.js';

/**
 * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number>, colors: Uint8Array|null,
 *           surface?: { uvs: Float32Array, tints: Uint8Array, triTexture: Int32Array, textures: object[] } | null }} source
 *   a mesh from loadMesh (glTF meters)
 * @param {ArrayLike<number>} targetPositions  the repaired vertices
 * @param {{ scale?: number }} [opts]  the uniform scale already applied to the
 *   target (repaired meshes are scaled to the ordered size before hollowing)
 * @returns {Uint8Array|null}  per-target-vertex sRGB bytes, or null when the
 *   source carries no color
 */
export function transferColors(source, targetPositions, { scale = 1 } = {}) {
	const { positions, indices, colors, surface } = source;
	if (!colors || !indices?.length || !targetPositions?.length) return null;

	// Unroll the soup so vertex 3t+k is corner k of source triangle t. MeshBVH
	// reorders the index it builds, and the unrolled ids are what let a hit's
	// face lead back to the original triangle (and its texture).
	const triCount = indices.length / 3;
	const unrolled = new Float32Array(triCount * 9);
	for (let i = 0; i < indices.length; i += 1) {
		const v = indices[i] * 3;
		unrolled[i * 3] = positions[v];
		unrolled[i * 3 + 1] = positions[v + 1];
		unrolled[i * 3 + 2] = positions[v + 2];
	}
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(unrolled, 3));
	const bvh = new MeshBVH(geometry);
	const index = geometry.index.array;

	const uvs = surface?.uvs;
	const tints = surface?.tints;
	const triTexture = surface?.triTexture;
	const textures = surface?.textures || [];
	const inv = scale > 0 ? 1 / scale : 1;

	const out = new Uint8Array(targetPositions.length);
	const query = new Vector3();
	const hit = { point: new Vector3(), distance: 0, faceIndex: 0 };
	const a = new Vector3();
	const b = new Vector3();
	const c = new Vector3();
	const weights = [0, 0, 0];

	for (let v = 0; v < targetPositions.length; v += 3) {
		query.set(targetPositions[v] * inv, targetPositions[v + 1] * inv, targetPositions[v + 2] * inv);
		if (!bvh.closestPointToPoint(query, hit)) continue;
		const face = hit.faceIndex * 3;
		const t = Math.floor(index[face] / 3);
		const ia = indices[t * 3];
		const ib = indices[t * 3 + 1];
		const ic = indices[t * 3 + 2];
		a.fromArray(positions, ia * 3);
		b.fromArray(positions, ib * 3);
		c.fromArray(positions, ic * 3);
		barycentric(hit.point, a, b, c, weights);
		const [wa, wb, wc] = weights;

		const img = triTexture && triTexture[t] >= 0 ? textures[triTexture[t]] : null;
		let r;
		let g;
		let bl;
		if (img) {
			const u = uvs[ia * 2] * wa + uvs[ib * 2] * wb + uvs[ic * 2] * wc;
			const w = uvs[ia * 2 + 1] * wa + uvs[ib * 2 + 1] * wb + uvs[ic * 2 + 1] * wc;
			const [tr, tg, tb] = sampleTexel(img, u, w);
			r = (tr * (tints[ia * 3] * wa + tints[ib * 3] * wb + tints[ic * 3] * wc)) / 255;
			g = (tg * (tints[ia * 3 + 1] * wa + tints[ib * 3 + 1] * wb + tints[ic * 3 + 1] * wc)) / 255;
			bl = (tb * (tints[ia * 3 + 2] * wa + tints[ib * 3 + 2] * wb + tints[ic * 3 + 2] * wc)) / 255;
		} else {
			r = colors[ia * 3] * wa + colors[ib * 3] * wb + colors[ic * 3] * wc;
			g = colors[ia * 3 + 1] * wa + colors[ib * 3 + 1] * wb + colors[ic * 3 + 1] * wc;
			bl = colors[ia * 3 + 2] * wa + colors[ib * 3 + 2] * wb + colors[ic * 3 + 2] * wc;
		}
		out[v] = clampByte(r);
		out[v + 1] = clampByte(g);
		out[v + 2] = clampByte(bl);
	}
	geometry.dispose();
	return out;
}

function clampByte(x) {
	return Math.max(0, Math.min(255, Math.round(x)));
}

/** Barycentric weights of `p` (already on the triangle) in triangle abc. */
function barycentric(p, a, b, c, out) {
	const v0x = b.x - a.x;
	const v0y = b.y - a.y;
	const v0z = b.z - a.z;
	const v1x = c.x - a.x;
	const v1y = c.y - a.y;
	const v1z = c.z - a.z;
	const v2x = p.x - a.x;
	const v2y = p.y - a.y;
	const v2z = p.z - a.z;
	const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
	const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
	const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
	const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
	const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
	const denom = d00 * d11 - d01 * d01;
	if (!(Math.abs(denom) > 1e-30)) {
		// A degenerate sliver: take its first corner's color.
		out[0] = 1;
		out[1] = 0;
		out[2] = 0;
		return out;
	}
	const wb = Math.min(1, Math.max(0, (d11 * d20 - d01 * d21) / denom));
	const wc = Math.min(1, Math.max(0, (d00 * d21 - d01 * d20) / denom));
	const sum = Math.min(1, wb + wc);
	const scaleBack = wb + wc > 1 ? 1 / (wb + wc) : 1;
	out[1] = wb * scaleBack;
	out[2] = wc * scaleBack;
	out[0] = 1 - sum;
	return out;
}
