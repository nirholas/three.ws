// What a scene contributes to the bake.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BatchedMesh, Bone, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, Object3D, PlaneGeometry, Skeleton, SkinnedMesh } from 'three';
import { bakeNavmesh, bakeNavmeshArrays, closestPoint, collectNavGeometry, effectiveNavMode, findPath } from '../src/index.js';
import { GOAL, START, box, floor, mark, mat, samples, sceneOf } from './support/scenes.js';

function avatar() {
	// glTF layout: the armature and the skinned body are siblings; a hat is a
	// plain Mesh on the head bone.
	const armature = new Object3D();
	const hips = new Bone();
	const head = new Bone();
	hips.add(head);
	armature.add(hips);
	const body = new SkinnedMesh(new BoxGeometry(0.5, 1.8, 0.5), mat);
	body.bind(new Skeleton([hips, head]));
	head.add(new Mesh(new BoxGeometry(0.4, 0.2, 0.4), mat));
	return [armature, body];
}

describe('collectNavGeometry', () => {
	it('treats a flat "blocked" strip as a wall and skips "ignore" and avatars', async () => {
		const strip = mark(new Mesh(new PlaneGeometry(1, 12), mat), 'blocked');
		strip.rotation.x = -Math.PI / 2;
		strip.position.y = 0.01;
		const skipped = mark(new Group(), 'ignore');
		skipped.add(box(0, 8, 0.5, 4));
		const scene = sceneOf(floor(), strip, skipped, ...avatar());
		assert.equal(effectiveNavMode(skipped.children[0]), 'ignore');
		const { stats } = collectNavGeometry(scene);
		assert.equal(stats.obstacles, 1);
		assert.equal(stats.walkableMeshes, 1);

		const { navmesh } = await bakeNavmesh(scene);
		const path = findPath(navmesh, START, GOAL);
		assert.ok(Array.isArray(path));
		for (const p of samples(path)) assert.ok(!(Math.abs(p.x) < 0.5 && Math.abs(p.z) < 6));
		navmesh.dispose();
	});

	it('leaves nothing to stand on in or on a blocked object', async () => {
		for (const height of [0.02, 1, 6]) {
			const { navmesh } = await bakeNavmesh(sceneOf(floor(), mark(box(0, 0, 4, 4, height), 'blocked')));
			for (let y = 0; y <= height + 3; y += 0.5) assert.equal(closestPoint(navmesh, { x: 0, y, z: 0 }), null, `height ${height}, y ${y}`);
			assert.ok(closestPoint(navmesh, { x: 4, y: 0, z: 0 }));
			navmesh.dispose();
		}
	});

	it('fills a blocked object at any size and in any order', async () => {
		for (const params of [{ cellSize: 0.5 }, { cellSize: 0.2, agentRadius: 0.9 }, { cellSize: 0.05, agentRadius: 0.05 }]) {
			// Floors of other meshes inside it, one below and one above mid-height.
			const inside = [box(0, 0, 5, 5, 0.2, 3), box(0, 0, 5, 5, 0.2, 9)];
			const tower = mark(box(0, 0, 6, 6, 14), 'blocked');
			for (const objects of [[tower, floor(), ...inside], [floor(), ...inside, tower]]) {
				const { navmesh } = await bakeNavmesh(sceneOf(...objects), params);
				for (let y = 0; y <= 16; y++) {
					for (let x = 0; x < 0.4; x += 0.05) assert.equal(closestPoint(navmesh, { x, y, z: x }, { maxSnap: 0.1 }), null, `x ${x}, y ${y}, ${JSON.stringify(params)}`);
				}
				assert.ok(closestPoint(navmesh, { x: 6, y: 0, z: 0 }));
				navmesh.dispose();
			}
		}
	});

	it('needs no more for a tall blocked building than for a low one', async () => {
		const [low, tall] = [3, 300].map((height) => collectNavGeometry(sceneOf(floor(40), mark(box(0, 0, 30, 30, height), 'blocked'))));
		assert.equal(tall.stats.triangles, low.stats.triangles);
		assert.equal(tall.stats.triangles, tall.indices.length / 3);
		const cells = async (input) => (await bakeNavmeshArrays(input, { cellSize: 0.25 })).stats.estimateMs;
		assert.equal(await cells(tall), await cells(low));
	});

	it('blocks each instance on its own', async () => {
		const pair = mark(new InstancedMesh(new BoxGeometry(1, 1, 1), mat, 2), 'blocked');
		pair.setMatrixAt(0, new Matrix4().makeTranslation(-7, 0.5, -7));
		pair.setMatrixAt(1, new Matrix4().makeTranslation(7, 0.5, 7));
		const { navmesh, stats } = await bakeNavmesh(sceneOf(floor(), pair));
		assert.equal(stats.obstacles, 2);
		assert.ok(Array.isArray(findPath(navmesh, START, GOAL)));
		assert.ok(Array.isArray(findPath(navmesh, START, { x: 0, y: 0, z: 0 })));
		assert.equal(closestPoint(navmesh, { x: 7, y: 0, z: 7 }, { maxSnap: 0.5 }), null);
		navmesh.dispose();
	});

	it('turns dynamic and kinematic physics bodies into obstacles', () => {
		for (const [body, counts] of [['dynamic', [1, 1]], ['kinematic', [1, 1]], ['static', [2, 0]]]) {
			const crate = box(2, 2, 1, 1, 1);
			crate.userData.components = { physics: { body } };
			const { stats } = collectNavGeometry(sceneOf(floor(), crate));
			assert.deepEqual([stats.walkableMeshes, stats.obstacles], counts, body);
		}
	});

	it('leaves out invisible meshes, agents and characters', () => {
		const hidden = new Group();
		hidden.visible = false;
		hidden.add(box(2, 2, 1, 1));
		const actors = ['agent', 'character'].map((kind) => {
			const group = new Group();
			group.userData.components = { [kind]: {} };
			group.add(box(0, 0, 1, 1));
			return group;
		});
		const { stats } = collectNavGeometry(sceneOf(floor(), hidden, ...actors));
		assert.deepEqual([stats.walkableMeshes, stats.obstacles], [1, 0]);
	});

	it('takes filter and maxTriangles through bakeNavmesh', async () => {
		const scene = sceneOf(floor(), box(0, 0, 1, 1));
		const { navmesh, stats } = await bakeNavmesh(scene, { cellSize: 0.2 }, { filter: (mesh) => mesh.name === 'floor' });
		assert.equal(stats.walkableMeshes, 1);
		navmesh.dispose();
		await assert.rejects(bakeNavmesh(scene, {}, { maxTriangles: 5 }), { code: 'too_large' });
	});

	it('keeps mirrored floors facing up', async () => {
		const mirrored = floor();
		mirrored.scale.x = -1;
		const instanced = new InstancedMesh(new PlaneGeometry(20, 20).rotateX(-Math.PI / 2), mat, 1);
		instanced.setMatrixAt(0, new Matrix4().makeScale(1, 1, -1));
		for (const ground of [mirrored, instanced]) {
			const { navmesh } = await bakeNavmesh(sceneOf(ground), { cellSize: 0.2 });
			assert.ok(closestPoint(navmesh, START));
			navmesh.dispose();
		}
	});

	it('honours the draw range with and without an index', () => {
		for (const geometry of [new PlaneGeometry(10, 10), new PlaneGeometry(10, 10).toNonIndexed()]) {
			geometry.setDrawRange(0, 3);
			assert.equal(collectNavGeometry(sceneOf(new Mesh(geometry, mat))).stats.triangles, 1);
		}
	});

	it('leaves every part of an avatar out, including plain meshes', () => {
		const model = new Group();
		model.add(...avatar(), new Mesh(new BoxGeometry(0.2, 0.1, 0.3), mat));
		const { stats } = collectNavGeometry(sceneOf(floor(), model));
		assert.deepEqual([stats.walkableMeshes, stats.obstacles], [1, 0]);
	});

	it('does not take the whole level for an avatar', () => {
		const level = new Group();
		level.add(floor(), ...avatar());
		assert.equal(collectNavGeometry(level).stats.walkableMeshes, 1);
	});

	it('leaves out a BatchedMesh', () => {
		const batch = new BatchedMesh(1, 24, 36, mat);
		batch.addInstance(batch.addGeometry(new BoxGeometry()));
		assert.equal(collectNavGeometry(sceneOf(floor(), batch)).stats.walkableMeshes, 1);
	});

	it('refuses too many triangles before copying them', () => {
		const many = new InstancedMesh(new PlaneGeometry(1, 1, 100, 100), mat, 1);
		many.count = 1e9;
		assert.throws(() => collectNavGeometry(sceneOf(many)), { code: 'too_large' });
		assert.throws(() => collectNavGeometry(sceneOf(floor()), { maxTriangles: 1 }), { code: 'too_large' });
		const blocked = mark(new InstancedMesh(new BoxGeometry(1e9, 1, 1e9), mat, 1), 'blocked');
		blocked.setMatrixAt(0, new Matrix4());
		assert.throws(() => collectNavGeometry(sceneOf(blocked)), { code: 'too_large' });
	});

	it('reports an index past the vertices', async () => {
		const broken = floor();
		broken.geometry.index.array[0] = 4; // the box after it does have a vertex there
		await assert.rejects(bakeNavmesh(sceneOf(broken, box(0, 0, 1, 1))), { code: 'bad_geometry' });
	});
});
