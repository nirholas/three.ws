// Collect the triangles a navmesh bake reads from a three.js scene.
//
// An object says how it counts in `userData.components.navigable`, as a mode
// string or `{ mode }` (`userData.xr.navigable` is read too):
//
//   walkable (or `true`)  the object's triangles are walkable input
//   blocked               the object becomes a solid obstacle: its world box,
//                         raised to at least an agent's height, so nobody walks
//                         over or through it even when it is flat (a rug, a
//                         painted no-go zone)
//   ignore (or `false`)   left out entirely (decals, sky domes, triggers)
//   (not set)             static meshes are input as they are; Recast keeps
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
//
// BatchedMesh is not supported and is left out.

import { Box3, Matrix4, Vector3 } from 'three';
import { BAKE_DEFAULTS, computeBounds, NavmeshBakeError } from './bake-core.js';

export const NAV_MODES = Object.freeze(['walkable', 'blocked', 'ignore']);

/** Default ceiling on the triangles collected from one scene. */
export const MAX_TRIANGLES = 5_000_000;

const _v = new Vector3();
const _m = new Matrix4();
const _box = new Box3();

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
// everything under that root is part of the avatar. When that ancestor is the
// whole level, only the mesh and its armature are.
function skinnedModelRoots(mesh, level) {
	const bone = mesh.skeleton?.bones?.[0];
	if (!bone) return [mesh];
	const chain = new Set();
	for (let o = mesh; o; o = o.parent) chain.add(o);
	let armature = bone;
	for (let o = bone; o; armature = o, o = o.parent) {
		if (chain.has(o)) return o === level || o.isScene ? [mesh, armature] : [o];
	}
	return [mesh];
}

