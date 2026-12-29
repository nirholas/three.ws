// The Recast bake itself, on flat arrays: runs unchanged on the main thread
// and inside bake.worker.js. Parameters are in metres and degrees; Recast
// wants voxels, so recastConfig() converts.

import { loadRecast } from './recast.js';
import { allLinked } from './validate.js';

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

/** Default ceiling on the grid cells of one bake (see bakeCells). */
export const MAX_CELLS = 10_000_000;

const MAX_SIDE = 0xffff; // Recast stores grid coordinates in 16 bits
const MAX_RADIUS_CELLS = 127; // and twice the agent radius in 8

export class NavmeshBakeError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'NavmeshBakeError';
		this.code = code;
	}
}

/** Defaults filled in, every number checked and clamped to a sane range. */
export function normalizeBakeParams(params) {
	const out = {};
	for (const [key, def] of Object.entries(BAKE_DEFAULTS)) {
		const raw = params?.[key];
		const n = raw === undefined || raw === null || raw === '' ? def : Number(raw);
		if (!Number.isFinite(n)) throw new NavmeshBakeError('bad_params', `${key} must be a number`);
		const [lo, hi] = LIMITS[key];
		out[key] = Math.min(hi, Math.max(lo, n));
	}
	return out;
}

// 0.35 / 0.05 is 6.999... in floating point: without the nudge a whole number
// of voxels rounds to the wrong side.
const EPS = 1e-6;
const floorCells = (m, size) => Math.floor(m / size + EPS);
const ceilCells = (m, size) => Math.ceil(m / size - EPS);

/** Recast's solo navmesh config for the given metric parameters. */
export function recastConfig(params) {
	const p = normalizeBakeParams(params);
	const cs = p.cellSize;
	const ch = cs / 2;
	return {
		cs,
		ch,
		walkableSlopeAngle: p.maxSlope,
		walkableHeight: Math.max(3, ceilCells(p.agentHeight, ch)),
		walkableClimb: floorCells(p.maxClimb, ch),
		walkableRadius: ceilCells(p.agentRadius, cs),
		maxEdgeLen: Math.max(1, Math.round(12 / cs)),
		maxSimplificationError: 1.3,
		minRegionArea: 8,
		mergeRegionArea: 20,
		maxVertsPerPoly: 6,
		// Both in voxels, not metres. Never 0 for the first: this Recast build
		// then reads out of bounds.
		detailSampleDist: 6,
		detailSampleMaxError: 1,
	};
}

// Width x depth of the grid, in cells.
function gridCells([min, max], cellSize) {
	return Math.ceil((max[0] - min[0]) / cellSize) * Math.ceil((max[2] - min[2]) / cellSize);
}

/**
 * Grid cells the bake has to work through: the cost driver (see bake.js). At
 * least the whole grid, and more when surfaces lie above each other, because
 * each surface counts on its own.
 */
export function bakeCells(positions, indices, cellSize) {
	const bounds = computeBounds(positions);
	if (!bounds) return 0;
	let covered = 0;
	for (let i = 0; i < indices.length; i += 3) {
		const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
		const [ax, az] = [positions[a], positions[a + 2]];
		const [bx, bz] = [positions[b] - ax, positions[b + 2] - az];
		const [cx, cz] = [positions[c] - ax, positions[c + 2] - az];
		const width = (Math.max(0, bx, cx) - Math.min(0, bx, cx)) / cellSize;
		const depth = (Math.max(0, bz, cz) - Math.min(0, bz, cz)) / cellSize;
		// Seen from above. A wall or a sliver has next to no area, but still
		// touches every cell along its length.
		covered += Math.max(Math.abs(bx * cz - bz * cx) / (2 * cellSize * cellSize), width, depth);
	}
	return Math.max(gridCells(bounds, cellSize), Math.ceil(covered));
}

/** [min, max] of a flat position array as [x, y, z] tuples, or null. */
export function computeBounds(positions) {
	if (!positions.length) return null;
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i += 3) {
		for (let k = 0; k < 3; k++) {
			const v = positions[i + k];
			if (v < min[k]) min[k] = v;
			if (v > max[k]) max[k] = v;
		}
	}
	return [min, max];
}

