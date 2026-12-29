// walkTo(avatar, target, { navmesh, speed, onStep, signal }): walk an avatar
// along a navmesh path to a goal.
//
// The avatar steers smoothly along the waypoints (eased acceleration, a short
// look-ahead at corners, slowing on arrival), stands upright, turns to face
// where it is going, and stays on the navmesh, following its height.
//
// Two optional hooks:
//   stateMachine  { fire(event) }: gets 'walk' at the start and 'walk-end' at
//                 the end, however the walk ends. Read from
//                 avatar.userData.stateMachine when not passed.
//   character     { move({ x, y, z }) -> { position: { x, y, z } } }: a physics
//                 character controller. Every step goes through it, so walls
//                 and props collide for real; y is a small downward push.
//
// The avatar's position is used as a world position, so its parents must not
// be moved, turned or scaled.
//
// Resolves { status: 'arrived', distance_m, path_m, ms }. Rejects with a WalkError
// whose code is 'unreachable' (with `nearest`, the closest reachable point),
// 'cancelled' (the AbortSignal fired) or 'stuck' (the controller stopped the
// avatar for ~2 s, for example a door that closed after the bake). An error
// thrown by onStep or a hook ends the walk and is passed on.
//
// Frames come from requestAnimationFrame unless `ticker(cb) -> stop` is given
// (a scene runtime's own update loop, or a test clock); cb receives dt in s.

import { closestPoint, findPath, pathLength } from './query.js';

export class WalkError extends Error {
	constructor(code, message, extra = {}) {
		super(message);
		this.name = 'WalkError';
		this.code = code;
		Object.assign(this, extra);
	}
}

const TAU = Math.PI * 2;

function shortestAngle(from, to) {
	let d = (to - from) % TAU;
	if (d > Math.PI) d -= TAU;
	if (d < -Math.PI) d += TAU;
	return d;
}

function horiz(a, b) {
	return Math.hypot(a.x - b.x, a.z - b.z);
}

export function rafTicker(cb) {
	if (typeof requestAnimationFrame !== 'function') {
		let last = performance.now();
		const id = setInterval(() => {
			const now = performance.now();
			cb(Math.min(0.1, (now - last) / 1000));
			last = now;
		}, 16);
		return () => clearInterval(id);
	}
	let id = 0;
	let last = performance.now();
	const loop = (t) => {
		const dt = Math.min(0.1, Math.max(0, (t - last) / 1000));
		last = t;
		cb(dt);
		id = requestAnimationFrame(loop);
	};
	id = requestAnimationFrame(loop);
	return () => cancelAnimationFrame(id);
}

/**
 * Steering along a fixed waypoint list. step(dt) advances the avatar one
 * frame and returns true once it has arrived. With a `navmesh` the avatar is
 * kept on it; without one it moves freely between the waypoints.
 */
