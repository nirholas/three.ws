// Baking, paths, saving and loading, on real Recast bakes.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Scene } from 'three';
import * as kit from '../src/index.js';
import { recastConfig } from '../src/bake-core.js';
import { allLinked } from '../src/validate.js';
import { GOAL, START, box, distToWall, floor, hillHeight, hills, insideWall, planes, samples, sceneOf, wallScene } from './support/scenes.js';

const { bakeNavmesh, bakeNavmeshArrays, closestPoint, collectNavGeometry, findPath, loadNavmesh, loadNavmeshJSON, pathLength } = kit;

let wall;
before(async () => {
	wall = await bakeNavmesh(wallScene());
});

describe('bake', () => {
	it('gives a navmesh with stats, debug geometry and bytes', () => {
		assert.ok(wall.bytes instanceof Uint8Array && wall.bytes.byteLength > 100);
		assert.ok(wall.debugGeometry.index.count > 0);
		assert.ok(wall.stats.navTriangles > 0);
		assert.equal(wall.stats.walkableMeshes, 2);
		assert.equal(wall.stats.worker, false); // no Worker in Node
		assert.equal(typeof wall.stats.ms, 'number');
	});

	it('turns whole numbers of voxels into exactly that many', () => {
		assert.equal(recastConfig({}).walkableClimb, 7); // 0.35 / 0.05
		assert.equal(recastConfig({ agentHeight: 0.6, cellSize: 0.4 }).walkableHeight, 3);
		for (let n = 1; n <= 40; n++) {
			const c = recastConfig({ maxClimb: n * 0.05, agentRadius: n * 0.1, agentHeight: 0.2 + n * 0.05 });
			assert.deepEqual([c.walkableClimb, c.walkableRadius, c.walkableHeight], [n, n, n + 4]);
		}
	});

	it('follows the height of hilly ground', async () => {
		const { navmesh } = await bakeNavmesh(sceneOf(hills()));
		let worst = 0;
		for (let x = -9; x <= 9; x += 0.7) {
			for (let z = -9; z <= 9; z += 0.7) {
				const p = closestPoint(navmesh, { x, y: hillHeight(x, z), z }, { maxSnap: 0.1 });
				if (p) worst = Math.max(worst, Math.abs(p.y - hillHeight(x, z)));
			}
		}
		assert.ok(worst > 0 && worst < 0.3, `off by ${worst} m`);
		navmesh.dispose();
	});

	it('refuses an empty scene', async () => {
		await assert.rejects(bakeNavmesh(new Scene()), { code: 'empty_scene' });
		await assert.rejects(bakeNavmeshArrays({}), { code: 'empty_scene' });
		await assert.rejects(bakeNavmeshArrays({ positions: new Float32Array(9) }), { code: 'empty_scene' });
	});

	it('says when nothing is walkable', async () => {
		const ceiling = floor();
		ceiling.rotation.x = Math.PI / 2;
		await assert.rejects(bakeNavmesh(sceneOf(ceiling)), { code: 'no_walkable_area' });
	});

	it('refuses a grid that is too large, before baking', async () => {
		await assert.rejects(bakeNavmesh(sceneOf(floor(20000))), { code: 'too_large' });
		await assert.rejects(bakeNavmesh(wallScene(), {}, { maxCells: 1000 }), { code: 'too_large' });
	});

	it('counts surfaces above each other towards the size and the estimate', async () => {
		const stack = (n) => sceneOf(planes(n, 10, (i) => [0, i * 2, 0]));
		const one = await bakeNavmesh(stack(1), {}, { maxCells: 11_000 });
		const four = await bakeNavmesh(stack(4));
		assert.equal(four.stats.cells, one.stats.cells);
		assert.ok(four.stats.estimateMs > one.stats.estimateMs * 3.5);
		await assert.rejects(bakeNavmesh(stack(4), {}, { maxCells: 11_000 }), { code: 'too_large' });
		await assert.rejects(bakeNavmesh(sceneOf(planes(400, 60, (i) => [0, i * 0.2, 0]))), { code: 'too_large' });
		// Slivers: next to no area, but each fills a line of 100 cells.
		const positions = new Float32Array(Array.from({ length: 200 }, (_, i) => [0, i, 0, 10, i, 0, 0, i, 0.001]).flat());
		await assert.rejects(bakeNavmeshArrays({ positions, indices: Uint32Array.from({ length: 600 }, (_, i) => i) }, {}, { maxCells: 11_000 }), { code: 'too_large' });
	});

	it('knows when Recast ran out of numbers for links', () => {
		assert.equal(allLinked(wall.bytes), true);
		// A save with nothing but these polygons, given as lists of vertices.
		const save = (...groups) => {
			const polys = groups.flatMap(([count, vertices]) => Array(count).fill(vertices));
			const bytes = new Uint8Array(148 + polys.length * 32);
			const view = new DataView(bytes.buffer);
			view.setInt32(72, polys.length, true);
			polys.forEach((vertices, p) => {
				vertices.forEach((v, i) => view.setUint16(148 + p * 32 + 4 + i * 2, v, true));
				bytes[148 + p * 32 + 30] = vertices.length;
			});
			return bytes;
		};
		const five = [0, 1, 2, 3, 4, 5]; // five edges from a lower to a higher vertex
		const one = [2, 1, 0];
		assert.equal(allLinked(save([13_107, five])), true); // 65,535 edges
		assert.equal(allLinked(save([13_107, five], [1, one])), false);
		assert.equal(allLinked(save([32_767, one])), true);
		assert.equal(allLinked(save([32_768, one])), false);
	});

	it('takes only ground up to maxSlope for floor', async () => {
		const ramp = floor();
		ramp.rotation.x += (30 * Math.PI) / 180;
		const { navmesh } = await bakeNavmesh(sceneOf(ramp), { maxSlope: 40, cellSize: 0.2 });
		navmesh.dispose();
		await assert.rejects(bakeNavmesh(sceneOf(ramp), { maxSlope: 20, cellSize: 0.2 }), { code: 'no_walkable_area' });
	});

	it('moves parameters into their range', () => {
		const p = kit.normalizeBakeParams({ cellSize: 0.001, agentHeight: 50, agentRadius: 0, maxClimb: -1, maxSlope: 90 });
		assert.deepEqual(p, { cellSize: 0.02, agentHeight: 10, agentRadius: 0.05, maxClimb: 0, maxSlope: 89 });
	});

	it('refuses geometry Recast would read out of bounds', async () => {
		const positions = new Float32Array([0, 0, 0, 0, 0, 5, 5, 0, 0]);
		await assert.rejects(bakeNavmeshArrays({ positions, indices: new Uint32Array([0, 1, 4000000000]) }), { code: 'bad_geometry' });
		await assert.rejects(bakeNavmeshArrays({ positions, indices: new Uint32Array([0, 1]) }), { code: 'bad_geometry' });
		const broken = collectNavGeometry(wallScene());
		broken.positions[0] = NaN;
		await assert.rejects(bakeNavmeshArrays(broken), { code: 'bad_geometry' });
	});

	it('refuses an agent radius too large for the voxels', async () => {
		await assert.rejects(bakeNavmesh(sceneOf(floor(4)), { agentRadius: 4, cellSize: 0.025 }), { code: 'bad_params' });
	});

	it('refuses parameters that are not numbers', async () => {
		await assert.rejects(bakeNavmesh(wallScene(), { cellSize: 'small' }), { code: 'bad_params' });
	});

	it('does not start when it is already cancelled', async () => {
		await assert.rejects(bakeNavmesh(wallScene(), {}, { signal: AbortSignal.abort() }), { code: 'cancelled' });
	});
});

