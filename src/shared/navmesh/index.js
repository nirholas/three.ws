// Navmesh: bake, query and walk (docs/navmesh.md).
//
//   import { bakeNavmesh, findPath, walkTo } from '../shared/navmesh/index.js';
//
// Recast/Detour load lazily on the first bake or load, so importing this
// module costs only the small JS around them.

export { bakeNavmesh, bakeNavmeshArrays, estimateBakeMs, WORKER_THRESHOLD_MS } from './bake.js';
export { BAKE_DEFAULTS, NavmeshBakeError, normalizeBakeParams } from './bake-core.js';
export { Navmesh, loadNavmesh, loadNavmeshJSON } from './navmesh.js';
export { findPath, closestPoint, pathLength } from './query.js';
export { walkTo, walkPath, PathFollower, WalkError, rafTicker } from './walk-to.js';
export { collectNavGeometry, effectiveNavMode, ownNavMode, NAV_MODES, actorRoots, isActor } from './geometry.js';

/**
 * Hand a bake to a NavGraph (src/game/npc/nav-graph.js) so the crowd that
 * rides it routes through three-pathfinding over the real walkable surface
 * from its next findPath() on.
 */
export function attachToNavGraph(navGraph, navmesh, { zoneId } = {}) {
	if (!navGraph || typeof navGraph.registerNavmesh !== 'function' || !navmesh) return false;
	navGraph.registerNavmesh({ geometry: navmesh.debugGeometry.clone(), ...(zoneId ? { zoneId } : {}) });
	return true;
}