export class PathFollower {
	constructor(avatar, path, { speed = 1.4, navmesh = null, character = null, turnRate = 10, accel = 6, arriveRadius = 0.08, slowRadius = 0.9 } = {}) {
		this.avatar = avatar;
		if (!path.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))) throw new TypeError('every waypoint needs a finite x and z');
		this.path = path.map((p) => ({ x: p.x, y: Number.isFinite(p.y) ? p.y : avatar.position.y, z: p.z }));
		if (!Number.isFinite(speed)) throw new TypeError('speed must be a number');
		this.speed = Math.max(0.1, speed);
		this.navmesh = navmesh;
		this.character = character;
		this.turnRate = turnRate;
		this.accel = accel;
		this.arriveRadius = arriveRadius;
		this.slowRadius = slowRadius;
		this.index = this.path.length > 1 ? 1 : 0;
		this.vx = 0;
		this.vz = 0;
		this.travelled = 0;
		this.done = this.path.length < 1;
		// Along the path, not straight to the goal: that may be one floor up.
		if (!this.done) this.done = this.remaining() <= arriveRadius;
		this._stuckFor = 0;
	}

	get goal() {
		return this.path[this.path.length - 1];
	}

	/** Metres left along the path from the avatar. */
	remaining() {
		if (this.done) return 0;
		let len = horiz(this.avatar.position, this.path[this.index]);
		for (let i = this.index + 1; i < this.path.length; i++) len += horiz(this.path[i - 1], this.path[i]);
		return len;
	}

	step(dt) {
		if (this.done || !(dt > 0 && dt < Infinity)) return this.done;
		const pos = this.avatar.position;
		const last = this.path.length - 1;
		// Pass intermediate waypoints once close enough; the final one needs a
		// real arrival.
		while (this.index < last && horiz(pos, this.path[this.index]) < Math.max(0.25, this.speed * dt * 1.5)) this.index++;
		const target = this.path[this.index];
		let dx = target.x - pos.x;
		let dz = target.z - pos.z;
		const d = Math.hypot(dx, dz);
		const remaining = this.remaining();
		if (this.index === last && d <= this.arriveRadius) {
			this._finish();
			return true;
		}
		dx /= d || 1;
		dz /= d || 1;
		// Corner look-ahead: within a metre of a turn, start blending toward the
		// leg after it so the avatar rounds the corner instead of pivoting.
		if (this.index < last && d < 1) {
			const next = this.path[this.index + 1];
			let nx = next.x - target.x;
			let nz = next.z - target.z;
			const nl = Math.hypot(nx, nz) || 1;
			nx /= nl;
			nz /= nl;
			const w = (1 - d) * 0.5;
			dx = dx * (1 - w) + nx * w;
			dz = dz * (1 - w) + nz * w;
			const l = Math.hypot(dx, dz) || 1;
			dx /= l;
			dz /= l;
		}
		// Arrival easing: full speed until slowRadius from the goal, then ease
		// down (never below a fifth, so the last centimetres do not crawl).
		const want = this.speed * Math.max(0.2, Math.min(1, remaining / this.slowRadius));
		const k = 1 - Math.exp(-this.accel * dt);
		this.vx += (dx * want - this.vx) * k;
		this.vz += (dz * want - this.vz) * k;
		let mx = this.vx * dt;
		let mz = this.vz * dt;
		const ml = Math.hypot(mx, mz);
		// Never step past the final goal.
		if (this.index === last && ml > d) {
			mx *= d / ml;
			mz *= d / ml;
		}
		const before = { x: pos.x, z: pos.z };
		if (this.character) {
			const res = this.character.move({ x: mx, y: -0.05, z: mz });
			pos.set(res.position.x, res.position.y, res.position.z);
		} else {
			pos.x += mx;
			pos.z += mz;
			pos.y = this._groundY(pos);
			this._holdToNavmesh(pos, before);
		}
		const moved = horiz(before, pos);
		this.travelled += moved;
		// Stuck: the controller held the avatar while it wanted to move.
		this._stuckFor = moved < want * dt * 0.15 ? this._stuckFor + dt : 0;
		const yaw = Math.atan2(this.vx, this.vz);
		if (Math.hypot(this.vx, this.vz) > 0.05) {
			// Not rotation.y: past 90 degrees lookAt() and quaternions leave angles
			// like (-PI, y, -PI), where y alone turns the avatar the other way.
			const q = this.avatar.quaternion;
			const facing = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
			this.avatar.rotation.set(0, facing + shortestAngle(facing, yaw) * (1 - Math.exp(-this.turnRate * dt)), 0);
		}
		return false;
	}

	get stuck() {
		return this._stuckFor > 2;
	}

	// Height along the current leg, interpolated between its waypoints.
	_groundY(pos) {
		const b = this.path[this.index];
		const a = this.path[Math.max(0, this.index - 1)];
		const len = horiz(a, b);
		if (len < 1e-6) return b.y;
		const t = Math.min(1, Math.max(0, 1 - horiz(pos, b) / len));
		return a.y + (b.y - a.y) * t;
	}

	// Easing and corner look-ahead leave the planned line, which already runs
	// as close to the walls as an agent may go, and the line between two
	// waypoints ignores hills. The navmesh corrects both.
	_holdToNavmesh(pos, before) {
		if (!this.navmesh) return;
		const on = closestPoint(this.navmesh, pos, { maxSnap: 1 });
		if (!on) return;
		// An avatar that starts off the navmesh walks onto it, it does not jump.
		const reach = Math.max(0.05, horiz(before, pos) * 1.5);
		if (horiz(on, pos) <= reach) {
			pos.x = on.x;
			pos.z = on.z;
		}
		pos.y = on.y;
	}

	_finish() {
		const g = this.goal;
		if (!this.character) this.avatar.position.set(g.x, g.y, g.z);
		this.vx = 0;
		this.vz = 0;
		this.done = true;
	}
}

