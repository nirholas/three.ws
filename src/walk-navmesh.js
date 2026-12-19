// Navmesh navigation for /walk.
//
// Each walk environment is baked once, in a Web Worker, the first time it
// loads (and cached by environment name for the rest of the visit): the
// walkable disc sampled from the live terrain heightfield plus the
// environment's collider list (trees, walls, benches, the billboard posts).
// A `move` from the remote-control channel, a voice "walk to", or a minimap
// click then plans a path around those obstacles (src/shared/navmesh/) and
// the WalkNavigator below feeds its waypoints, one at a time, to the page's
// existing waypoint locomotion, so the avatar still walks through the
// physics character controller, faces where it goes and animates as before.
//
// The navigator keeps the status of the last move (walking, arrived,
// unreachable, cancelled, stuck) for the control channel's /state and for
// the voice tools, which never say "arrived" before the walk resolved.

import { CylinderGeometry, BoxGeometry, BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import { collectNavGeometry } from './shared/navmesh/geometry.js';
import { bakeNavmeshArrays } from './shared/navmesh/bake.js';
import { findPath, pathLength } from './shared/navmesh/query.js';

// The bake parameters for every walk world: the avatar's physics capsule is
// 0.3 m in radius, and the character controller autosteps 0.4 m.
export const WALK_BAKE_PARAMS = Object.freeze({ agentRadius: 0.35, agentHeight: 1.7, maxClimb: 0.35, maxSlope: 45, cellSize: 0.1 });

const GRID_STEP = 0.5; // m between terrain samples

/**
 * A Group holding the walk world's navigation input: the ground disc from
 * `heightAt(x, z)` within `radius`, and one mesh per collider descriptor
 * ({ type: 'box', position, halfExtents, rotationY } or { type: 'cylinder',
 * position, radius, halfHeight }), the same shapes the physics solver uses.
 */
export function buildWalkNavScene({ heightAt, radius, obstacles = [] }) {
	const group = new Group();
	group.add(new Mesh(groundDisc(heightAt, radius)));
	for (const o of obstacles) {
		let mesh;
		if (o.type === 'cylinder') {
			mesh = new Mesh(new CylinderGeometry(o.radius, o.radius, o.halfHeight * 2, 16));
		} else if (o.type === 'box') {
			mesh = new Mesh(new BoxGeometry(o.halfExtents.x * 2, o.halfExtents.y * 2, o.halfExtents.z * 2));
			mesh.rotation.y = o.rotationY || 0;
		} else {
			continue;
		}
		mesh.position.set(o.position.x, o.position.y, o.position.z);
		group.add(mesh);
	}
	group.updateMatrixWorld(true);
	return group;
}

function groundDisc(heightAt, radius) {
	const n = Math.ceil((radius * 2) / GRID_STEP);
	const origin = -n * GRID_STEP * 0.5;
	const positions = [];
	for (let j = 0; j <= n; j++) {
		for (let i = 0; i <= n; i++) {
			const x = origin + i * GRID_STEP;
			const z = origin + j * GRID_STEP;
			positions.push(x, heightAt(x, z), z);
		}
	}
	const indices = [];
	const row = n + 1;
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const cx = origin + (i + 0.5) * GRID_STEP;
			const cz = origin + (j + 0.5) * GRID_STEP;
			if (Math.hypot(cx, cz) > radius) continue;
			const a = j * row + i;
			// Wound so the face normal points up (Recast reads it as floor).
			indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
		}
	}
	const g = new BufferGeometry();
	g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
	g.setIndex(indices);
	return g;
}

/** Bakes walk environments once each and caches them by name. */
export function createWalkNavmeshCache({ bake = bakeNavmeshArrays } = {}) {
	const cache = new Map(); // env name -> Promise<Navmesh | null>
	const ready = new Map(); // env name -> Navmesh
	const errors = new Map();
	return {
		/** Start (or reuse) the bake for `name`. Resolves the navmesh, or null when it failed. */
		prepare(name, input) {
			if (!cache.has(name)) {
				const scene = buildWalkNavScene(input);
				const geometry = collectNavGeometry(scene, { agentHeight: WALK_BAKE_PARAMS.agentHeight });
				const job = bake(geometry, WALK_BAKE_PARAMS, { worker: true }).then(
					(navmesh) => {
						ready.set(name, navmesh);
						return navmesh;
					},
					(err) => {
						errors.set(name, err);
						cache.delete(name); // a later visit to this world tries again
						return null;
					},
				);
				cache.set(name, job);
			}
			return cache.get(name);
		},
		get(name) {
			return ready.get(name) || null;
		},
		error(name) {
			return errors.get(name) || null;
		},
		pending(name) {
			return cache.get(name) || null;
		},
	};
}

