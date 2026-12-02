/**
 * Level-of-detail selection over a COPC octree.
 *
 * A COPC file stores each octree node's points additively: the root holds a
 * coarse sample of the whole cloud and every child adds the detail for its own
 * cell, so showing a node means also showing all of its ancestors. This module
 * decides which nodes to show for one camera under a point budget. It is pure
 * (no three.js, no network) so the same code is unit-tested in Node and used by
 * the viewer.
 *
 * Selection is best-first by projected spacing: the node whose points would be
 * spread furthest apart on screen is refined next, until the budget is spent or
 * every visible node is already at the target density.
 */

/** @typedef {{ pointCount: number }} CopcNode */

export const rootKey = '0-0-0-0';

export function parseKey(key) {
	const [d, x, y, z] = key.split('-').map(Number);
	return { d, x, y, z };
}

export const childKeys = (key) => {
	const { d, x, y, z } = parseKey(key);
	const out = [];
	for (let i = 0; i < 8; i++) out.push(`${d + 1}-${x * 2 + (i & 1)}-${y * 2 + ((i >> 1) & 1)}-${z * 2 + ((i >> 2) & 1)}`);
	return out;
};

export const parentKey = (key) => {
	const { d, x, y, z } = parseKey(key);
	return d === 0 ? null : `${d - 1}-${x >> 1}-${y >> 1}-${z >> 1}`;
};

/**
 * Cell of a node in the root cube, translated by -origin so it can sit next to
 * float32 positions. `cube` is [minx, miny, minz, maxx, maxy, maxz].
 */
export function nodeBounds(cube, key, origin = [0, 0, 0]) {
	const { d, x, y, z } = parseKey(key);
	const size = (cube[3] - cube[0]) / 2 ** d;
	const min = [cube[0] + x * size - origin[0], cube[1] + y * size - origin[1], cube[2] + z * size - origin[2]];
	const center = [min[0] + size / 2, min[1] + size / 2, min[2] + size / 2];
	return { min, max: [min[0] + size, min[1] + size, min[2] + size], center, size, radius: (size * Math.sqrt(3)) / 2 };
}

/** Point spacing of a node's own points, in metres. */
export const nodeSpacing = (rootSpacing, key) => rootSpacing / 2 ** parseKey(key).d;

/**
 * Projected spacing in pixels: how far apart this node's points land on screen.
 * Larger than the target means the view wants more detail than the node gives.
 */
export function projectedSpacingPx(spacing, distance, fovY, viewportHeight) {
	const d = Math.max(distance, 1e-3);
	return (spacing * viewportHeight) / (2 * d * Math.tan(fovY / 2));
}

/**
 * Pick the nodes to draw.
 *
 * @param {object} p
 * @param {Map<string, CopcNode>} p.nodes       Loaded hierarchy; absent keys are unloaded or empty.
 * @param {(key: string) => boolean} [p.hasPage] True when a hierarchy sub-page at this key is not loaded yet.
 * @param {number[]} p.cube                     Root cube [minx, miny, minz, maxx, maxy, maxz].
 * @param {number} p.spacing                    Root point spacing.
 * @param {number[]} p.origin                   Subtracted from the cube so bounds are camera-local.
 * @param {number[]} p.camera                   Camera position in the same local frame.
 * @param {(c: number[], r: number) => boolean} p.visible  Frustum test for a bounding sphere.
 * @param {number} p.fovY                       Vertical field of view in radians.
 * @param {number} p.viewportHeight             Drawing buffer height in pixels.
 * @param {number} p.budget                     Maximum points to draw.
 * @param {number} [p.targetPx]                 Refine until spacing is below this many pixels.
 * @param {(key: string) => boolean} [p.cullBox] Return true when the node lies outside the section box.
 * @returns {{ keys: string[], points: number, needPages: string[] }}
 */
export function selectNodes({ nodes, hasPage = () => false, cube, spacing, origin, camera, visible, fovY, viewportHeight, budget, targetPx = 1.6, cullBox = () => false }) {
	const keys = [];
	const needPages = new Set();
	let points = 0;
	if (!nodes.has(rootKey)) {
		if (hasPage(rootKey)) needPages.add(rootKey);
		return { keys, points, needPages: [...needPages] };
	}

	const queue = []; // max-heap by projected spacing, kept as a sorted insert (frontier is small)
	const push = (key) => {
		const b = nodeBounds(cube, key, origin);
		if (cullBox(key, b) || !visible(b.center, b.radius)) return;
		const dx = camera[0] - b.center[0];
		const dy = camera[1] - b.center[1];
		const dz = camera[2] - b.center[2];
		const dist = Math.max(Math.hypot(dx, dy, dz) - b.radius, 0);
		const px = projectedSpacingPx(nodeSpacing(spacing, key), dist, fovY, viewportHeight);
		const item = { key, px };
		let lo = 0;
		let hi = queue.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (queue[mid].px < px) hi = mid;
			else lo = mid + 1;
		}
		queue.splice(lo, 0, item);
	};
	push(rootKey);

	while (queue.length) {
		const { key, px } = queue.shift();
		const node = nodes.get(key);
		if (node && node.pointCount > 0) {
			if (points + node.pointCount > budget && keys.length) continue;
			keys.push(key);
			points += node.pointCount;
		}
		if (px <= targetPx) continue;
		for (const child of childKeys(key)) {
			if (nodes.has(child)) push(child);
			else if (hasPage(child)) {
				needPages.add(child);
			}
		}
	}
	return { keys, points, needPages: [...needPages] };
}

/**
 * LRU of decoded nodes under a point budget. `touch` marks nodes the current view
 * uses; `evict` returns the keys to free when the cache is over capacity,
 * least recently used first, never one in `keep`.
 */
export class NodeCache {
	constructor(capacityPoints) {
		this.capacity = capacityPoints;
		this.entries = new Map(); // key -> { points, stamp }
		this.clock = 0;
		this.total = 0;
	}

	has(key) {
		return this.entries.has(key);
	}

	add(key, points) {
		if (!this.entries.has(key)) this.total += points;
		this.entries.set(key, { points, stamp: ++this.clock });
	}

	touch(keys) {
		for (const key of keys) {
			const e = this.entries.get(key);
			if (e) e.stamp = ++this.clock;
		}
	}

	evict(keep = new Set()) {
		const out = [];
		if (this.total <= this.capacity) return out;
		const order = [...this.entries].filter(([k]) => !keep.has(k)).sort((a, b) => a[1].stamp - b[1].stamp);
		for (const [key, e] of order) {
			if (this.total <= this.capacity) break;
			this.entries.delete(key);
			this.total -= e.points;
			out.push(key);
		}
		return out;
	}
}