function machineOf(avatar, stateMachine) {
	const sm = stateMachine || avatar?.userData?.stateMachine || null;
	return sm && typeof sm.fire === 'function' ? sm : null;
}

/**
 * Walk `avatar` (an Object3D) to `target` ({ x, y?, z }) over `navmesh`.
 * Options: speed (m/s), onStep({ position, remaining_m, waypoint, of }),
 * signal (AbortSignal), character, stateMachine, ticker, maxSnap (m a goal may
 * sit off the navmesh: give an object's radius to walk up to a thing).
 */
export function walkTo(avatar, target, opts = {}) {
	const { navmesh, signal = null, maxSnap } = opts;
	if (!navmesh) return Promise.reject(new WalkError('no_navmesh', 'This scene has no navmesh yet. Bake one first.'));
	if (signal?.aborted) return Promise.reject(cancelled(avatar));
	const result = findPath(navmesh, avatar.position, target, { maxSnap: maxSnap ?? undefined });
	if (!Array.isArray(result)) {
		return Promise.reject(
			new WalkError('unreachable', 'There is no way to walk there from here.', { nearest: result.nearest, reason: result.reason, partial: result.partial }),
		);
	}
	return walkPath(avatar, result, opts);
}

function cancelled(avatar) {
	const { x, y, z } = avatar.position;
	return new WalkError('cancelled', 'The walk was cancelled.', { position: { x, y, z } });
}

/**
 * Follow an already-planned path (see walkTo for the options and results).
 * Without `navmesh` the avatar may cut corners slightly.
 */
export async function walkPath(avatar, path, { navmesh = null, speed = 1.4, onStep = null, signal = null, character = null, stateMachine = null, ticker = rafTicker } = {}) {
	const started = performance.now();
	if (signal?.aborted) throw cancelled(avatar);
	const follower = new PathFollower(avatar, path, { speed, navmesh, character });
	const sm = machineOf(avatar, stateMachine);
	if (follower.done) {
		return { status: 'arrived', distance_m: 0, ms: 0, path_m: 0 };
	}
	return new Promise((resolve, reject) => {
		let stop = null;
		let settled = false;
		const finish = (fn, value) => {
			if (settled) return;
			settled = true;
			stop?.();
			signal?.removeEventListener('abort', onAbort);
			try {
				sm?.fire('walk-end');
				fn(value);
			} catch (err) {
				reject(err);
			}
		};
		const onAbort = () => finish(reject, cancelled(avatar));
		const frame = (dt) => {
			const arrived = follower.step(dt);
			onStep?.({
				position: { x: avatar.position.x, y: avatar.position.y, z: avatar.position.z },
				remaining_m: follower.remaining(),
				waypoint: follower.index,
				of: follower.path.length - 1,
			});
			if (arrived) {
				finish(resolve, {
					status: 'arrived',
					distance_m: Math.round(follower.travelled * 100) / 100,
					path_m: Math.round(pathLength(follower.path) * 100) / 100,
					ms: Math.round(performance.now() - started),
				});
			} else if (follower.stuck) {
				finish(reject, new WalkError('stuck', 'Something is in the way that was not there when the navmesh was baked.', { position: { ...avatar.position } }));
			}
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		try {
			sm?.fire('walk');
			stop = ticker((dt) => {
				if (settled) return;
				try {
					frame(dt);
				} catch (err) {
					finish(reject, err);
				}
			});
		} catch (err) {
			finish(reject, err);
		}
		// A ticker that finished synchronously (test clocks) already settled.
		if (settled) stop?.();
	});
}
