// Scenes with more detail than Recast can number. Each bakes for some seconds.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, InstancedMesh, Matrix4 } from 'three';
import { bakeNavmesh } from '../src/index.js';
import { mat, planes, sceneOf } from './support/scenes.js';

const params = { cellSize: 0.2, agentRadius: 0.2 };
const refused = { code: 'too_large', message: /raise cellSize/ };

describe('too much detail', () => {
	it('is refused when there are too many corners', async () => {
		// 19,600 platforms with four corners each; the limit is 65,533.
		const platforms = planes(140 * 140, 2.4, (i) => [(i % 140) * 2.6, 0, Math.floor(i / 140) * 2.6]);
		await assert.rejects(bakeNavmesh(sceneOf(platforms), params), refused);
	});

	it('is refused when polygons would lose their links', async () => {
		// 25 floors side by side, with 17 x 17 posts on each. One floor with as
		// many posts does the same, but takes several times longer.
		const [n, gap, size] = [17, 2.4, 43.8];
		const at = (i) => [(i % 5) * size, 0, Math.floor(i / 5) * size];
		const floors = planes(25, size - 1, at);
		const posts = new InstancedMesh(new BoxGeometry(0.8, 2, 0.8), mat, 25 * n * n);
		const matrix = new Matrix4();
		for (let k = 0; k < posts.count; k++) {
			const [x, , z] = at(Math.floor(k / (n * n)));
			const i = Math.floor(k / n) % n;
			const j = k % n;
			posts.setMatrixAt(k, matrix.makeRotationY(k * 1.7).setPosition(x + (i - (n - 1) / 2) * gap, 1, z + (j - (n - 1) / 2) * gap));
		}
		await assert.rejects(bakeNavmesh(sceneOf(floors, posts), params), refused);
	});
});
