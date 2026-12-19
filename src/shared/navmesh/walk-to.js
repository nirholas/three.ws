// walkTo(avatar, target, { navmesh, speed, onStep, signal }): walk an avatar
// along a navmesh path to a goal.
//
// The avatar steers smoothly along the waypoints (eased acceleration, a short
// look-ahead at corners, slowing on arrival), turns to face where it is going,
// and fires `walk` then `walk-end` on its animation state machine when it has
// one (src/animation-state-machine.js; pass `stateMachine`, or set
// avatar.userData.stateMachine). With a PhysicsWorld character
// (src/physics/physics-world.js createCharacter) every step goes through the
// character controller, so walls and props still collide for real.
//
// Resolves { status: 'arrived', distance_m, ms }. Rejects with a WalkError
// whose code is 'unreachable' (with `nearest`, the closest reachable point),
// 'cancelled' (the AbortSignal fired) or 'stuck' (the controller stopped the
// avatar for ~2 s, for example a door that closed after the bake).
//
// Frames come from requestAnimationFrame unless `ticker(cb) -> stop` is given
// (a scene runtime's own update loop, or a test clock); cb receives dt in s.

import { findPath, pathLength } from './query.js';

export class WalkError extends Error {
	constructor(code, message, extra = {}) {
		super(message);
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
 * frame and returns true once it has arrived. Pure apart from the avatar it
 * moves, so /walk and Scene Studio share it.
 */
export class PathFollower {
	constructor(avatar, path, { speed = 1.4, character = null, turnRate = 10, accel = 6, arriveRadius = 0.08, slowRadius = 0.9 } = {}) {
		this.avatar = avatar;
		this.path = path.map((p) => ({ x: p.x, y: Number.isFinite(p.y) ? p.y : avatar.position.y, z: p.z }));
		this.speed = Math.max(0.1, speed);
		this.character = character;
		this.turnRate = turnRate;
		this.accel = accel;
		this.arriveRadius = arriveRadius;
		this.slowRadius = slowRadius;
		this.index = this.path.length > 1 ? 1 : 0;
		this.vx = 0;
		this.vz = 0;
		this.travelled = 0;
		this.done = this.path.length < 1 || horiz(avatar.position, this.path[this.path.length - 1]) <= arriveRadius;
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
		if (this.done || dt <= 0) return this.done;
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
		}
		const moved = horiz(before, pos);
		this.travelled += moved;
		// Stuck: the controller held the avatar while it wanted to move.
		this._stuckFor = moved < want * dt * 0.15 ? this._stuckFor + dt : 0;
		const yaw = Math.atan2(this.vx, this.vz);
		if (Math.hypot(this.vx, this.vz) > 0.05) {
			const r = this.avatar.rotation;
			r.y += shortestAngle(r.y, yaw) * (1 - Math.exp(-this.turnRate * dt));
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
	if (signal?.aborted) return Promise.reject(new WalkError('cancelled', 'The walk was cancelled.'));
	const result = findPath(navmesh, avatar.position, target, maxSnap ? { maxSnap } : {});
	if (!Array.isArray(result)) {
		return Promise.reject(
			new WalkError('unreachable', 'There is no way to walk there from here.', { nearest: result.nearest, reason: result.reason, partial: result.partial }),
		);
	}
	return walkPath(avatar, result, opts);
}

/** Follow an already-planned path (see walkTo for the options and results). */
export function walkPath(avatar, path, { speed = 1.4, onStep = null, signal = null, character = null, stateMachine = null, ticker = rafTicker } = {}) {
	const started = performance.now();
	const follower = new PathFollower(avatar, path, { speed, character });
	const sm = machineOf(avatar, stateMachine);
	if (follower.done) {
		return Promise.resolve({ status: 'arrived', distance_m: 0, ms: 0, path_m: 0 });
	}
	return new Promise((resolve, reject) => {
		let stop = null;
		let settled = false;
		const finish = (fn, value) => {
			if (settled) return;
			settled = true;
			stop?.();
			signal?.removeEventListener('abort', onAbort);
			sm?.fire('walk-end');
			fn(value);
		};
		const onAbort = () => finish(reject, new WalkError('cancelled', 'The walk was cancelled.', { position: { ...avatar.position } }));
		signal?.addEventListener('abort', onAbort, { once: true });
		sm?.fire('walk');
		stop = ticker((dt) => {
			if (settled) return;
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
		});
		// A ticker that finished synchronously (test clocks) already settled.
		if (settled) stop?.();
	});
}
