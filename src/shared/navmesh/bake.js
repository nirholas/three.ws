// bakeNavmesh(scene, params): collect a scene's walkable geometry, bake it
// with Recast, and return a ready-to-query navmesh.
//
//   bakeNavmesh(scene, { agentRadius: 0.3, agentHeight: 1.7, maxClimb: 0.35, maxSlope: 45, cellSize: 0.1 }) then
//   resolves { navmesh, debugGeometry, bytes, stats }
//
// Bakes estimated over ~50 ms run in a Web Worker (bake.worker.js) so the page
// keeps drawing; small ones run inline, where a worker's start-up would cost
// more than the bake. `bytes` round-trips through loadNavmesh(bytes).

import { collectNavGeometry } from './geometry.js';
import { bakeArrays, estimateCells, normalizeBakeParams, NavmeshBakeError } from './bake-core.js';
import { Navmesh } from './navmesh.js';
import { loadRecast } from './recast.js';

// Measured 2026-12-19 (Node 24, recast-navigation 0.44, warm WASM; the
// table is in docs/navmesh.md): a flat 23 m disc at 0.1 m cells (53k cells)
// bakes in ~230 ms and the 20 m wall test scene (40k cells) in ~120 ms, so
// the floor is about 4 ms per 1000 cells. Rolling terrain costs several
// times more at the same size, which counts cannot predict, so the estimate
// is a lower bound and anything near the threshold goes to the worker.
const MS_PER_CELL = 1 / 250;
const MS_PER_TRIANGLE = 1 / 50;
export const WORKER_THRESHOLD_MS = 50;

/** Rough bake time in ms for the given input size, used to pick the thread. */
export function estimateBakeMs({ cells, triangles }) {
	return cells * MS_PER_CELL + triangles * MS_PER_TRIANGLE;
}

let worker = null;
let workerSeq = 0;
const workerJobs = new Map();

function bakeWorker() {
	if (worker) return worker;
	worker = new Worker(new URL('./bake.worker.js', import.meta.url), { type: 'module' });
	worker.onmessage = (event) => {
		const job = workerJobs.get(event.data?.id);
		if (!job) return;
		workerJobs.delete(event.data.id);
		if (event.data.ok) job.resolve(event.data);
		else job.reject(new NavmeshBakeError(event.data.code, event.data.message));
	};
	worker.onerror = (event) => {
		// A worker that fails to start (CSP, old browser) fails every job it
		// holds; the next bake makes a fresh one.
		const err = new NavmeshBakeError('worker_failed', event?.message || 'The navmesh worker stopped.');
		for (const job of workerJobs.values()) job.reject(err);
		workerJobs.clear();
		worker?.terminate();
		worker = null;
	};
	return worker;
}

function bakeInWorker(positions, indices, params) {
	return new Promise((resolve, reject) => {
		const id = ++workerSeq;
		workerJobs.set(id, { resolve, reject });
		bakeWorker().postMessage({ id, positions, indices, params }, [positions.buffer, indices.buffer]);
	});
}

/**
 * Bake flat input arrays (what collectNavGeometry returns). `worker` forces
 * the thread: true, false, or 'auto' (the default) to decide by estimate.
 */
export async function bakeNavmeshArrays({ positions, indices, bounds }, params = {}, { worker: useWorker = 'auto', signal } = {}) {
	const p = normalizeBakeParams(params);
	const cells = estimateCells(bounds, p.cellSize);
	const triangles = indices.length / 3;
	const estimate = estimateBakeMs({ cells, triangles });
	const canWorker = typeof Worker !== 'undefined';
	const offThread = canWorker && (useWorker === true || (useWorker === 'auto' && estimate > WORKER_THRESHOLD_MS));
	const started = performance.now();
	let navmesh;
	if (offThread) {
		const res = await bakeInWorker(positions, indices, p);
		if (signal?.aborted) throw new NavmeshBakeError('cancelled', 'The bake was cancelled.');
		const { core } = await loadRecast();
		const { navMesh } = core.importNavMesh(res.bytes);
		navmesh = new Navmesh({ core, navMesh, bytes: res.bytes, params: p, stats: res.stats, debug: res.debug });
	} else {
		const res = await bakeArrays(positions, indices, p);
		if (signal?.aborted) {
			res.navMesh.destroy();
			throw new NavmeshBakeError('cancelled', 'The bake was cancelled.');
		}
		const { core } = await loadRecast();
		navmesh = new Navmesh({ core, navMesh: res.navMesh, bytes: res.bytes, params: p, stats: res.stats, debug: res.debug });
	}
	navmesh.stats = {
		...navmesh.stats,
		totalMs: Math.round((performance.now() - started) * 10) / 10,
		estimateMs: Math.round(estimate * 10) / 10,
		worker: offThread,
	};
	return navmesh;
}

/** Bake a scene. Returns { navmesh, debugGeometry, bytes, stats }. */
export async function bakeNavmesh(scene, params = {}, options = {}) {
	const p = normalizeBakeParams(params);
	const input = collectNavGeometry(scene, { agentHeight: p.agentHeight, filter: options.filter || null });
	if (!input.indices.length) {
		throw new NavmeshBakeError('empty_scene', 'There is no geometry to bake: add a floor or mark an object walkable.');
	}
	const navmesh = await bakeNavmeshArrays(input, p, options);
	navmesh.stats = { ...navmesh.stats, walkableMeshes: input.stats.walkableMeshes, obstacles: input.stats.obstacles };
	return { navmesh, debugGeometry: navmesh.debugGeometry, bytes: navmesh.bytes, stats: navmesh.stats };
}

export { loadNavmesh, loadNavmeshJSON } from './navmesh.js';
export { NavmeshBakeError, BAKE_DEFAULTS, normalizeBakeParams } from './bake-core.js';
