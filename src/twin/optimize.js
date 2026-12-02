// Layout optimizer for the factory twin: minimise weighted travel (visits per
// shift times aisle distance) when machines and racks may stand anywhere
// clear of walls and of each other.
//
// The problem is built here, in the browser, as plain JSON: candidate floor
// slots on a clearance-sized grid, which slots each machine may take, the
// visit weights from the depot (the widest door), and the flows between
// consecutive process steps. Two engines solve it and must agree on the
// objective, which is evaluated by travelCost() whoever solved it:
//
//   - OR-Tools CP-SAT in workers/twin-optimizer (Apache-2.0), reached through
//     /api/twin-factory?action=optimize;
//   - the local solver below (greedy start, then best-improvement swaps and
//     moves), which runs in the page so "Optimize layout" always works.
//
// Because slots are at least one footprint plus the clearance apart, two
// machines in different slots can never overlap, so "clearance" is a property
// of the grid and the only per-machine constraints are the walls and the room.

import { extents, fitsAt, roomAt } from './layout.js';

export const DEFAULTS = Object.freeze({ clearance: 0.8, wallClearance: 0.3 });

const manhattan = (ax, az, bx, bz) => Math.abs(ax - bx) + Math.abs(az - bz);

/** The depot: midpoint of the widest door, or the plan's outer corner when there is none. */
export function findDepot(geom) {
	let best = null;
	for (const o of geom.openings) {
		if (o.type !== 'door') continue;
		const len = Math.hypot(o.x2 - o.x1, o.z2 - o.z1);
		if (!best || len > best.len) best = { len, x: (o.x1 + o.x2) / 2, z: (o.z1 + o.z2) / 2 };
	}
	return best ? { x: best.x, z: best.z } : { x: -geom.widthM / 2, z: geom.depthM / 2 };
}

/**
 * Visit weights from the depot and flows between consecutive process steps.
 * @returns {{ depotWeight: Map<string, number>, edges: [string, string, number][] }}
 */
export function flowsOf(machines) {
	const depotWeight = new Map(machines.map((m) => [m.uid, Math.max(0, m.freq || 0)]));
	const steps = [...new Set(machines.filter((m) => m.step != null).map((m) => m.step))].sort((a, b) => a - b);
	const edges = [];
	for (let s = 0; s + 1 < steps.length; s++) {
		const up = machines.filter((m) => m.step === steps[s]);
		const down = machines.filter((m) => m.step === steps[s + 1]);
		const flow = Math.max(1, ...up.map((m) => m.freq || 0)) / (up.length * down.length);
		for (const a of up) for (const b of down) edges.push([a.uid, b.uid, flow]);
	}
	return { depotWeight, edges };
}

/** The objective for any placement: sum of weight times Manhattan aisle distance. */
export function travelCost(machines, depot, flows = flowsOf(machines)) {
	const at = new Map(machines.map((m) => [m.uid, m]));
	let total = 0;
	for (const [uid, w] of flows.depotWeight) {
		const m = at.get(uid);
		if (m && w) total += w * manhattan(m.x, m.z, depot.x, depot.z);
	}
	for (const [a, b, w] of flows.edges) {
		const p = at.get(a);
		const q = at.get(b);
		if (p && q) total += w * manhattan(p.x, p.z, q.x, q.z);
	}
	return total;
}

/**
 * Build the optimisation problem for a layout.
 * @returns {{ ok: true, problem: object, movable: object[] } | { ok: false, reason: string }}
 */
