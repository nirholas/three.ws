// Navmesh: bake a three.js scene, query it, and walk an avatar over it.
//
//   import { bakeNavmesh, findPath, walkTo } from '@three-ws/navmesh';
//
// Recast/Detour load lazily on the first bake or load, so importing this
// module costs only the small JS around them.

export { bakeNavmesh, bakeNavmeshArrays, estimateBakeMs, WORKER_THRESHOLD_MS } from './bake.js';
export { BAKE_DEFAULTS, MAX_CELLS, NavmeshBakeError, normalizeBakeParams } from './bake-core.js';
export { Navmesh, loadNavmesh, loadNavmeshJSON } from './navmesh.js';
export { findPath, closestPoint, pathLength } from './query.js';
export { walkTo, walkPath, PathFollower, WalkError, rafTicker } from './walk-to.js';
export { collectNavGeometry, effectiveNavMode, ownNavMode, NAV_MODES, MAX_TRIANGLES, actorRoots, isActor } from './geometry.js';