describe('findPath', () => {
	it('goes around the wall and keeps the agent radius away from it', () => {
		const path = findPath(wall.navmesh, START, GOAL);
		assert.ok(Array.isArray(path) && path.length >= 3);
		for (const p of samples(path)) assert.ok(!insideWall(p) && distToWall(p) >= 0.2 - 1e-6);
		assert.ok(pathLength(path) > 12);
		const end = path.at(-1);
		assert.ok(Math.hypot(end.x - GOAL.x, end.z - GOAL.z) < 0.2);
	});

	it('reports a sealed room as unreachable, with the nearest reachable point', async () => {
		const scene = wallScene();
		// A closed 3 m room around (6, 6).
		scene.add(box(6, 7.5, 3.3, 0.3), box(6, 4.5, 3.3, 0.3), box(7.5, 6, 0.3, 3.3), box(4.5, 6, 0.3, 3.3));
		const { navmesh } = await bakeNavmesh(scene);
		const inside = { x: 6, y: 0, z: 6 };
		assert.ok(closestPoint(navmesh, inside)); // there is floor in the room
		const res = findPath(navmesh, START, inside);
		assert.equal(res.unreachable, true);
		assert.equal(res.reason, 'blocked');
		assert.ok(Math.hypot(res.nearest.x - 6, res.nearest.z - 6) > 1.5);
		assert.ok(res.partial.length > 1);
		assert.deepEqual(res.partial.at(-1), res.nearest);
		navmesh.dispose();
	});

	it('reports a goal far off the navmesh', () => {
		const res = findPath(wall.navmesh, START, { x: 60, z: 60 });
		assert.equal(res.unreachable, true);
		assert.equal(res.reason, 'goal_off_navmesh');
		assert.equal(res.nearest, null);
		assert.deepEqual(res.partial, []);
	});

	it('gives the nearest point for a goal up to 6 m off the navmesh', () => {
		const res = findPath(wall.navmesh, START, { x: 15, y: 0, z: 0 });
		assert.equal(res.reason, 'goal_off_navmesh');
		assert.ok(Math.abs(res.nearest.x - 10) < 0.6 && Math.abs(res.nearest.z) < 0.1);
		assert.ok(res.partial.length >= 3); // around the wall
		assert.equal(findPath(wall.navmesh, START, { x: 18, y: 0, z: 0 }).nearest, null);
		assert.ok(findPath(wall.navmesh, START, { x: 18, y: 0, z: 0 }, { maxSnap: 2.5 }).nearest);
	});

	it('takes a goal on the navmesh with maxSnap 0', async () => {
		// Most decimals have no exact 32-bit form, and Detour rounds to one.
		const { navmesh } = await bakeNavmesh(sceneOf(floor(200)), { cellSize: 0.5 });
		for (let i = 0; i < 20; i++) assert.ok(Array.isArray(findPath(navmesh, START, { x: 60.1 + i * 1.3, y: 0, z: 0 }, { maxSnap: 0 })), `goal ${i}`);
		assert.equal(findPath(navmesh, START, { x: 100.1, y: 0, z: 0 }, { maxSnap: 0 }).reason, 'goal_off_navmesh');
		navmesh.dispose();
	});

	it('searches 12 m up and down for a point without a y', async () => {
		for (const [y, found] of [[11, true], [-11, true], [13, false]]) {
			const ground = floor();
			ground.position.y = y;
			// Detour stretches a search to the lowest and highest floor there is.
			const [low, high] = [box(20, 0, 6, 6, 1, -30), box(20, 0, 6, 6, 1, 30)];
			const { navmesh } = await bakeNavmesh(sceneOf(ground, low, high), { cellSize: 0.2 });
			assert.equal(closestPoint(navmesh, { x: 1, z: 1 }) !== null, found, `floor at ${y}`);
			navmesh.dispose();
		}
	});

	it('does not take the floor below a platform for the platform', async () => {
		const { navmesh } = await bakeNavmesh(sceneOf(floor(), box(-4, 0, 4, 4, 0.2, 5)));
		const res = findPath(navmesh, { x: -8, y: 0, z: 0 }, { x: -4, y: 5.2, z: 0 });
		assert.equal(res.unreachable, true);
		assert.equal(res.reason, 'blocked');
		navmesh.dispose();
	});

	it('finds a way through more than 256 polygons', async () => {
		const scene = sceneOf(floor(60));
		for (let i = 0; i < 28; i++) scene.add(box(-27 + i * 2, i % 2 ? 1.5 : -1.5, 0.2, 57));
		const { navmesh } = await bakeNavmesh(scene, { cellSize: 0.2 });
		assert.ok(navmesh.polyCount > 256);
		const path = findPath(navmesh, { x: -29, y: 0, z: 0 }, { x: 29, y: 0, z: 0 });
		assert.ok(Array.isArray(path), path.reason);
		assert.ok(Math.abs(path.at(-1).x - 29) < 0.2);
		navmesh.dispose();
	});
});

