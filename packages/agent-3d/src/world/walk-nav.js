// Walking among the props on an <agent-3d> stage: the pure geometry behind
// src/world/stage-walker.js, kept free of three.js and the DOM so every rule
// is unit-testable.
//
// The stage is flat. Each floor prop is an axis-aligned footprint box (props
// are never rotated, src/world/prop-stage.js), the avatar is a circle, and the
// walkable area is a disc around the spot the avatar started from, grown to
// hold every prop with room to walk around it. Everything is in world units;
// the walker scales the defaults below by the avatar's height, so a 1.75 m
// person and a 175 cm Mixamo rig walk the same.
//
// Collision is a push-out: after each step the circle is moved out of any box
// it overlaps, then pulled back inside the disc. Doing that per small step
// makes the avatar slide along an edge instead of sticking to it.
//
// walk_to plans on a grid: A* over cells whose centre keeps the avatar's
// circle clear of every box and inside the disc, with the goal being "any
// free cell close enough to the target box to stand at it" (so it reaches the
// near side of a table, not its middle), then string-pulled into a few
// straight legs checked against the real boxes.

/** Defaults, in avatar heights. */
export const WALK_DEFAULTS = Object.freeze({
	radius: 0.16, // the avatar's footprint circle
	speed: 0.8, // about 1.4 m/s for a 1.75 m person
	runSpeed: 1.9,
	minStage: 3, // the stage is at least this radius
	stageMargin: 1.1, // room to walk past the farthest prop
	maxStage: 8,
	cell: 0.1, // planning grid
	standoff: 0.12, // gap between the avatar's circle and the object it walks up to
	flat: 0.06, // a prop lower than this (a rug) is walked over, not around
});

/** Horizontal distance from point `p` to box `b` (0 inside it). */
export function boxDistance(p, b) {
	const dx = Math.max(b.minX - p.x, 0, p.x - b.maxX);
	const dz = Math.max(b.minZ - p.z, 0, p.z - b.maxZ);
	return Math.hypot(dx, dz);
}

/** Centre of a box. */
export function boxCentre(b) {
	return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
}

/**
 * Radius of the walkable disc around `home`: at least `min`, out to the
 * farthest corner of any box plus `margin`, never more than `max`.
 */
export function stageRadius(home, boxes, { min, margin, max }) {
	let far = 0;
	for (const b of boxes) {
		const dx = Math.max(Math.abs(b.minX - home.x), Math.abs(b.maxX - home.x));
		const dz = Math.max(Math.abs(b.minZ - home.z), Math.abs(b.maxZ - home.z));
		far = Math.max(far, Math.hypot(dx, dz));
	}
	return Math.min(max, Math.max(min, far + margin));
}

/**
 * Push a circle of `radius` at `p` out of every box and back inside the
 * stage disc. Returns { x, z, hit, edge }: hit when a box pushed it, edge
 * when the disc did.
 */
export function resolvePosition(p, { boxes = [], radius, home, stageR }) {
	let { x, z } = p;
	let hit = false;
	for (let pass = 0; pass < 3; pass++) {
		let moved = false;
		for (const b of boxes) {
			const qx = Math.min(Math.max(x, b.minX), b.maxX);
			const qz = Math.min(Math.max(z, b.minZ), b.maxZ);
			const dx = x - qx;
			const dz = z - qz;
			const d = Math.hypot(dx, dz);
			if (d >= radius) continue;
			moved = hit = true;
			if (d > 1e-9) {
				x = qx + (dx / d) * radius;
				z = qz + (dz / d) * radius;
			} else {
				// The centre is inside the box: leave by the nearest side.
				const out = [
					[b.minX - radius - x, 0],
					[b.maxX + radius - x, 0],
					[0, b.minZ - radius - z],
					[0, b.maxZ + radius - z],
				].sort((a, c) => Math.abs(a[0] + a[1]) - Math.abs(c[0] + c[1]))[0];
				x += out[0];
				z += out[1];
			}
		}
		if (!moved) break;
	}
	let edge = false;
	if (home && Number.isFinite(stageR)) {
		const limit = Math.max(0, stageR - radius);
		const r = Math.hypot(x - home.x, z - home.z);
		if (r > limit) {
			edge = true;
			const k = r > 1e-9 ? limit / r : 0;
			x = home.x + (x - home.x) * k;
			z = home.z + (z - home.z) * k;
		}
	}
	return { x, z, hit, edge };
}

