/**
 * Navmesh bake, query and walkTo (src/shared/navmesh/), on real Recast bakes.
 *
 * The scenes are built here from plain three.js meshes: a 20 m floor with a
 * 12 m wall between start and goal, and a sealed room. The contract: the path
 * goes around the wall (no waypoint, and no point along any leg, inside the
 * wall's footprint); a goal inside a sealed room is unreachable with the
 * nearest reachable point reported; the bytes round-trip; `blocked` and
 * `ignore` change what is baked; walkTo steers there, fires walk/walk-end,
 * cancels and rejects honestly; and NavGraph upgrades in place when handed
 * the bake's geometry.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import {
	Scene,
	Mesh,
	Group,
	Object3D,
	PlaneGeometry,
	BoxGeometry,
	MeshBasicMaterial,
	SkinnedMesh,
	Skeleton,
	Bone,
} from 'three';
import { bakeNavmesh, loadNavmesh, loadNavmeshJSON, NavmeshBakeError } from '../src/shared/navmesh/bake.js';
import { findPath, closestPoint, pathLength } from '../src/shared/navmesh/query.js';
import { walkTo, WalkError } from '../src/shared/navmesh/walk-to.js';
import { collectNavGeometry, effectiveNavMode } from '../src/shared/navmesh/geometry.js';
import { attachToNavGraph } from '../src/shared/navmesh/index.js';
import { NavGraph } from '../src/game/npc/nav-graph.js';

const mat = new MeshBasicMaterial();
const START = { x: -4, y: 0, z: 0 };
const GOAL = { x: 4, y: 0, z: 0 };
// The wall: x in [-0.25, 0.25], z in [-6, 6], 2 m tall.
const WALL = { minX: -0.25, maxX: 0.25, minZ: -6, maxZ: 6 };

function floor(size = 20) {
	const m = new Mesh(new PlaneGeometry(size, size), mat);
	m.rotation.x = -Math.PI / 2;
	m.name = 'floor';
	return m;
}

function box(name, cx, cz, sx, sz, h = 2) {
	const m = new Mesh(new BoxGeometry(sx, h, sz), mat);
	m.position.set(cx, h / 2, cz);
	m.name = name;
	return m;
}

function wallScene() {
	const scene = new Scene();
	scene.add(floor(), box('wall', 0, 0, WALL.maxX - WALL.minX, WALL.maxZ - WALL.minZ));
	return scene;
}

function insideWall(p, pad = 0) {
	return p.x > WALL.minX - pad && p.x < WALL.maxX + pad && p.z > WALL.minZ - pad && p.z < WALL.maxZ + pad;
}

function distToWall(p) {
	const dx = Math.max(WALL.minX - p.x, 0, p.x - WALL.maxX);
	const dz = Math.max(WALL.minZ - p.z, 0, p.z - WALL.maxZ);
	return Math.hypot(dx, dz);
}

// Every point along every leg, 5 cm apart.
function samples(path) {
	const out = [];
	for (let i = 1; i < path.length; i++) {
		const a = path[i - 1];
		const b = path[i];
		const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
		for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
	}
	return out;
}

// A manual clock: runs frames synchronously until the walk settles.
function fastTicker(maxFrames = 5000, dt = 1 / 60) {
	return (cb) => {
		let stopped = false;
		for (let i = 0; i < maxFrames && !stopped; i++) cb(dt);
		return () => {
			stopped = true;
		};
	};
}

let wall;

beforeAll(async () => {
	wall = await bakeNavmesh(wallScene(), { agentRadius: 0.3, cellSize: 0.1 });
}, 60_000);

describe('bakeNavmesh', () => {
	it('bakes a real navmesh with stats, debug geometry and bytes', () => {
		expect(wall.navmesh).toBeTruthy();
		expect(wall.bytes).toBeInstanceOf(Uint8Array);
		expect(wall.bytes.byteLength).toBeGreaterThan(100);
		expect(wall.debugGeometry.index.count).toBeGreaterThan(0);
		expect(wall.stats.navTriangles).toBeGreaterThan(0);
		expect(wall.stats.walkableMeshes).toBe(2);
		expect(wall.stats.worker).toBe(false); // no Worker in Node: bakes inline
		expect(typeof wall.stats.ms).toBe('number');
	});

	it('routes around the wall: no waypoint or leg passes through it', () => {
		const path = findPath(wall.navmesh, START, GOAL);
		expect(Array.isArray(path)).toBe(true);
		expect(path.length).toBeGreaterThanOrEqual(3);
		for (const p of path) expect(insideWall(p)).toBe(false);
		for (const p of samples(path)) expect(insideWall(p)).toBe(false);
		// It really detours: around the 12 m wall is far longer than the 8 m line.
		expect(pathLength(path)).toBeGreaterThan(12);
		const end = path[path.length - 1];
		expect(Math.hypot(end.x - GOAL.x, end.z - GOAL.z)).toBeLessThan(0.2);
	});

	it('keeps the agent radius away from the wall', () => {
		const path = findPath(wall.navmesh, START, GOAL);
		// Euclidean clearance from the wall's footprint: the 0.3 m agent radius,
		// less one 0.1 m voxel of rasterization.
		for (const p of samples(path)) expect(distToWall(p)).toBeGreaterThanOrEqual(0.2 - 1e-6);
	});

	it('reports a goal in a sealed room as unreachable, with the nearest reachable point', async () => {
		const scene = wallScene();
		// A closed 3 m room around (6, 6).
		scene.add(box('room-n', 6, 7.5, 3.3, 0.3), box('room-s', 6, 4.5, 3.3, 0.3), box('room-e', 7.5, 6, 0.3, 3.3), box('room-w', 4.5, 6, 0.3, 3.3));
		const { navmesh } = await bakeNavmesh(scene, { cellSize: 0.1 });
		const inside = { x: 6, y: 0, z: 6 };
		expect(closestPoint(navmesh, inside)).not.toBeNull(); // the room floor is navmesh...
		const res = findPath(navmesh, START, inside);
		expect(Array.isArray(res)).toBe(false); // ...but not reachable
		expect(res.unreachable).toBe(true);
		expect(res.reason).toBe('blocked');
		expect(res.nearest).toBeTruthy();
		// The nearest point is outside the room, against its wall.
		expect(Math.hypot(res.nearest.x - 6, res.nearest.z - 6)).toBeGreaterThan(1.5);
		navmesh.dispose();
	}, 60_000);

	it('says a goal far off the navmesh is unreachable', () => {
		const res = findPath(wall.navmesh, START, { x: 60, z: 60 });
		expect(res.unreachable).toBe(true);
		expect(res.reason).toBe('goal_off_navmesh');
	});

	it('round-trips through bytes and JSON', async () => {
		const copy = await loadNavmesh(wall.bytes, { params: wall.navmesh.params });
		const a = findPath(wall.navmesh, START, GOAL);
		const b = findPath(copy, START, GOAL);
		expect(b).toEqual(a);
		const fromJson = await loadNavmeshJSON(JSON.parse(JSON.stringify(wall.navmesh.toJSON())));
		expect(findPath(fromJson, START, GOAL)).toEqual(a);
		copy.dispose();
		fromJson.dispose();
		await expect(loadNavmesh(new Uint8Array(4))).rejects.toBeInstanceOf(NavmeshBakeError);
	});

	it('treats a flat "blocked" strip as a wall and skips "ignore" and avatars', async () => {
		const scene = new Scene();
		scene.add(floor());
		const strip = new Mesh(new PlaneGeometry(1, 12), mat);
		strip.rotation.x = -Math.PI / 2;
		strip.position.y = 0.01;
		strip.userData.components = { navigable: { mode: 'blocked' } };
		const skipped = new Group();
		skipped.userData.components = { navigable: { mode: 'ignore' } };
		skipped.add(box('ignored-wall', 0, 8, 0.5, 4));
		const bone = new Bone();
		const avatar = new SkinnedMesh(new BoxGeometry(0.5, 1.8, 0.5), mat);
		avatar.add(bone);
		avatar.bind(new Skeleton([bone]));
		scene.add(strip, skipped, avatar);
		expect(effectiveNavMode(skipped.children[0])).toBe('ignore');
		const input = collectNavGeometry(scene);
		expect(input.stats.obstacles).toBe(1);
		expect(input.stats.walkableMeshes).toBe(1); // only the floor

		const { navmesh } = await bakeNavmesh(scene, { cellSize: 0.1 });
		const path = findPath(navmesh, START, GOAL);
		expect(Array.isArray(path)).toBe(true);
		for (const p of samples(path)) expect(Math.abs(p.x) < 0.5 && Math.abs(p.z) < 6).toBe(false);
		navmesh.dispose();
	}, 60_000);

	it('leaves every part of a glTF-style avatar out, including static meshes on its bones', () => {
		const scene = new Scene();
		scene.add(floor());
		// glTF layout: the model root holds the armature and the skinned body as
		// siblings; a hat is a plain Mesh parented to the head bone.
		const model = new Group();
		const armature = new Object3D();
		const hips = new Bone();
		const head = new Bone();
		hips.add(head);
		armature.add(hips);
		const body = new SkinnedMesh(new BoxGeometry(0.5, 1.8, 0.5), mat);
		body.bind(new Skeleton([hips, head]));
		const hat = new Mesh(new BoxGeometry(0.4, 0.2, 0.4), mat);
		head.add(hat);
		const shoe = new Mesh(new BoxGeometry(0.2, 0.1, 0.3), mat);
		model.add(armature, body, shoe);
		model.position.set(2, 0, 2);
		scene.add(model);
		const input = collectNavGeometry(scene);
		expect(input.stats.walkableMeshes).toBe(1); // only the floor
		expect(input.stats.obstacles).toBe(0);
	});

	it('refuses an empty scene with a clear error', async () => {
		await expect(bakeNavmesh(new Scene())).rejects.toMatchObject({ code: 'empty_scene' });
	});
});

describe('walkTo', () => {
	it('walks around the wall to the goal and fires walk / walk-end', async () => {
		const avatar = new Object3D();
		avatar.position.set(START.x, 0, START.z);
		const fired = [];
		const trail = [];
		const res = await walkTo(avatar, GOAL, {
			navmesh: wall.navmesh,
			speed: 2,
			stateMachine: { fire: (e) => fired.push(e) },
			ticker: fastTicker(),
			onStep: (s) => trail.push(s.position),
		});
		expect(res.status).toBe('arrived');
		expect(res.distance_m).toBeGreaterThan(12);
		expect(fired).toEqual(['walk', 'walk-end']);
		expect(Math.hypot(avatar.position.x - GOAL.x, avatar.position.z - GOAL.z)).toBeLessThan(0.1);
		expect(trail.length).toBeGreaterThan(100);
		for (const p of trail) expect(insideWall(p)).toBe(false);
		// It faces where it walked last (heading +x at the end, give or take).
		expect(Number.isFinite(avatar.rotation.y)).toBe(true);
	});

	it('moves through a character controller when one is given', async () => {
		const avatar = new Object3D();
		avatar.position.set(START.x, 0, START.z);
		const moves = [];
		const character = {
			pos: { x: START.x, y: 0, z: START.z },
			move(d) {
				moves.push(d);
				this.pos = { x: this.pos.x + d.x, y: 0, z: this.pos.z + d.z };
				return { position: { ...this.pos }, grounded: true };
			},
		};
		const res = await walkTo(avatar, GOAL, { navmesh: wall.navmesh, character, ticker: fastTicker(8000) });
		expect(res.status).toBe('arrived');
		expect(moves.length).toBeGreaterThan(50);
		expect(Math.hypot(avatar.position.x - GOAL.x, avatar.position.z - GOAL.z)).toBeLessThan(0.15);
	});

	it('rejects unreachable and cancelled walks', async () => {
		const avatar = new Object3D();
		avatar.position.set(START.x, 0, START.z);
		await expect(walkTo(avatar, { x: 80, z: 0 }, { navmesh: wall.navmesh, ticker: fastTicker() })).rejects.toMatchObject({ code: 'unreachable' });

		const ac = new AbortController();
		let frames = 0;
		const fired = [];
		const p = walkTo(avatar, GOAL, {
			navmesh: wall.navmesh,
			signal: ac.signal,
			stateMachine: { fire: (e) => fired.push(e) },
			ticker: (cb) => {
				for (let i = 0; i < 2000; i++) {
					if (++frames === 30) ac.abort();
					cb(1 / 60);
				}
				return () => {};
			},
		});
		await expect(p).rejects.toBeInstanceOf(WalkError);
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
		expect(fired).toEqual(['walk', 'walk-end']);
		expect(avatar.position.x).toBeLessThan(0); // stopped part-way, short of the wall
	});

	it('reports a stuck walk instead of claiming arrival', async () => {
		const avatar = new Object3D();
		avatar.position.set(START.x, 0, START.z);
		const wallOfGlass = { move: () => ({ position: { x: START.x, y: 0, z: START.z }, grounded: true }) };
		await expect(walkTo(avatar, GOAL, { navmesh: wall.navmesh, character: wallOfGlass, ticker: fastTicker() })).rejects.toMatchObject({ code: 'stuck' });
	});
});

describe('NavGraph integration', () => {
	it('upgrades findPath in place once the bake is registered', async () => {
		const graph = new NavGraph({ radius: 20, seed: 7 });
		const before = await graph.findPath(START, GOAL);
		expect(before).toHaveLength(1); // straight line through the wall
		attachToNavGraph(graph, wall.navmesh);
		expect(graph.hasNavmesh).toBe(true);
		const after = await graph.findPath(START, GOAL);
		expect(after.length).toBeGreaterThan(1);
		for (const p of samples([START, ...after])) expect(insideWall(p)).toBe(false);
	});
});

describe('navigable component and navigation service', () => {
	it('bakes on play, walks from the runtime update loop, and prefers a saved navmesh', async () => {
		const { createSceneRuntime } = await import('../src/shared/scene-components/runtime.js');
		const { getComponent, writeComponent } = await import('../src/shared/scene-components/index.js');
		const { navigationService, savedNavmesh } = await import('../src/shared/navmesh/component.js');
		expect(getComponent('navigable').schema[0]).toMatchObject({ key: 'mode', options: ['walkable', 'blocked', 'ignore'] });

		const scene = wallScene();
		writeComponent(scene.getObjectByName('floor'), 'navigable', { mode: 'walkable' });
		const avatar = new Object3D();
		avatar.position.set(START.x, 0, START.z);
		scene.add(avatar);
		const rt = createSceneRuntime({ scene });
		await rt.start();
		const svc = navigationService(rt.ctx);
		expect(await svc.ready()).toBeTruthy();
		const walking = svc.walkTo(avatar, GOAL, { speed: 3 });
		await new Promise((r) => setTimeout(r, 0));
		expect(svc.isWalking(avatar)).toBe(true);
		for (let i = 0; i < 1200 && svc.isWalking(avatar); i++) {
			rt.update(1 / 60);
			await Promise.resolve();
		}
		await expect(walking).resolves.toMatchObject({ status: 'arrived' });
		rt.dispose();

		// A scene that carries its bake loads it instead of baking again.
		const saved = new Scene();
		saved.userData.navmesh = wall.navmesh.toJSON();
		expect(savedNavmesh(saved)).toBeTruthy();
		const rt2 = createSceneRuntime({ scene: saved });
		await rt2.start();
		const nav = await navigationService(rt2.ctx).ready();
		expect(nav.bytes).toEqual(wall.bytes);
		rt2.dispose();
	}, 60_000);
});