export function buildProblem(layout, options = {}) {
	const { clearance, wallClearance } = { ...DEFAULTS, ...options };
	const { geom, machines } = layout;
	const movable = machines.filter((m) => !m.fixed);
	if (movable.length < 2) return { ok: false, reason: 'Fewer than two machines can move. Unlock some rows (the Fixed column) to optimise.' };
	if (movable.some((m) => m.room < 0)) return { ok: false, reason: 'Some machines sit outside every room. Fix their coordinates first.' };
	const flows = flowsOf(machines);
	const fixed = machines.filter((m) => m.fixed);
	const depot = options.depot || findDepot(geom);

	const slots = [];
	const allowedBy = new Map(movable.map((m) => [m.uid, []]));
	const roomsUsed = [...new Set(movable.map((m) => m.room))];
	for (const r of roomsUsed) {
		const group = movable.filter((m) => m.room === r);
		const cell = Math.max(...group.map((m) => Math.max(m.w, m.d))) + clearance;
		const poly = geom.rooms[r].poly;
		const minX = Math.min(...poly.map((p) => p[0]));
		const maxX = Math.max(...poly.map((p) => p[0]));
		const minZ = Math.min(...poly.map((p) => p[1]));
		const maxZ = Math.max(...poly.map((p) => p[1]));
		// Try shifted grids and keep the one that offers the most usable slots.
		let best = null;
		for (const fx of [0, 1 / 3, 2 / 3]) {
			for (const fz of [0, 1 / 3, 2 / 3]) {
				const cand = [];
				for (let z = minZ + cell / 2 + fz * cell; z <= maxZ; z += cell) {
					for (let x = minX + cell / 2 + fx * cell; x <= maxX; x += cell) cand.push({ x, z });
				}
				const usable = cand.filter((c) =>
					group.some((m) => slotAllows(geom, r, c, m, fixed, wallClearance, clearance)),
				);
				if (!best || usable.length > best.length) best = usable;
			}
		}
		for (const c of best) {
			const idx = slots.length;
			slots.push({ x: c.x, z: c.z, room: r });
			for (const m of group) if (slotAllows(geom, r, c, m, fixed, wallClearance, clearance)) allowedBy.get(m.uid).push(idx);
		}
	}
	const stuck = movable.find((m) => !allowedBy.get(m.uid).length);
	if (stuck) return { ok: false, reason: `There is no free floor for ${stuck.name} at ${clearance} m clearance. Lower the clearance or unlock more rows.` };
	for (const r of roomsUsed) {
		const need = movable.filter((m) => m.room === r).length;
		const have = slots.filter((s) => s.room === r).length;
		if (have < need) return { ok: false, reason: `${geom.rooms[r].name} has room for ${have} machines at this clearance but holds ${need}.` };
	}
	const index = new Map(movable.map((m, i) => [m.uid, i]));
	const items = movable.map((m) => ({
		uid: m.uid,
		allowed: allowedBy.get(m.uid),
		depotWeight: flows.depotWeight.get(m.uid) || 0,
	}));
	const edges = flows.edges
		.filter(([a, b]) => index.has(a) && index.has(b))
		.map(([a, b, w]) => [index.get(a), index.get(b), w]);
	// Flows to a machine that cannot move are a pull towards its fixed spot.
	const anchors = [];
	for (const [a, b, w] of flows.edges) {
		const fa = fixed.find((m) => m.uid === a);
		const fb = fixed.find((m) => m.uid === b);
		if (fa && index.has(b)) anchors.push([index.get(b), fa.x, fa.z, w]);
		if (fb && index.has(a)) anchors.push([index.get(a), fb.x, fb.z, w]);
	}
	return { ok: true, movable, problem: { version: 1, depot, slots, items, edges, anchors } };
}

function slotAllows(geom, roomIdx, c, m, fixed, wallClearance, clearance) {
	if (roomAt(geom, c.x, c.z) !== roomIdx) return false;
	const { ex, ez } = extents(m.w, m.d, m.rotation);
	if (!fitsAt(geom, roomIdx, c.x, c.z, ex, ez, wallClearance)) return false;
	for (const f of fixed) {
		const fe = extents(f.w, f.d, f.rotation);
		if (Math.abs(f.x - c.x) < (fe.ex + ex) / 2 + clearance && Math.abs(f.z - c.z) < (fe.ez + ez) / 2 + clearance) return false;
	}
	return true;
}