/** True when a circle of `radius` at `p` overlaps no box and lies inside the disc. */
export function isFree(p, { boxes = [], radius, home, stageR }, slack = 0) {
	if (home && Number.isFinite(stageR) && Math.hypot(p.x - home.x, p.z - home.z) > stageR - radius + slack) return false;
	for (const b of boxes) if (boxDistance(p, b) < radius - slack) return false;
	return true;
}

/** Shortest signed turn from angle `a` to angle `b`, in (-PI, PI]. */
export function angleDelta(a, b) {
	return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Yaw (from +Z, the viewer's convention) of the direction from `a` to `b`. */
export function yawTo(a, b) {
	return Math.atan2(b.x - a.x, b.z - a.z);
}

/**
 * Plan a walk on the stage.
 *
 * @param {{x:number,z:number}} from
 * @param {{ box?: object, point?: {x:number,z:number}, standoff?: number, tolerance?: number }} goal
 *   box: walk up to this footprint and stop `standoff` short of it;
 *   point: walk to this spot, or to within `tolerance` of it.
 * @param {{ boxes: object[], radius: number, home: {x,z}, stageR: number, cell: number }} world
 *   `boxes` are the obstacles; the goal box may be one of them.
 * @returns {Array<{x:number,z:number}>|null}  waypoints after `from`, ending at
 *   the goal ([] when already there), or null when no way exists.
 */
export function planPath(from, goal, world, { maxCells = 90_000 } = {}) {
	const { radius, home, stageR, cell } = world;
	const standoff = goal.standoff ?? 0;
	const reach = radius + standoff;
	const tol = Math.max(cell * 0.75, goal.tolerance || 0);
	const atGoal = goal.box
		? (p) => boxDistance(p, goal.box) <= reach + cell * 0.75
		: (p) => Math.hypot(p.x - goal.point.x, p.z - goal.point.z) <= tol;
	if (atGoal(from)) return [];
	if (goal.point && isFree(goal.point, world) && lineClear(from, goal.point, world)) return [{ x: goal.point.x, z: goal.point.z }];

	const half = stageR;
	const n = Math.max(3, Math.ceil((half * 2) / cell));
	if (n * n > maxCells) return null;
	const ox = home.x - half;
	const oz = home.z - half;
	const centre = (i, j) => ({ x: ox + (i + 0.5) * cell, z: oz + (j + 0.5) * cell });
	const free = new Uint8Array(n * n); // 0 unknown, 1 free, 2 blocked
	const isOpen = (i, j) => {
		if (i < 0 || j < 0 || i >= n || j >= n) return false;
		const k = j * n + i;
		if (!free[k]) free[k] = isFree(centre(i, j), world) ? 1 : 2;
		return free[k] === 1;
	};
	const toCell = (p) => [Math.floor((p.x - ox) / cell), Math.floor((p.z - oz) / cell)];

	// Start from the avatar's own cell, or the nearest open one when it stands
	// pressed against something.
	let [si, sj] = toCell(from);
	if (!isOpen(si, sj)) {
		let best = null;
		for (let r = 1; r <= 4 && !best; r++) {
			for (let dj = -r; dj <= r; dj++) {
				for (let di = -r; di <= r; di++) {
					if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !isOpen(si + di, sj + dj)) continue;
					const c = centre(si + di, sj + dj);
					const d = Math.hypot(c.x - from.x, c.z - from.z);
					if (!best || d < best.d) best = { i: si + di, j: sj + dj, d };
				}
			}
		}
		if (!best) return null;
		si = best.i;
		sj = best.j;
	}

	const h = goal.box
		? (p) => Math.max(0, boxDistance(p, goal.box) - reach)
		: (p) => Math.max(0, Math.hypot(p.x - goal.point.x, p.z - goal.point.z) - tol);
	const g = new Float64Array(n * n).fill(Infinity);
	const parent = new Int32Array(n * n).fill(-1);
	const closed = new Uint8Array(n * n);
	const heap = new MinHeap();
	const start = sj * n + si;
	g[start] = 0;
	heap.push(start, h(centre(si, sj)));
	let found = -1;
	const DIRS = [
		[1, 0, 1],
		[-1, 0, 1],
		[0, 1, 1],
		[0, -1, 1],
		[1, 1, Math.SQRT2],
		[1, -1, Math.SQRT2],
		[-1, 1, Math.SQRT2],
		[-1, -1, Math.SQRT2],
	];
	while (heap.size) {
		const k = heap.pop();
		if (closed[k]) continue;
		closed[k] = 1;
		const i = k % n;
		const j = (k - i) / n;
		const c = centre(i, j);
		if (atGoal(c)) {
			found = k;
			break;
		}
		for (const [di, dj, cost] of DIRS) {
			const ni = i + di;
			const nj = j + dj;
			if (!isOpen(ni, nj)) continue;
			// No corner cutting: a diagonal needs both sides open.
			if (di && dj && (!isOpen(i + di, j) || !isOpen(i, j + dj))) continue;
			const nk = nj * n + ni;
			if (closed[nk]) continue;
			const ng = g[k] + cost * cell;
			if (ng >= g[nk]) continue;
			g[nk] = ng;
			parent[nk] = k;
			heap.push(nk, ng + h(centre(ni, nj)));
		}
	}
	if (found < 0) return null;
	const cells = [];
	for (let k = found; k >= 0 && k !== start; k = parent[k]) {
		const i = k % n;
		cells.push(centre(i, (k - i) / n));
	}
	cells.reverse();
	if (!cells.length) cells.push(centre(si, sj));
	if (goal.point && isFree(goal.point, world)) cells.push({ x: goal.point.x, z: goal.point.z });
	return smooth(from, cells, world);
}

// String-pull: from each anchor, jump to the farthest waypoint in a clear line.
function smooth(from, cells, world) {
	const out = [];
	let anchor = from;
	let i = 0;
	while (i < cells.length) {
		let j = cells.length - 1;
		while (j > i && !lineClear(anchor, cells[j], world)) j--;
		out.push(cells[j]);
		anchor = cells[j];
		i = j + 1;
	}
	return out;
}

/** True when the avatar's circle can slide straight from `a` to `b` without touching a box. */
export function lineClear(a, b, world) {
	const len = Math.hypot(b.x - a.x, b.z - a.z);
	const steps = Math.max(1, Math.ceil(len / (world.cell * 0.5)));
	for (let s = 1; s <= steps; s++) {
		const t = s / steps;
		if (!isFree({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, world, 1e-6)) return false;
	}
	return true;
}

class MinHeap {
	constructor() {
		this.keys = [];
		this.pri = [];
	}
	get size() {
		return this.keys.length;
	}
	push(key, p) {
		const { keys, pri } = this;
		let i = keys.length;
		keys.push(key);
		pri.push(p);
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (pri[up] <= p) break;
			keys[i] = keys[up];
			pri[i] = pri[up];
			i = up;
		}
		keys[i] = key;
		pri[i] = p;
	}
	pop() {
		const { keys, pri } = this;
		const top = keys[0];
		const lastK = keys.pop();
		const lastP = pri.pop();
		if (keys.length) {
			let i = 0;
			for (;;) {
				const l = i * 2 + 1;
				if (l >= keys.length) break;
				const r = l + 1;
				const c = r < keys.length && pri[r] < pri[l] ? r : l;
				if (pri[c] >= lastP) break;
				keys[i] = keys[c];
				pri[i] = pri[c];
				i = c;
			}
			keys[i] = lastK;
			pri[i] = lastP;
		}
		return top;
	}
}
