// The Recast bake itself, on flat arrays: runs unchanged on the main thread
// and inside bake.worker.js. Parameters are in metres and degrees; Recast
// wants voxels, so recastConfig() converts.

import { loadRecast } from './recast.js';

export const BAKE_DEFAULTS = Object.freeze({
	agentRadius: 0.3, // m, how far the walkable area stays from walls
	agentHeight: 1.7, // m, the clearance needed overhead
	maxClimb: 0.35, // m, the tallest step an agent walks up
	maxSlope: 45, // degrees, the steepest ground that counts as floor
	cellSize: 0.1, // m, the voxel size: smaller is finer and slower
});

const LIMITS = {
	agentRadius: [0.05, 5],
	agentHeight: [0.2, 10],
	maxClimb: [0, 5],
	maxSlope: [0, 89],
	cellSize: [0.02, 2],
};

export class NavmeshBakeError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/** Defaults filled in, every number checked and clamped to a sane range. */
export function normalizeBakeParams(params = {}) {
	const out = {};
	for (const [key, def] of Object.entries(BAKE_DEFAULTS)) {
		const raw = params[key];
		const n = raw === undefined || raw === null || raw === '' ? def : Number(raw);
		if (!Number.isFinite(n)) throw new NavmeshBakeError('bad_params', `${key} must be a number`);
		const [lo, hi] = LIMITS[key];
		out[key] = Math.min(hi, Math.max(lo, n));
	}
	return out;
}

/** Recast's solo navmesh config for the given metric parameters. */
export function recastConfig(params) {
	const p = normalizeBakeParams(params);
	const cs = p.cellSize;
	const ch = cs / 2;
	return {
		cs,
		ch,
		walkableSlopeAngle: p.maxSlope,
		walkableHeight: Math.max(3, Math.ceil(p.agentHeight / ch)),
		walkableClimb: Math.floor(p.maxClimb / ch),
		walkableRadius: Math.max(0, Math.ceil(p.agentRadius / cs)),
		maxEdgeLen: Math.max(1, Math.round(12 / cs)),
		maxSimplificationError: 1.3,
		minRegionArea: 8,
		mergeRegionArea: 20,
		maxVertsPerPoly: 6,
		// Recast's detail pass writes into fixed-size vertex buffers: a sample
		// spacing under ~1.5 m overflows them on large flat polygons (a
		// "memory access out of bounds" in buildPolyMeshDetail; 0 does too in
		// this build), so the spacing never drops below 2 m.
		detailSampleDist: Math.max(2, cs * 20),
		detailSampleMaxError: Math.max(ch, 0.1),
	};
}

/** Grid cells the bake will rasterize: the cost driver (see bake.js). */
export function estimateCells(bounds, cellSize) {
	if (!bounds) return 0;
	const [min, max] = bounds;
	return Math.ceil((max[0] - min[0]) / cellSize) * Math.ceil((max[2] - min[2]) / cellSize);
}

/**
 * Bake flat arrays into a navmesh. Returns { navMesh, bytes, debug: {
 * positions, indices }, stats } where navMesh is the live Detour object (owned
 * by the caller, who must destroy() it) and bytes the serialized navmesh.
 */
export async function bakeArrays(positions, indices, params) {
	if (!positions?.length || !indices?.length) {
		throw new NavmeshBakeError('empty_scene', 'There is no geometry to bake: add a floor or mark an object walkable.');
	}
	const { core, generators } = await loadRecast();
	const started = performance.now();
	const result = generators.generateSoloNavMesh(positions, indices, recastConfig(params));
	if (!result.success) {
		throw new NavmeshBakeError('bake_failed', `Recast could not build a navmesh: ${result.error || 'unknown error'}`);
	}
	const navMesh = result.navMesh;
	const bytes = new Uint8Array(core.exportNavMesh(navMesh));
	const [dpos, dind] = core.getNavMeshPositionsAndIndices(navMesh);
	if (!dind.length) {
		navMesh.destroy();
		throw new NavmeshBakeError('no_walkable_area', 'Nothing in this scene is flat and open enough to walk on with these settings.');
	}
	const ms = Math.round((performance.now() - started) * 10) / 10;
	return {
		navMesh,
		bytes,
		debug: { positions: Float32Array.from(dpos), indices: Uint32Array.from(dind) },
		stats: {
			ms,
			inputTriangles: indices.length / 3,
			navTriangles: dind.length / 3,
			bytes: bytes.byteLength,
			cells: estimateCells(computeBoundsTuple(positions), normalizeBakeParams(params).cellSize),
		},
	};
}

function computeBoundsTuple(positions) {
	let minX = Infinity;
	let minZ = Infinity;
	let maxX = -Infinity;
	let maxZ = -Infinity;
	for (let i = 0; i < positions.length; i += 3) {
		const x = positions[i];
		const z = positions[i + 2];
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (z < minZ) minZ = z;
		if (z > maxZ) maxZ = z;
	}
	return [
		[minX, 0, minZ],
		[maxX, 0, maxZ],
	];
}