/** Objective value of an assignment (item index to slot index) under a problem. */
export function assignmentCost(problem, assign) {
	const { slots, items, edges, depot, anchors = [] } = problem;
	let total = 0;
	for (let i = 0; i < items.length; i++) {
		const s = slots[assign[i]];
		total += items[i].depotWeight * manhattan(s.x, s.z, depot.x, depot.z);
	}
	for (const [a, b, w] of edges) {
		const p = slots[assign[a]];
		const q = slots[assign[b]];
		total += w * manhattan(p.x, p.z, q.x, q.z);
	}
	for (const [i, x, z, w] of anchors) {
		const s = slots[assign[i]];
		total += w * manhattan(s.x, s.z, x, z);
	}
	return total;
}

/** Is the assignment complete, within every machine's allowed slots, and using each slot once? */
export function isFeasible(problem, assign) {
	if (!Array.isArray(assign) || assign.length !== problem.items.length) return false;
	const used = new Set();
	for (let i = 0; i < assign.length; i++) {
		const s = assign[i];
		if (!Number.isInteger(s) || used.has(s) || !problem.items[i].allowed.includes(s)) return false;
		used.add(s);
	}
	return true;
}

/**
 * The local solver: greedy start (heaviest machines nearest the depot), then
 * best-improvement swaps and moves to free slots until nothing improves.
 * Deterministic: the same problem always gives the same layout.
 */
export function solveLocal(problem, { maxRounds = 200 } = {}) {
	const { slots, items, edges, depot, anchors = [] } = problem;
	const n = items.length;
	const pull = new Array(n).fill(0);
	items.forEach((it, i) => (pull[i] += it.depotWeight));
	for (const [a, b, w] of edges) {
		pull[a] += w;
		pull[b] += w;
	}
	const order = [...Array(n).keys()].sort((a, b) => pull[b] - pull[a] || a - b);
	const assign = new Array(n).fill(-1);
	const owner = new Map();
	for (const i of order) {
		const free = items[i].allowed.filter((s) => !owner.has(s));
		free.sort((p, q) => manhattan(slots[p].x, slots[p].z, depot.x, depot.z) - manhattan(slots[q].x, slots[q].z, depot.x, depot.z) || p - q);
		if (!free.length) return null;
		assign[i] = free[0];
		owner.set(free[0], i);
	}
	if (!isFeasible(problem, assign)) return repairMatching(problem);

	const nbrs = Array.from({ length: n }, () => []);
	for (const [a, b, w] of edges) {
		nbrs[a].push([b, w]);
		nbrs[b].push([a, w]);
	}
	const anchorsOf = Array.from({ length: n }, () => []);
	for (const [i, x, z, w] of anchors) anchorsOf[i].push([x, z, w]);
	const at = (i, s) => {
		const p = slots[s];
		let c = items[i].depotWeight * manhattan(p.x, p.z, depot.x, depot.z);
		for (const [x, z, w] of anchorsOf[i]) c += w * manhattan(p.x, p.z, x, z);
		return c;
	};
	// Cost of item i sitting in slot s while its neighbours are where `assign` has them (j excluded).
	const local = (i, s, skip) => {
		let c = at(i, s);
		const p = slots[s];
		for (const [j, w] of nbrs[i]) {
			if (j === skip) continue;
			const q = slots[assign[j]];
			c += w * manhattan(p.x, p.z, q.x, q.z);
		}
		return c;
	};
	const pairCost = (i, si, j, sj) => {
		let c = 0;
		for (const [k, w] of nbrs[i]) if (k === j) c += w * manhattan(slots[si].x, slots[si].z, slots[sj].x, slots[sj].z);
		return c;
	};
	for (let round = 0; round < maxRounds; round++) {
		let best = { delta: -1e-9, i: -1, s: -1, j: -1 };
		for (let i = 0; i < n; i++) {
			const cur = assign[i];
			for (const s of items[i].allowed) {
				if (s === cur) continue;
				const j = owner.has(s) ? owner.get(s) : -1;
				let delta;
				if (j < 0) {
					delta = local(i, s, -1) - local(i, cur, -1);
				} else {
					if (!items[j].allowed.includes(cur)) continue;
					const before = local(i, cur, j) + local(j, s, i) + pairCost(i, cur, j, s);
					const after = local(i, s, j) + local(j, cur, i) + pairCost(i, s, j, cur);
					delta = after - before;
				}
				if (delta < best.delta) best = { delta, i, s, j };
			}
		}
		if (best.i < 0) break;
		const cur = assign[best.i];
		if (best.j >= 0) {
			assign[best.j] = cur;
			owner.set(cur, best.j);
		} else owner.delete(cur);
		assign[best.i] = best.s;
		owner.set(best.s, best.i);
	}
	return assign;
}