/** Roots of every skinned model under `root` (see skinnedModelRoots). */
export function actorRoots(root) {
	const roots = new Set();
	root.traverse((o) => {
		if (o.isSkinnedMesh) for (const r of skinnedModelRoots(o, root)) roots.add(r);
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

// A solid box, appended to the output arrays. Nothing on or in it may count as
// floor. Recast takes a triangle for floor when it faces up, so the top faces
// down; and it sees only surfaces, so the hollow inside is divided by upright
// walls too close together to stand between.
function pushObstacle(out, { min, max, walls }) {
	const base = out.positions.length / 3;
	const xs = [min.x, max.x];
	const ys = [min.y, max.y];
	const zs = [min.z, max.z];
	for (let i = 0; i < 8; i++) out.positions.push(xs[i & 1], ys[(i >> 1) & 1], zs[(i >> 2) & 1]);
	// Corner i has x from bit 0, y from bit 1, z from bit 2.
	const faces = [
		[0, 2, 3, 1],
		[4, 5, 7, 6],
		[0, 1, 5, 4],
		[2, 3, 7, 6],
		[0, 4, 6, 2],
		[1, 3, 7, 5],
	];
	for (const [a, b, c, d] of faces) out.indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
	const alongX = max.x - min.x > max.z - min.z;
	for (let i = 1; i <= walls; i++) {
		const at = out.positions.length / 3;
		const t = i / (walls + 1);
		const x = min.x + (max.x - min.x) * t;
		const z = min.z + (max.z - min.z) * t;
		const [x0, z0, x1, z1] = alongX ? [min.x, z, max.x, z] : [x, min.z, x, max.z];
		out.positions.push(x0, min.y, z0, x1, min.y, z1, x1, max.y, z1, x0, max.y, z0);
		out.indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
	}
}

// The world box of each instance (or of the one mesh), without its children:
// they are visited on their own.
function eachObstacle(mesh, agentHeight, agentRadius, fn) {
	const geom = mesh.geometry;
	if (!geom?.attributes?.position) return;
	if (!geom.boundingBox) geom.computeBoundingBox();
	eachMatrix(mesh, (matrix) => {
		_box.copy(geom.boundingBox).applyMatrix4(matrix);
		if (_box.isEmpty()) return;
		const min = _box.min.clone();
		const max = _box.max.clone();
		max.y = Math.max(max.y, min.y + agentHeight * 1.5);
		// One agent radius apart, all the floor between two walls is too close to
		// one of them, however tall the box is.
		const walls = Math.max(0, Math.ceil(Math.min(max.x - min.x, max.z - min.z) / agentRadius) - 1);
		fn({ min, max, walls });
	});
}

function eachMatrix(mesh, fn) {
	if (!mesh.isInstancedMesh) return fn(mesh.matrixWorld);
	for (let i = 0; i < mesh.count; i++) {
		mesh.getMatrixAt(i, _m);
		fn(_m.premultiply(mesh.matrixWorld));
	}
}

function pushMesh(out, mesh) {
	let tris = 0;
	eachMatrix(mesh, (matrix) => {
		tris += pushTriangles(out, mesh.geometry, matrix);
	});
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
	const idx = geom.index?.array;
	const { start, end } = drawnRange(geom);
	// A mirroring matrix turns every triangle over; swap two corners to turn it
	// back, or a mirrored floor would face down.
	const [second, third] = matrix.determinant() < 0 ? [2, 1] : [1, 2];
	const vertex = (i) => {
		const v = idx ? idx[i] : i;
		// Reported by the bake as bad geometry; `base + v` could hit a real vertex.
		return v < pos.count ? base + v : 0xffffffff;
	};
	let tris = 0;
	for (let i = start; i + 2 < end; i += 3) {
		out.indices.push(vertex(i), vertex(i + second), vertex(i + third));
		tris++;
	}
	return tris;
}

function drawnRange(geom) {
	const total = geom.index ? geom.index.count : (geom.attributes.position?.count ?? 0);
	const { start = 0, count = Infinity } = geom.drawRange ?? {};
	return { start, end: Math.min(total, start + count) };
}

/**
 * Walk `root` and gather the bake input.
 *
 * Options: agentHeight (m, raises flat obstacles to at least this) and
 * agentRadius (m), both the same as for the bake,
 * `filter(object) -> boolean` to skip meshes the caller manages itself, and
 * maxTriangles, above which it throws 'too_large'.
 *
 * Returns { positions: Float32Array, indices: Uint32Array, bounds: [min, max]
 * as tuples, stats: { walkableMeshes, obstacles, triangles } }.
 */
export function collectNavGeometry(root, { agentHeight = BAKE_DEFAULTS.agentHeight, agentRadius = BAKE_DEFAULTS.agentRadius, filter = null, maxTriangles = MAX_TRIANGLES } = {}) {
	const out = { positions: [], indices: [] };
	const stats = { walkableMeshes: 0, obstacles: 0, triangles: 0 };
	const obstacles = [];
	root.updateWorldMatrix?.(true, true);
	const actors = actorRoots(root);
	// Before the triangles are copied: a small file can ask for a great many
	// instances of a large mesh.
	const checkSize = (more) => {
		if (stats.triangles + more > maxTriangles) {
			throw new NavmeshBakeError('too_large', `This scene has more than ${maxTriangles} triangles: mark detailed objects "ignore" or "blocked".`);
		}
	};
	root.traverse((object) => {
		if (!object.isMesh || object.isBatchedMesh) return;
		if (filter && !filter(object)) return;
		if (!visibleInTree(object)) return;
		if (isActor(object, actors)) return;
		const mode = effectiveNavMode(object);
		if (mode === 'ignore') return;
		if (mode === 'blocked' || isDynamicBody(object)) {
			eachObstacle(object, agentHeight, agentRadius, (obstacle) => {
				const tris = 12 + obstacle.walls * 2;
				checkSize(tris);
				obstacles.push(obstacle);
				stats.triangles += tris;
			});
			return;
		}
		const { start, end } = drawnRange(object.geometry);
		const size = Math.max(end - start, object.geometry.attributes.position?.count ?? 0);
		checkSize((size / 3) * (object.isInstancedMesh ? object.count : 1));
		const tris = pushMesh(out, object);
		if (tris) {
			stats.walkableMeshes++;
			stats.triangles += tris;
		}
	});
	// After all the ground: where two surfaces share a cell, Recast lets the
	// later one decide whether it is floor.
	for (const obstacle of obstacles) pushObstacle(out, obstacle);
	stats.obstacles = obstacles.length;
	const positions = new Float32Array(out.positions);
	const indices = new Uint32Array(out.indices);
	return { positions, indices, bounds: computeBounds(positions), stats };
}
