// Collect the triangles a navmesh bake reads from a three.js scene.
//
// Rules (the `navigable` vocabulary is the three-live trait of the same name,
// api/_lib/scene-forge/three-live-guide.md, stored as the scene component
// `userData.components.navigable = { mode }`; the Scene Forge spelling
// `userData.xr.navigable` is honoured too):
//
//   walkable (or `true`)  the object's triangles are walkable input
//   blocked               the object becomes a solid obstacle: its world box,
//                         raised to at least an agent's height, so nobody walks
//                         over or through it even when it is flat (a rug, a
//                         painted no-go zone)
//   ignore                left out entirely (decals, sky domes, triggers)
//   (no component)        static meshes are input as they are; Recast keeps
//                         the surfaces flat enough to stand on and treats the
//                         rest as walls
//
// Skinned meshes (avatars), objects with an `agent` or `character` component,
// and dynamic physics bodies never count as walkable ground. A dynamic physics
// body becomes an obstacle box where it stands at bake time; avatars are left
// out so they never block their own path.
//
// The nearest ancestor with a `navigable` setting decides for its whole
// subtree, so marking a group "blocked" blocks every mesh inside it.

import { Box3, Matrix4, Vector3 } from 'three';

export const NAV_MODES = Object.freeze(['walkable', 'blocked', 'ignore']);

const _v = new Vector3();
const _m = new Matrix4();

function normalizeMode(value) {
	if (value === true) return 'walkable';
	if (value === false) return 'ignore';
	if (typeof value === 'string' && NAV_MODES.includes(value)) return value;
	if (value && typeof value === 'object' && typeof value.mode === 'string' && NAV_MODES.includes(value.mode)) return value.mode;
	return null;
}

/** The navigable mode set directly on this object, or null. */
export function ownNavMode(object) {
	const ud = object?.userData;
	if (!ud) return null;
	return normalizeMode(ud.components?.navigable) ?? normalizeMode(ud.xr?.navigable) ?? null;
}

/** The mode that applies to an object: its own, else its nearest ancestor's. */
export function effectiveNavMode(object) {
	for (let o = object; o; o = o.parent) {
		const mode = ownNavMode(o);
		if (mode) return mode;
	}
	return null;
}

function physicsBody(object) {
	const ud = object.userData || {};
	const raw = ud.components?.physics ?? ud.xr?.physics ?? ud.xr?.rigidBody ?? ud.physics ?? null;
	if (!raw) return null;
	if (raw === true) return 'dynamic';
	if (typeof raw === 'string') return raw;
	if (typeof raw === 'object') return raw.body || raw.type || 'dynamic';
	return null;
}

// The model a skinned mesh belongs to: the lowest common ancestor of the mesh
// and its skeleton. glTF puts the armature and the skinned body side by side
// under the model root, and props (a hat on the head bone) hang off bones, so
// everything under that root is part of the avatar.
function skinnedModelRoot(mesh) {
	const bone = mesh.skeleton?.bones?.[0];
	if (!bone) return mesh;
	const chain = new Set();
	for (let o = mesh; o; o = o.parent) chain.add(o);
	for (let o = bone; o; o = o.parent) if (chain.has(o)) return o.isScene ? mesh : o;
	return mesh;
}

/** Roots of every skinned model under `root` (see skinnedModelRoot). */
export function actorRoots(root) {
	const roots = new Set();
	root.traverse((o) => {
		if (o.isSkinnedMesh) roots.add(skinnedModelRoot(o));
	});
	return roots;
}

/**
 * True for things that move on their own: avatars, agents, characters. Pass
 * `roots` from actorRoots(scene) to also catch the non-skinned parts of a
 * skinned model.
 */
export function isActor(object, roots = null) {
	for (let o = object; o; o = o.parent) {
		if (o.isSkinnedMesh || roots?.has(o)) return true;
		const c = o.userData?.components;
		if (c && (c.agent || c.character)) return true;
		const xr = o.userData?.xr;
		if (xr && (xr.agent || xr.character)) return true;
	}
	return false;
}

function isDynamicBody(object) {
	for (let o = object; o; o = o.parent) {
		const body = physicsBody(o);
		if (body) return body === 'dynamic' || body === 'kinematic';
	}
	return false;
}

