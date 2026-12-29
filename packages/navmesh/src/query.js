// Path queries on a baked Navmesh (./navmesh.js).
//
//   findPath(navmesh, from, to)  -> [{ x, y, z }, ...]  waypoints, start first
//                                 | { unreachable: true, nearest, reason, partial }
//   closestPoint(navmesh, p)     -> { x, y, z } | null
//
// Points are { x, y?, z } (three.js Vector3s work). A point without a y (a
// minimap click) is searched within 12 m above and below y = 0; give a y when
// the ground lies elsewhere or there are several floors.
//
// A goal counts as reachable when the navmesh holds a point within `maxSnap`
// metres of it (default 1 m, horizontally) and the path actually ends there.
// When the goal is on an island the start cannot reach (a sealed room), Detour
// returns a partial path; that is reported as unreachable with `nearest`, the
// closest point the agent could get to, and `partial`, the path there.

const SNAP_DEFAULT = 1;
const PATH_POLYS = 256; // corridor length tried first
const TALL = 12; // m of vertical search when a point carries no y

function extents(point, maxSnap) {
	const hasY = Number.isFinite(point?.y);
	return { x: maxSnap, y: hasY ? Math.max(2, maxSnap) : TALL, z: maxSnap };
}

function center(point) {
	return { x: Number(point.x), y: Number.isFinite(point.y) ? point.y : 0, z: Number(point.z) };
}

function horiz(a, b) {
	return Math.hypot(a.x - b.x, a.z - b.z);
}

/** The closest point on the navmesh within maxSnap metres of `point`, or null. */
export function closestPoint(navmesh, point, { maxSnap = SNAP_DEFAULT } = {}) {
	if (!navmesh || navmesh.disposed) return null;
	if (!Number.isFinite(Number(point?.x)) || !Number.isFinite(Number(point?.z))) return null;
	const res = navmesh.query.findClosestPoint(center(point), { halfExtents: extents(point, maxSnap) });
	if (!res.success || !res.polyRef) return null;
	const p = res.point;
	// A millimetre more, as Detour rounds coordinates to 32-bit floats.
	if (horiz(p, point) > maxSnap + 1e-3) return null;
	return { x: p.x, y: p.y, z: p.z };
}

/**
 * Waypoints from `from` to `to`, or { unreachable: true, nearest, reason }.
 * Options: maxSnap (m, how far off the navmesh a goal may be; give an object's
 * radius when walking up to a thing), startSnap (m, the same for the start).
 */
export function findPath(navmesh, from, to, { maxSnap = SNAP_DEFAULT, startSnap = 2 } = {}) {
	const start = closestPoint(navmesh, from, { maxSnap: startSnap });
	if (!start) return { unreachable: true, nearest: null, reason: 'start_off_navmesh', partial: [] };
	const goal = closestPoint(navmesh, to, { maxSnap });
	if (!goal) {
		// Say where the agent could get to: the navmesh point nearest the goal
		// within a wide search, if it is reachable from here.
		const wide = closestPoint(navmesh, to, { maxSnap: Math.max(maxSnap * 4, 6) });
		const towards = wide ? straightPath(navmesh, start, wide) : null;
		const reach = towards && towards.length && arrives(navmesh, towards[towards.length - 1], wide) ? wide : null;
		return { unreachable: true, nearest: reach, reason: 'goal_off_navmesh', partial: reach ? towards : [] };
	}
	let path = straightPath(navmesh, start, goal);
	// A corridor that long was cut off, which looks just like a blocked way.
	if (path?.length && navmesh.polyCount > PATH_POLYS && !arrives(navmesh, path[path.length - 1], goal)) {
		path = straightPath(navmesh, start, goal, navmesh.polyCount);
	}
	if (!path || !path.length) return { unreachable: true, nearest: start, reason: 'no_path', partial: [] };
	const end = path[path.length - 1];
	if (!arrives(navmesh, end, goal)) {
		return { unreachable: true, nearest: end, reason: 'blocked', partial: path };
	}
	return path;
}

// Whether a path's end counts as the goal. Two floors one above the other are
// at least an agent's height apart, so half of that tells them apart.
function arrives(navmesh, end, goal) {
	const { cellSize, agentHeight } = navmesh.params;
	return horiz(end, goal) <= Math.max(0.15, cellSize * 2.5) && Math.abs(end.y - goal.y) <= agentHeight / 2;
}

function straightPath(navmesh, a, b, maxPolys = PATH_POLYS) {
	const res = navmesh.query.computePath(a, b, {
		halfExtents: { x: 0.5, y: 2, z: 0.5 },
		maxPathPolys: maxPolys,
		maxStraightPathPoints: maxPolys + 2,
	});
	if (!res.success) return null;
	return res.path.map((p) => ({ x: p.x, y: p.y, z: p.z }));
}

/** Total horizontal length of a waypoint list, in metres. */
export function pathLength(path) {
	let len = 0;
	for (let i = 1; i < path.length; i++) len += horiz(path[i - 1], path[i]);
	return len;
}
