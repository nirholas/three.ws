// Baking in a worker: src/bake.worker.js runs for real, on a stand-in for the
// browser's Worker (support/web-worker.js).
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bakeNavmesh, bakeNavmeshArrays, collectNavGeometry, findPath } from '../src/index.js';
import { GOAL, START, floor, sceneOf, wallScene } from './support/scenes.js';
import { WebWorker } from './support/web-worker.js';

class SilentWorker {
	static last = null;
	constructor() {
		this.terminated = false;
		SilentWorker.last = this;
	}
	postMessage() {}
	terminate() {
		this.terminated = true;
	}
}

class BrokenWorker extends SilentWorker {
	postMessage() {
		queueMicrotask(() => this.onerror?.({ message: 'blocked by policy' }));
	}
}

class ForbiddenWorker {
	constructor() {
		throw new Error('blocked by policy');
	}
}

// Runs last in each test: an error drops the shared worker.
const dropWorker = async () => {
	globalThis.Worker = SilentWorker;
	const ac = new AbortController();
	const bake = bakeNavmesh(wallScene(), {}, { worker: true, signal: ac.signal });
	ac.abort();
	await assert.rejects(bake, { code: 'cancelled' });
};

beforeEach(() => {
	globalThis.Worker = WebWorker;
});
afterEach(async () => {
	await dropWorker();
	delete globalThis.Worker;
});

describe('worker bakes', () => {
	it('gives the same navmesh as a bake on this thread, and leaves the input alone', async () => {
		const input = collectNavGeometry(wallScene());
		const size = input.positions.length;
		const off = await bakeNavmeshArrays(input, {}, { worker: true });
		assert.equal(off.stats.worker, true);
		assert.equal(input.positions.length, size);
		const on = await bakeNavmeshArrays(input, {}, { worker: false });
		assert.equal(on.stats.worker, false);
		assert.deepEqual(off.bytes, on.bytes);
		assert.deepEqual(findPath(off, START, GOAL), findPath(on, START, GOAL));
	});

	it('picks the worker by the estimated time', async () => {
		assert.equal((await bakeNavmesh(wallScene())).stats.worker, true);
		assert.equal((await bakeNavmesh(wallScene(), { cellSize: 0.5 })).stats.worker, false);
	});

	it('passes bake errors and limits through', async () => {
		await assert.rejects(bakeNavmesh(wallScene(), {}, { worker: true, maxCells: 10 }), { code: 'too_large' });
		const ceiling = floor();
		ceiling.rotation.x = Math.PI / 2;
		await assert.rejects(bakeNavmesh(sceneOf(ceiling), {}, { worker: true }), { code: 'no_walkable_area' });
	});

	it('bakes on this thread when a worker cannot start', async () => {
		for (const Broken of [BrokenWorker, ForbiddenWorker]) {
			await dropWorker();
			globalThis.Worker = Broken;
			const { navmesh, stats } = await bakeNavmesh(wallScene());
			assert.equal(stats.worker, false);
			assert.ok(Array.isArray(findPath(navmesh, START, GOAL)));
			await assert.rejects(bakeNavmesh(wallScene(), {}, { worker: true }), { code: 'worker_failed' });
		}
	});

	it('stops the worker when its only bake is cancelled', async () => {
		await dropWorker();
		globalThis.Worker = SilentWorker;
		const [a, b] = [new AbortController(), new AbortController()];
		const bakes = [a, b].map((ac) => assert.rejects(bakeNavmesh(wallScene(), {}, { worker: true, signal: ac.signal }), { code: 'cancelled' }));
		const shared = SilentWorker.last;
		a.abort();
		await bakes[0];
		assert.equal(shared.terminated, false); // the other bake still needs it
		b.abort();
		await bakes[1];
		assert.equal(shared.terminated, true);
	});
});