function visibleInTree(object) {
	for (let o = object; o; o = o.parent) if (o.visible === false) return false;
	return true;
}

// A box as 12 triangles (outward winding), appended to the output arrays.
function pushBox(out, min, max) {
	const base = out.positions.length / 3;
	const xs = [min.x, max.x];
	const ys = [min.y, max.y];
	const zs = [min.z, max.z];
	for (let i = 0; i < 8; i++) out.positions.push(xs[i & 1], ys[(i >> 1) & 1], zs[(i >> 2) & 1]);
	// Corner i has x from bit 0, y from bit 1, z from bit 2; each quad winds so
	// its normal points out of the box (Recast reads the top as floor).
	const faces = [
		[0, 2, 3, 1],
		[4, 5, 7, 6],
		[0, 1, 5, 4],
		[2, 6, 7, 3],
		[0, 4, 6, 2],
		[1, 3, 7, 5],
	];
	for (const [a, b, c, d] of faces) out.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
}

function pushMesh(out, mesh) {
	mesh.updateWorldMatrix(true, false);
	if (!mesh.isInstancedMesh) return pushTriangles(out, mesh.geometry, mesh.matrixWorld);
	let tris = 0;
	for (let i = 0; i < mesh.count; i++) {
		mesh.getMatrixAt(i, _m);
		tris += pushTriangles(out, mesh.geometry, _m.premultiply(mesh.matrixWorld));
	}
	return tris;
}

function pushTriangles(out, geom, matrix) {
	const pos = geom?.attributes?.position;
	if (!pos || pos.count < 3) return 0;
	const base = out.positions.length / 3;
	for (let i = 0; i < pos.count; i++) {
		_v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
		out.positions.push(_v.x, _v.y, _v.z);
	}
	let tris = 0;
	if (geom.index) {
		const idx = geom.index.array;
		const start = geom.drawRange?.start ?? 0;
		const end = Math.min(idx.length, start + (Number.isFinite(geom.drawRange?.count) ? geom.drawRange.count : idx.length));
		for (let i = start; i + 2 < end; i += 3) {
			out.indices.push(base + idx[i], base + idx[i + 1], base + idx[i + 2]);
			tris++;
		}
	} else {
		for (let i = 0; i + 2 < pos.count; i += 3) {
			out.indices.push(base + i, base + i + 1, base + i + 2);
			tris++;
		}
	}
	return tris;
}

/**
 * Walk `root` and gather the bake input.
 *
 * Options: agentHeight (m, raises flat obstacles to at least this), and
 * `filter(object) -> boolean` to skip objects the caller manages itself.
 *
 * Returns { positions: Float32Array, indices: Uint32Array, bounds: [min, max]
 * as tuples, stats: { walkableMeshes, obstacles, triangles } }.
 */
export function collectNavGeometry(root, { agentHeight = 1.8, filter = null } = {}) {
	const out = { positions: [], indices: [] };
	const stats = { walkableMeshes: 0, obstacles: 0, triangles: 0 };
	const box = new Box3();
	root.updateWorldMatrix?.(true, true);
	const actors = actorRoots(root);
	root.traverse((object) => {
		if (!object.isMesh) return;
		if (filter && !filter(object)) return;
		if (!visibleInTree(object)) return;
		if (isActor(object, actors)) return;
		const mode = effectiveNavMode(object);
		if (mode === 'ignore') return;
		if (mode === 'blocked' || isDynamicBody(object)) {
			box.setFromObject(object);
			if (box.isEmpty()) return;
			const max = box.max.clone();
			max.y = Math.max(max.y, box.min.y + agentHeight * 1.5);
			pushBox(out, box.min, max);
			stats.obstacles++;
			stats.triangles += 12;
			return;
		}
		const tris = pushMesh(out, object);
		if (tris) {
			stats.walkableMeshes++;
			stats.triangles += tris;
		}
	});
	const positions = new Float32Array(out.positions);
	const indices = new Uint32Array(out.indices);
	return { positions, indices, bounds: computeBounds(positions), stats };
}

export function computeBounds(positions) {
	if (!positions.length) return null;
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i += 3) {
		for (let k = 0; k < 3; k++) {
			const v = positions[i + k];
			if (v < min[k]) min[k] = v;
			if (v > max[k]) max[k] = v;
		}
	}
	return [min, max];
}
