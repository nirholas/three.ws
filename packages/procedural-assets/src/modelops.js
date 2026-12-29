// Simpler copies of a mesh: fewer triangles (meshoptimizer's simplifier, in
// WebAssembly) and convex hulls for collision.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

/** Turns every attribute into plain Float32, also quantized and interleaved ones. */
export function toFloatAttributes(geo) {
	for (const name of Object.keys(geo.attributes)) {
		const a = geo.getAttribute(name);
		if (a.isBufferAttribute && !a.isInterleavedBufferAttribute && a.array instanceof Float32Array && !a.normalized) continue;
		const out = new Float32Array(a.count * a.itemSize);
		for (let i = 0; i < a.count; i++) {
			out[i * a.itemSize] = a.getX(i);
			if (a.itemSize > 1) out[i * a.itemSize + 1] = a.getY(i);
			if (a.itemSize > 2) out[i * a.itemSize + 2] = a.getZ(i);
			if (a.itemSize > 3) out[i * a.itemSize + 3] = a.getW(i);
		}
		geo.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
	}
	return geo;
}

export function triangleCount(geo) {
	return (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
}

/**
 * Simplified copy of a geometry at `ratio` of its triangles. Borders (and so
 * UV seams, where glTF splits vertices) stay locked first; if that cannot reach
 * the target, a second pass lets them move. Faceted meshes, where every edge is
 * split, stay as they are.
 */
export async function simplifyGeometry(geo, ratio) {
	await MeshoptSimplifier.ready;
	const g = geo.index ? geo : mergeVertices(toFloatAttributes(geo.clone()), 1e-6);
	const { position } = g.attributes;
	const packed = position.array instanceof Float32Array && position.itemSize === 3 && !position.isInterleavedBufferAttribute;
	const positions = packed ? position.array : toFloatAttributes(g.clone()).attributes.position.array;
	const indices = new Uint32Array(g.index.array);
	const target = Math.max(3, Math.floor((indices.length * ratio) / 3) * 3);
	let [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.02, ['LockBorder']);
	if (out.length > target * 1.5) [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.08, []);
	const result = g.clone();
	result.setIndex(new THREE.BufferAttribute(out, 1));
	return result;
}

/** Parts → simplified parts (same materials). */
export async function simplifyParts(parts, ratio) {
	const out = [];
	for (const p of parts) out.push({ ...p, geometry: await simplifyGeometry(p.geometry, ratio) });
	return out;
}

/**
 * A convex hull around the parts for collision, simplified when it has more
 * than 256 triangles. Large parts are sampled (at most about 8,000 points
 * each), so small tips can stick out.
 */
export async function convexHull(parts) {
	const { ConvexGeometry } = await import('three/addons/geometries/ConvexGeometry.js');
	const pts = [];
	for (const p of parts) {
		const pos = p.geometry.attributes.position;
		const step = Math.max(1, Math.floor(pos.count / 4000));
		for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i));
	}
	let hull = new ConvexGeometry(pts);
	if (hull.attributes.position.count > 256 * 3) {
		const merged = mergeVertices(hull.deleteAttribute('normal').deleteAttribute('uv'));
		hull = await simplifyGeometry(merged, Math.min(1, 512 / triangleCount(merged)));
		hull.computeVertexNormals();
	}
	return hull;
}