describe('saving and loading', () => {
	it('round-trips through bytes and JSON', async () => {
		const path = findPath(wall.navmesh, START, GOAL);
		const copy = await loadNavmesh(wall.bytes, { params: wall.navmesh.params });
		assert.deepEqual(findPath(copy, START, GOAL), path);
		const fromJson = await loadNavmeshJSON(JSON.parse(JSON.stringify(wall.navmesh.toJSON())));
		assert.deepEqual(findPath(fromJson, START, GOAL), path);
		assert.equal(fromJson.debugGeometry.index.count, wall.debugGeometry.index.count);
		copy.dispose();
		fromJson.dispose();
	});

	it('loads a save without params', async () => {
		const navmesh = await loadNavmeshJSON({ ...wall.navmesh.toJSON(), params: null });
		assert.deepEqual(navmesh.params, { ...kit.BAKE_DEFAULTS });
		navmesh.dispose();
	});

	it('refuses damaged saves with one error', async () => {
		const damaged = { code: 'bad_navmesh' };
		await assert.rejects(loadNavmesh(new Uint8Array(4)), damaged);
		await assert.rejects(loadNavmesh(wall.bytes.slice(0, wall.bytes.length / 2)), damaged);
		await assert.rejects(loadNavmesh(new Uint8Array(5000).fill(7)), damaged);
		await assert.rejects(loadNavmeshJSON(null), damaged);
		await assert.rejects(loadNavmeshJSON({ v: 1, bytes: '***' }), damaged);
	});

	it('refuses saves that would load with parts missing', async () => {
		const damaged = { code: 'bad_navmesh' };
		const view = (bytes) => new DataView(bytes.buffer);
		// The tile reference: none, and one without a version number.
		for (const ref of [0, 1]) {
			const bytes = wall.bytes.slice();
			view(bytes).setUint32(40, ref, true);
			await assert.rejects(loadNavmesh(bytes), damaged, `reference ${ref}`);
		}
		// The links between polygons, count and data.
		const links = view(wall.bytes.slice()).getInt32(80, true);
		assert.ok(links > 0);
		const at = 148 + view(wall.bytes.slice()).getInt32(76, true) * 12 + wall.navmesh.polyCount * 32;
		const bytes = new Uint8Array(wall.bytes.length - links * 12);
		bytes.set(wall.bytes.subarray(0, at));
		bytes.set(wall.bytes.subarray(at + links * 12), at);
		view(bytes).setInt32(80, 0, true);
		view(bytes).setInt32(44, bytes.length - 48, true);
		await assert.rejects(loadNavmesh(bytes), damaged);
	});

	it('neither hangs nor crashes on 6000 damaged saves', () => {
		const script = fileURLToPath(new URL('./support/load-damaged.js', import.meta.url));
		const run = spawnSync(process.execPath, [script], { timeout: 60_000, encoding: 'utf8' });
		assert.equal(run.status, 0, run.stderr || String(run.error));
		const seen = JSON.parse(run.stdout);
		assert.deepEqual(Object.keys(seen).sort(), ['bad_navmesh', 'loaded']);
		assert.ok(seen.bad_navmesh > 1000);
	});

	it('gives a clear error when used after dispose', async () => {
		const navmesh = await loadNavmesh(wall.bytes);
		navmesh.dispose();
		navmesh.dispose();
		assert.throws(() => navmesh.debugGeometry, { code: 'disposed' });
		assert.equal(closestPoint(navmesh, START), null);
		assert.equal(findPath(navmesh, START, GOAL).reason, 'start_off_navmesh');
	});

	it('frees the navmesh and its query on dispose, once', async () => {
		const navmesh = await loadNavmesh(wall.bytes);
		const freed = [];
		for (const part of ['query', 'navMesh']) {
			const destroy = navmesh[part].destroy.bind(navmesh[part]);
			navmesh[part].destroy = () => {
				freed.push(part);
				destroy();
			};
		}
		navmesh.dispose();
		navmesh.dispose();
		assert.deepEqual(freed, ['query', 'navMesh']);
	});
});