// Recast trusts its input: an index past the vertices reads foreign memory,
// and a huge area exhausts it. Returns the cells of the grid.
function checkInput(positions, indices, p, maxCells) {
	if (!positions?.length || !indices?.length) {
		throw emptyScene();
	}
	if (positions.length % 3 || indices.length % 3) {
		throw new NavmeshBakeError('bad_geometry', 'positions and indices must hold three numbers per vertex and per triangle.');
	}
	for (let i = 0; i < positions.length; i++) {
		if (!Number.isFinite(positions[i])) throw new NavmeshBakeError('bad_geometry', 'The scene holds a vertex position that is not a finite number.');
	}
	const vertices = positions.length / 3;
	for (let i = 0; i < indices.length; i++) {
		if (!(indices[i] >= 0 && indices[i] < vertices)) {
			throw new NavmeshBakeError('bad_geometry', 'The scene holds a triangle that points at a vertex that does not exist.');
		}
	}
	if (p.agentRadius / p.cellSize > MAX_RADIUS_CELLS) {
		throw new NavmeshBakeError('bad_params', `agentRadius may be at most ${MAX_RADIUS_CELLS} times cellSize: raise cellSize.`);
	}
	const bounds = computeBounds(positions);
	const cells = bakeCells(positions, indices, p.cellSize);
	const side = Math.max(bounds[1][0] - bounds[0][0], bounds[1][2] - bounds[0][2]) / p.cellSize;
	if (cells > maxCells || side > MAX_SIDE) {
		throw new NavmeshBakeError('too_large', `This scene needs ${cells} grid cells and the limit is ${maxCells}: raise cellSize, or mark objects nobody walks on "ignore".`);
	}
	return gridCells(bounds, p.cellSize);
}

/**
 * Bake flat arrays into a navmesh. Returns { navMesh, bytes, debug: {
 * positions, indices }, stats } where navMesh is the live Detour object (owned
 * by the caller, who must destroy() it) and bytes the serialized navmesh.
 */
export async function bakeArrays(positions, indices, params, { maxCells = MAX_CELLS } = {}) {
	const p = normalizeBakeParams(params);
	const cells = checkInput(positions, indices, p, maxCells);
	const { core, generators } = await loadRecast();
	const started = performance.now();
	let result;
	try {
		result = generators.generateSoloNavMesh(positions, indices, recastConfig(p));
	} catch (err) {
		throw new NavmeshBakeError('bake_failed', `Recast could not build a navmesh: ${err?.message || err}`);
	}
	if (!result.success) {
		// Recast reports "nothing walkable" only as a failure of its last step.
		if (/Detour navmesh data/.test(result.error)) throw noWalkableArea();
		// These two steps fail when they run out of 16-bit numbers.
		if (/triangulate contours|build regions/.test(result.error)) throw tooDetailed();
		throw new NavmeshBakeError('bake_failed', `Recast could not build a navmesh: ${result.error || 'unknown error'}`);
	}
	const navMesh = result.navMesh;
	const bytes = new Uint8Array(core.exportNavMesh(navMesh));
	const [dpos, dind] = core.getNavMeshPositionsAndIndices(navMesh);
	if (!dind.length) {
		navMesh.destroy();
		throw noWalkableArea();
	}
	if (!allLinked(bytes)) {
		navMesh.destroy();
		throw tooDetailed();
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
			cells,
		},
	};
}

export function emptyScene() {
	return new NavmeshBakeError('empty_scene', 'There is no geometry to bake: add a floor or mark an object walkable.');
}

function tooDetailed() {
	return new NavmeshBakeError('too_large', 'This scene has too much detail for one navmesh: raise cellSize, or mark small objects "ignore".');
}

function noWalkableArea() {
	return new NavmeshBakeError('no_walkable_area', 'Nothing in this scene is flat and open enough to walk on with these settings.');
}
