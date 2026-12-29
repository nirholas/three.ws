// Small scenes built from plain three.js meshes, and helpers to check walks.
import { BoxGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three';

export const mat = new MeshBasicMaterial();
export const START = { x: -4, y: 0, z: 0 };
export const GOAL = { x: 4, y: 0, z: 0 };
// The wall between them: x in [-0.25, 0.25], z in [-6, 6], 2 m tall.
export const WALL = { minX: -0.25, maxX: 0.25, minZ: -6, maxZ: 6 };

export function floor(size = 20) {
	const m = new Mesh(new PlaneGeometry(size, size), mat);
	m.rotation.x = -Math.PI / 2;
	m.name = 'floor';
	return m;
}

export function box(cx, cz, sx, sz, h = 2, y = 0) {
	const m = new Mesh(new BoxGeometry(sx, h, sz), mat);
	m.position.set(cx, y + h / 2, cz);
	return m;
}

export function sceneOf(...objects) {
	const scene = new Scene();
	scene.add(...objects);
	return scene;
}

export function wallScene() {
	return sceneOf(floor(), box(0, 0, WALL.maxX - WALL.minX, WALL.maxZ - WALL.minZ));
}

export const hillHeight = (x, z) => 1.5 * (Math.sin(x * 0.35) + Math.cos(z * 0.3));

export function hills(size = 20) {
	const g = new PlaneGeometry(size, size, 60, 60);
	g.rotateX(-Math.PI / 2);
	const p = g.attributes.position;
	for (let i = 0; i < p.count; i++) p.setY(i, hillHeight(p.getX(i), p.getZ(i)));
	return new Mesh(g, mat);
}

export function mark(object, mode) {
	object.userData.components = { navigable: { mode } };
	return object;
}

export function insideWall(p) {
	return p.x > WALL.minX && p.x < WALL.maxX && p.z > WALL.minZ && p.z < WALL.maxZ;
}

export function distToWall(p) {
	const dx = Math.max(WALL.minX - p.x, 0, p.x - WALL.maxX);
	const dz = Math.max(WALL.minZ - p.z, 0, p.z - WALL.maxZ);
	return Math.hypot(dx, dz);
}

/** Flat squares: `place(i)` gives the position of each. */
export function planes(count, size, place) {
	const mesh = new InstancedMesh(new PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat, count);
	for (let i = 0; i < count; i++) mesh.setMatrixAt(i, new Matrix4().makeTranslation(...place(i)));
	return mesh;
}

/** Every point along every leg, 5 cm apart. */
export function samples(path) {
	const out = [];
	for (let i = 1; i < path.length; i++) {
		const a = path[i - 1];
		const b = path[i];
		const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
		for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
	}
	return out;
}

/** A clock that runs frames at once until the walk settles. */
export function fastTicker(maxFrames = 8000, dt = 1 / 60) {
	return (cb) => {
		let stopped = false;
		for (let i = 0; i < maxFrames && !stopped; i++) cb(dt);
		return () => {
			stopped = true;
		};
	};
}