/** Bipartite matching (augmenting paths) for the rare case the greedy start leaves a machine without a slot. */
function repairMatching(problem) {
	const { items } = problem;
	const matchSlot = new Map();
	const tryItem = (i, seen) => {
		for (const s of items[i].allowed) {
			if (seen.has(s)) continue;
			seen.add(s);
			if (!matchSlot.has(s) || tryItem(matchSlot.get(s), seen)) {
				matchSlot.set(s, i);
				return true;
			}
		}
		return false;
	};
	for (let i = 0; i < items.length; i++) if (!tryItem(i, new Set())) return null;
	const assign = new Array(items.length).fill(-1);
	for (const [s, i] of matchSlot) assign[i] = s;
	return assign;
}

/** Move the movable machines to an assignment's slots. Boxes travel with their rack. */
export function applyAssignment(layout, movable, problem, assign) {
	const where = new Map(movable.map((m, i) => [m.uid, problem.slots[assign[i]]]));
	const machines = layout.machines.map((m) => {
		const s = where.get(m.uid);
		return s ? { ...m, x: s.x, z: s.z, placed: 'optimized' } : m;
	});
	return { ...layout, machines };
}

/**
 * Optimise a layout. `remote` is an optional async solver (the OR-Tools worker):
 * its answer is checked for feasibility and recomputed here before it is used.
 * @returns {Promise<{ ok: boolean, reason?: string, layout?: object, engine?: string, before?: number, after?: number, improvementPct?: number, ms?: number, note?: string }>}
 */
export async function optimizeLayout(layout, { remote = null, ...options } = {}) {
	const built = buildProblem(layout, options);
	if (!built.ok) return { ok: false, reason: built.reason };
	const { problem, movable } = built;
	const depot = problem.depot;
	const before = travelCost(layout.machines, depot);
	const t0 = Date.now();
	let assign = null;
	let engine = 'local';
	let note = '';
	if (remote) {
		try {
			const answer = await remote(problem);
			if (answer && isFeasible(problem, answer.assign)) {
				assign = answer.assign;
				engine = answer.engine || 'ortools';
			} else note = 'The remote solver returned an unusable answer, so the local solver ran.';
		} catch (err) {
			note = `The OR-Tools solver was unavailable (${err?.message || 'offline'}), so the local solver ran.`;
		}
	}
	if (!assign) assign = solveLocal(problem);
	if (!assign) return { ok: false, reason: 'No placement satisfies the clearance and wall constraints. Lower the clearance or unlock more rows.' };
	const candidate = applyAssignment(layout, movable, problem, assign);
	const after = travelCost(candidate.machines, depot);
	const ms = Date.now() - t0;
	if (after >= before - 1e-6) {
		return { ok: true, layout, engine, before, after: before, improvementPct: 0, ms, note: note || 'This layout is already at least as good as anything the solver found.', unchanged: true };
	}
	return { ok: true, layout: candidate, engine, before, after, improvementPct: ((before - after) / before) * 100, ms, note };
}