/**
 * The places a walker can be sent by name: the environment's landmarks
 * (public/environments/<env>/dialogue.json) and the NPCs walking in it. When
 * there are none, the four compass points 5 m from the avatar, so a request
 * still means something and no place is ever made up.
 */
export function listWalkPlaces({ landmarks = [], npcs = [], avatar = null, radius = 11.5 } = {}) {
	const places = [];
	for (const lm of landmarks) {
		if (typeof lm?.name === 'string' && Array.isArray(lm.pos)) places.push({ name: lm.name, x: lm.pos[0], z: lm.pos[2], kind: 'landmark' });
	}
	for (const n of npcs) {
		if (typeof n?.label === 'string' && n.label) places.push({ name: n.label, x: n.x, z: n.z, kind: 'npc' });
	}
	if (!places.length && avatar) {
		const dirs = [
			['north', 0, 1],
			['east', 1, 0],
			['south', 0, -1],
			['west', -1, 0],
		];
		for (const [name, dx, dz] of dirs) {
			let x = avatar.x + dx * 5;
			let z = avatar.z + dz * 5;
			const r = Math.hypot(x, z);
			if (r > radius) {
				x *= radius / r;
				z *= radius / r;
			}
			places.push({ name: `5 metres ${name}`, x, z, kind: 'compass' });
		}
	}
	return places;
}

