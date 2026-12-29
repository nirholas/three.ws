// bakeNavmesh(scene, params, options): collect a scene's walkable geometry,
// bake it with Recast, and return a ready-to-query navmesh.
//
// Bakes estimated over ~50 ms run in a Web Worker (bake.worker.js) so the page
// keeps drawing; small ones run inline, where a worker's start-up would cost
// more than the bake. `bytes` round-trips through loadNavmesh(bytes).

import { collectNavGeometry } from './geometry.js';
import { bakeArrays, bakeCells, emptyScene, normalizeBakeParams, NavmeshBakeError } from './bake-core.js';
import { Navmesh } from './navmesh.js';
import { loadRecast } from './recast.js';

// A lower bound for flat ground. Rolling terrain costs several times more at
// the same size, which counts cannot predict.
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

function stopWorker() {
	worker?.terminate();
	worker = null;
}

function bakeWorker() {
	if (worker) return worker;
	const w = new Worker(new URL('./bake.worker.js', import.meta.url), { type: 'module' });
	w.onmessage = (event) => {
		const job = workerJobs.get(event.data?.id);
		if (!job) return;
		workerJobs.delete(event.data.id);
		if (event.data.ok) job.resolve(event.data);
		else job.reject(new NavmeshBakeError(event.data.code, event.data.message));
	};
	// A worker that fails to start (content security policy, a bundler that
	// dropped the file) fails every job it holds; the next bake tries afresh.
	w.onerror = (event) => {
		if (worker !== w) return;
		event?.preventDefault?.();
		stopWorker();
		const err = new NavmeshBakeError('worker_failed', event?.message || 'The navmesh worker stopped.');
		for (const job of [...workerJobs.values()]) job.reject(err);
		workerJobs.clear();
	};
	worker = w;
	return w;
}

function bakeInWorker(positions, indices, params, maxCells, signal) {
	return new Promise((resolve, reject) => {
		const id = ++workerSeq;
		const onAbort = () => {
			workerJobs.delete(id);
			// A running bake cannot be interrupted, only its worker stopped, and
			// that is safe only when no other bake shares it.
			if (!workerJobs.size) stopWorker();
			reject(cancelled());
		};
		const settle = (fn) => (value) => {
			signal?.removeEventListener('abort', onAbort);
			fn(value);
		};
		const job = { resolve: settle(resolve), reject: settle(reject) };
		signal?.addEventListener('abort', onAbort, { once: true });
		workerJobs.set(id, job);
		try {
			// Copied, not transferred: the arrays belong to the caller, and the
			// main thread needs them if the worker fails.
			bakeWorker().postMessage({ id, positions, indices, params, maxCells });
		} catch (err) {
			workerJobs.delete(id);
			job.reject(new NavmeshBakeError('worker_failed', err?.message || 'The navmesh worker could not start.'));
		}
	});
}

function cancelled() {
	return new NavmeshBakeError('cancelled', 'The bake was cancelled.');
}

/**
 * Bake flat input arrays (what collectNavGeometry returns). Options:
 *   worker    true, false, or 'auto' (the default) to decide by estimate.
 *             'auto' bakes on this thread when the worker cannot start; true
 *             rejects with 'worker_failed' instead.
 *   signal    AbortSignal. Stops a bake in the worker; a bake on this thread
 *             cannot be interrupted once it runs.
 *   maxCells  refuse scenes that need more grid cells than this.
 */
export async function bakeNavmeshArrays({ positions, indices }, params = {}, { worker: useWorker = 'auto', signal = null, maxCells } = {}) {
	const p = normalizeBakeParams(params);
	if (signal?.aborted) throw cancelled();
	if (!positions?.length || !indices?.length) throw emptyScene();
	const cells = bakeCells(positions, indices, p.cellSize);
	const estimate = estimateBakeMs({ cells, triangles: indices.length / 3 });
	const canWorker = typeof Worker !== 'undefined';
	let offThread = canWorker && (useWorker === true || (useWorker === 'auto' && estimate > WORKER_THRESHOLD_MS));
	const started = performance.now();
	let res = null;
	if (offThread) {
		try {
			res = await bakeInWorker(positions, indices, p, maxCells, signal);
		} catch (err) {
			if (err.code !== 'worker_failed' || useWorker === true) throw err;
			offThread = false;
		}
	}
	res ??= await bakeArrays(positions, indices, p, { maxCells });
	const { core } = await loadRecast();
	if (signal?.aborted) {
		res.navMesh?.destroy();
		throw cancelled();
	}
	const navMesh = res.navMesh ?? core.importNavMesh(res.bytes).navMesh;
	const navmesh = new Navmesh({ core, navMesh, bytes: res.bytes, params: p, stats: res.stats, debug: res.debug });
	navmesh.stats = {
		...navmesh.stats,
		totalMs: Math.round((performance.now() - started) * 10) / 10,
		estimateMs: Math.round(estimate * 10) / 10,
		worker: offThread,
	};
	return navmesh;
}

/**
 * Bake a scene. Returns { navmesh, debugGeometry, bytes, stats }. Takes the
 * options of bakeNavmeshArrays and of collectNavGeometry.
 */
export async function bakeNavmesh(scene, params = {}, options = {}) {
	const p = normalizeBakeParams(params);
	const input = collectNavGeometry(scene, { agentHeight: p.agentHeight, agentRadius: p.agentRadius, filter: options.filter, maxTriangles: options.maxTriangles });
	const navmesh = await bakeNavmeshArrays(input, p, options);
	navmesh.stats = { ...navmesh.stats, walkableMeshes: input.stats.walkableMeshes, obstacles: input.stats.obstacles };
	return { navmesh, debugGeometry: navmesh.debugGeometry, bytes: navmesh.bytes, stats: navmesh.stats };
}