function norm(s) {
	return String(s || '')
		.toLowerCase()
		.replace(/[^a-z0-9 ]+/g, ' ')
		.replace(/\b(the|a|an|to|over|by)\b/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** The place `name` refers to: exact, then contained, then most shared words. Null when nothing fits. */
export function resolveWalkPlace(name, places) {
	const want = norm(name);
	if (!want) return null;
	const scored = places.map((p) => ({ p, n: norm(p.name) }));
	const exact = scored.find((s) => s.n === want);
	if (exact) return exact.p;
	const contained = scored.find((s) => s.n.includes(want) || want.includes(s.n));
	if (contained) return contained.p;
	const words = new Set(want.split(' '));
	let best = null;
	let bestScore = 0;
	for (const s of scored) {
		const score = s.n.split(' ').filter((w) => w.length > 2 && words.has(w)).length;
		if (score > bestScore) {
			best = s.p;
			bestScore = score;
		}
	}
	return best;
}

/**
 * Follows a planned path one waypoint at a time. The page reads current()
 * for its waypoint target, calls reached() when the avatar gets there,
 * tick(position, dt) every frame (stuck detection), and cancel() when the
 * visitor takes over. Each begin() returns a promise that resolves on arrival
 * and rejects with { code } otherwise.
 */
export class WalkNavigator {
	constructor({ onChange = null, stuckAfterS = 3 } = {}) {
		this.onChange = onChange;
		this.stuckAfterS = stuckAfterS;
		this.seq = 0;
		this.status = 'idle';
		this.place = null;
		this.reason = null;
		this.target = null;
		this.path = null;
		this.index = 0;
		this.speed = 1;
		this._pending = null;
		this._best = Infinity;
		this._still = 0;
		this._started = 0;
		this._travelled = 0;
		this._last = null;
	}

	get active() {
		return this.status === 'walking' && !!this.path;
	}

	/** Start walking `path` (from findPath). `meta` is { place, target, speed }. */
	begin(path, { place = null, target = null, speed = 1 } = {}) {
		this._settle('cancelled', 'replaced');
		this.seq++;
		this.path = path;
		this.index = path.length > 1 ? 1 : 0;
		this.place = place;
		this.target = target || { x: path[path.length - 1].x, z: path[path.length - 1].z };
		this.speed = speed;
		this.reason = null;
		this._best = Infinity;
		this._still = 0;
		this._started = performance.now();
		this._travelled = 0;
		this._last = null;
		this._set('walking');
		const seq = this.seq;
		return new Promise((resolve, reject) => {
			this._pending = { seq, resolve, reject };
			if (path.length < 2) this.reached();
		});
	}

	/** Record a move that could not start (unreachable, unknown place). */
	fail(status, { place = null, target = null, reason = null } = {}) {
		this._settle('cancelled', 'replaced');
		this.seq++;
		this.path = null;
		this.place = place;
		this.target = target;
		this.reason = reason;
		this._set(status);
	}

	/** The waypoint to head for now ({ x, z }), or null. */
	current() {
		if (!this.active) return null;
		const p = this.path[this.index];
		return { x: p.x, z: p.z };
	}

	isFinalWaypoint() {
		return this.active && this.index === this.path.length - 1;
	}

	/** Metres left from `pos` along the rest of the path. */
	remaining(pos) {
		if (!this.active) return 0;
		const rest = this.path.slice(this.index);
		return Math.hypot(rest[0].x - pos.x, rest[0].z - pos.z) + pathLength(rest);
	}

	/** The avatar reached the current waypoint: advance, or arrive. Returns the next waypoint or null. */
	reached() {
		if (!this.active) return null;
		if (this.index < this.path.length - 1) {
			this.index++;
			this._best = Infinity;
			this._still = 0;
			return this.current();
		}
		this.path = null;
		this._set('arrived');
		this._settle('arrived');
		return null;
	}

	/** The visitor took over (joystick, keys) or a new command replaced this one. */
	cancel(reason = 'cancelled') {
		if (!this.active) return;
		this.path = null;
		this.reason = reason;
		this._set('cancelled');
		this._settle('cancelled', reason);
	}

	/** Every frame while walking: track distance and notice a blocked avatar. */
	tick(pos, dt) {
		if (!this.active) return;
		if (this._last) this._travelled += Math.hypot(pos.x - this._last.x, pos.z - this._last.z);
		this._last = { x: pos.x, z: pos.z };
		const wp = this.path[this.index];
		const d = Math.hypot(wp.x - pos.x, wp.z - pos.z);
		if (d < this._best - 0.05) {
			this._best = d;
			this._still = 0;
		} else {
			this._still += dt;
		}
		if (this._still > this.stuckAfterS) {
			this.path = null;
			this.reason = 'blocked';
			this._set('stuck');
			this._settle('stuck', 'blocked');
		}
	}

	/** Query params for the control poll (see api/walk/control/[action].js). */
	report() {
		if (this.status === 'idle' && !this.seq) return null;
		const out = { nav: this.status, navSeq: String(this.seq) };
		if (this.place) out.navPlace = this.place.slice(0, 80);
		if (this.reason) out.navReason = String(this.reason).slice(0, 40);
		if (this.target) {
			out.navX = this.target.x.toFixed(3);
			out.navZ = this.target.z.toFixed(3);
		}
		return out;
	}

	_set(status) {
		this.status = status;
		this.onChange?.(this);
	}

	_settle(outcome, reason) {
		const p = this._pending;
		if (!p) return;
		this._pending = null;
		if (outcome === 'arrived') {
			p.resolve({
				status: 'arrived',
				place: this.place,
				distance_m: Math.round(this._travelled * 100) / 100,
				ms: Math.round(performance.now() - this._started),
			});
		} else {
			const err = new Error(outcome === 'stuck' ? 'Something is in the way.' : 'The walk was cancelled.');
			err.code = outcome;
			err.reason = reason;
			p.reject(err);
		}
	}
}

/**
 * Plan a walk on `navmesh` from `from` to `target` ({ x, z }). Returns the
 * findPath result: waypoints, or { unreachable, nearest, reason }. A target
 * that is an NPC or landmark may stand inside its own collider, so named
 * places search a wider radius for the nearest standable point.
 */
export function planWalk(navmesh, from, target, { named = false } = {}) {
	return findPath(navmesh, { x: from.x, z: from.z }, { x: target.x, z: target.z }, { maxSnap: named ? 2 : 1 });
}
