// Walk an <agent-3d> avatar through the props around it: the visitor drives it
// in third person (walk mode), or walkTo() sends it to an object on its own.
// Backs <agent-3d>.enterWalk(), walkInput(), walkTo() and friends
// (src/element.js) and "walk it" on /voice/grok/world.
//
// Body. The avatar's own model root (viewer.content) moves and turns on the
// floor; the shared animation library supplies the walk, jog and idle clips,
// retargeted onto any rig. The first time the walker takes the avatar it
// records where it stood (home), which way the rig faces and its height, so
// every distance below is in avatar heights and a model authored in
// centimetres walks like one in metres.
//
// Collision and routes come from src/world/walk-nav.js: each floor prop is
// its footprint box, the avatar a circle, and the stage a disc around home
// that grows to hold every prop. Props keep being laid out around home after
// the avatar walks away (PropStage reads layout()), so "on the left" means the
// same spot wherever the avatar is, and a shared link rebuilds the same place.
//
// Camera. In walk mode a follow camera sits behind and above the avatar;
// dragging the stage turns it, the wheel or a pinch moves it in and out, and
// movement keys are relative to it. Leaving walk mode eases the camera back to
// the orbit view it had, then refits the scene. A walkTo() outside walk mode
// leaves the camera alone: the orbit view already frames every prop.

import { CircleGeometry, Group, Mesh, MeshBasicMaterial, RingGeometry, Box3, Vector3 } from 'three';
import { estimateFacingYaw } from '../viewer/facing.js';
import { WALK_DEFAULTS, angleDelta, boxCentre, planPath, resolvePosition, stageRadius, yawTo } from './walk-nav.js';

const PERSON_M = 1.75;
const TURN_RATE = 11; // per second, exponential
const CAM = { dist: 2.4, minDist: 1.2, maxDist: 5.5, pitch: 0.32, minPitch: 0.05, maxPitch: 1.0, lookY: 0.62 }; // avatar heights, radians
const LOOK_YAW_PER_PX = 0.0085;
const LOOK_PITCH_PER_PX = 0.0055;
const RETURN_MS = 650;
const ARRIVE = 0.05; // heights from a waypoint that count as reaching it
const STUCK_S = 1.6;
const FACE_S = 0.9;
const ROUTE_MAX_S = 40;
const PUSH_RATE = 9;
const STAGE_FADE = 6;

/**
 * @typedef {object} WalkResult
 * @property {'arrived'|'blocked'|'no_path'|'cancelled'|'not_found'} status
 * @property {string} [reason]       cancelled: took_over | replaced | stopped | gone
 * @property {number} [distance_m]   metres walked, for a 1.75 m person
 * @property {number} [ms]
 */

export class StageWalker {
	/**
	 * @param {object} o
	 * @param {() => object|null} o.getViewer   the live src/viewer.js Viewer
	 * @param {{ footprints: () => object[], reframe?: () => void }} o.props   the PropStage
	 * @param {{ walk: () => string, idle: () => string, run?: () => string|null,
	 *           current: () => string|null, play: (name: string, fade: number) => unknown }} o.anim
	 * @param {(type: string, detail: object) => void} [o.emit]
	 * @param {() => boolean} [o.reducedMotion]
	 * @param {() => number} [o.now]
	 * @param {(cb: Function) => number} [o.raf]
	 * @param {(id: number) => void} [o.cancelRaf]
	 */
	constructor({ getViewer, props, anim, emit = () => {}, reducedMotion = () => false, now = () => performance.now(), raf = globalThis.requestAnimationFrame, cancelRaf = globalThis.cancelAnimationFrame }) {
		this._getViewer = getViewer;
		this._props = props;
		this._anim = anim;
		this._emit = emit;
		this._reduced = reducedMotion;
		this._now = now;
		this._raf = typeof raf === 'function' ? (cb) => raf(cb) : null;
		this._cancelRaf = typeof cancelRaf === 'function' ? (id) => cancelRaf(id) : () => {};
		this.mode = 'orbit'; // orbit | walk | returning
		this._home = null;
		this._content = null;
		this._pos = { x: 0, z: 0 };
		this._heading = 0;
		this._moved = false;
		this._input = { x: 0, z: 0, run: false };
		this._faceGoal = null;
		this._route = null;
		this._animWant = null;
		this._animCheck = 0;
		this._edgeGlow = 0;
		this._cam = { yaw: 0, pitch: CAM.pitch, dist: CAM.dist };
		this._look = new Vector3();
		this._orbit = null;
		this._return = null;
		this._visual = null;
		this._pump = 0;
		this._hook = (dt) => this.update(dt);
		this._hooked = null;
		this._pointers = new Map();
		this._pinch = 0;
		this._canvas = null;
		this._onPointerDown = (e) => this._pointerDown(e);
		this._onPointerMove = (e) => this._pointerMove(e);
		this._onPointerUp = (e) => this._pointerUp(e);
		this._onWheel = (e) => this._wheel(e);
	}

	/** True while the visitor drives the avatar and the follow camera. */
	get walking() {
		return this.mode === 'walk';
	}

	/** True while the walker owns the camera (walk mode, or easing back out of it). */
	get ownsCamera() {
		return this.mode !== 'orbit';
	}

	/** True while a walkTo() is under way. */
	get routing() {
		return Boolean(this._route);
	}

	/**
	 * Where props are laid out once the avatar has left its spot, for
	 * PropStage: home's metrics, and the orbit camera while the follow camera
	 * is elsewhere. Null while the avatar still stands where it started.
	 */
	layout() {
		if (!this._home || !this._moved) return null;
		const h = this._home;
		return {
			avatar: { floor: h.floor, height: h.height, radius: h.radius, cx: h.x, cz: h.z },
			camera: this.mode !== 'orbit' && this._orbit ? this._orbit.pos : null,
		};
	}

	/** Diagnostics for an embed or a test: where the avatar is and what the stage holds. */
	state() {
		const h = this._home;
		if (!h) return { mode: this.mode, ready: false };
		const world = this._world();
		return {
			mode: this.mode,
			ready: true,
			height: h.height,
			position: { x: this._pos.x, z: this._pos.z },
			home: { x: h.x, z: h.z },
			offset_m: { x: this._toM(this._pos.x - h.x), z: this._toM(this._pos.z - h.z) },
			heading: this._heading,
			radius: world.radius,
			stageRadius: world.stageR,
			cameraYaw: this._cam.yaw,
			obstacles: world.boxes.map((b) => ({ id: b.id, title: b.title, minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ })),
			routing: this.routing,
			animation: this._anim.current?.() || null,
		};
	}

	/** Take the avatar: walk mode with the follow camera. Resolves false before the avatar has loaded. */
	enter() {
		if (this.mode === 'walk') return true;
		if (!this._claim()) return false;
		const v = this._getViewer();
		const cam = v.activeCamera;
		const controls = v.controls;
		if (this.mode === 'orbit') {
			this._orbit = { pos: cam.position.clone(), target: controls.target.clone(), enabled: controls.enabled };
			this._look.copy(controls.target);
		}
		this._return = null;
		controls.enabled = false;
		const h = this._home.height;
		// Start the follow camera from the side the orbit camera was looking
		// from, so entering is a short glide, not a cut.
		this._cam.yaw = Math.atan2(cam.position.x - this._pos.x, cam.position.z - this._pos.z);
		this._cam.pitch = CAM.pitch;
		this._cam.dist = CAM.dist * h;
		this.mode = 'walk';
		this._bindPointer(v.renderer?.domElement || null);
		this._ensureVisual(v);
		this._startPump();
		this._emit('agent:walk-mode', { active: true });
		return true;
	}

	/** Hand the camera back: ease to the orbit view it had, then refit the scene. */
	exit() {
		if (this.mode !== 'walk') return;
		this._input = { x: 0, z: 0, run: false };
		this._unbindPointer();
		const v = this._getViewer();
		const cam = v?.activeCamera;
		if (!cam || !this._orbit) {
			this.mode = 'orbit';
			this._emit('agent:walk-mode', { active: false });
			return;
		}
		this.mode = 'returning';
		this._return = { t0: this._now(), fromPos: cam.position.clone(), fromTarget: this._look.clone() };
		this._emit('agent:walk-mode', { active: false });
		this._startPump();
	}

	/**
	 * Movement input, relative to the follow camera: x is right (+) and left
	 * (-), z is towards the camera (+) and away from it (-), each in [-1, 1].
	 * Ignored outside walk mode. Any input takes over from a walkTo().
	 */
	setInput(x = 0, z = 0, { run = false } = {}) {
		let ix = Number(x) || 0;
		let iz = Number(z) || 0;
		const len = Math.hypot(ix, iz);
		if (len > 1) {
			ix /= len;
			iz /= len;
		}
		this._input = { x: ix, z: iz, run: Boolean(run) };
		if (len > 0.05 && this.mode === 'walk') this._startPump();
	}

	/** Turn and tilt the follow camera by radians (walk mode). */
	look(dYaw = 0, dPitch = 0) {
		this._cam.yaw += dYaw;
		this._cam.pitch = Math.min(CAM.maxPitch, Math.max(CAM.minPitch, this._cam.pitch + dPitch));
	}

	/**
	 * Walk to a prop (by id) or back to where the avatar started ('start'),
	 * around whatever is in the way, then turn to face it.
	 *
	 * @param {string} target  a prop id, or 'start'
	 * @returns {Promise<WalkResult>}
	 */
	async walkTo(target) {
		if (!this._claim()) return { status: 'not_found', reason: 'not_ready' };
		const world = this._world();
		const fps = this._props.footprints();
		let goal;
		let face = null;
		let label;
		if (target === 'start') {
			const home = { x: this._home.x, z: this._home.z };
			const blocked = world.boxes.some((b) => resolvePosition(home, { boxes: [b], radius: world.radius }).hit);
			goal = { point: home, tolerance: blocked ? world.radius * 4 : 0 };
			label = 'start';
		} else {
			const fp = fps.find((f) => f.id === target);
			if (!fp) return { status: 'not_found' };
			// Something resting on another prop: walk up to what holds it.
			let base = fp;
			for (let i = 0; i < 12 && base.onTopOf; i++) base = fps.find((f) => f.id === base.onTopOf) || { ...base, onTopOf: null };
			goal = { box: base, standoff: WALK_DEFAULTS.standoff * this._home.height };
			face = boxCentre(fp);
			label = fp.title;
		}
		const path = planPath(this._pos, goal, world);
		if (!path) return { status: 'no_path' };
		this._finishRoute({ status: 'cancelled', reason: 'replaced' });
		return new Promise((resolve) => {
			this._route = { path, i: 0, face, label, resolve, t0: this._now(), travelled: 0, best: Infinity, still: 0, facing: 0 };
			this._emit('agent:walk', { status: 'walking', target: label });
			this._startPump();
		});
	}

	/** Stop a walkTo() where the avatar stands. True when one was running. */
	stop() {
		if (!this._route) return false;
		this._finishRoute({ status: 'cancelled', reason: 'stopped' });
		return true;
	}

	/**
	 * One frame. Runs from the viewer's per-frame hooks (after the mixer, before
	 * the render); tests call it directly.
	 */
	update(rawDt) {
		const v = this._getViewer();
		if (!v?.content) return;
		if (this._home && v.content !== this._content) return void this._reset();
		if (!this._home) return;
		// Up to a quarter second per frame, so a device that draws few frames
		// (software GL, an old phone) still walks at full speed; collision runs
		// in small substeps either way.
		const dt = Math.min(Math.max(Number(rawDt) || 0, 0), 0.25);
		const world = this._world();
		const h = this._home.height;

		// Where to go this frame: the visitor's input, or the route.
		let mx = 0;
		let mz = 0;
		let speed = 0;
		const input = this.mode === 'walk' ? this._input : null;
		if (input && Math.hypot(input.x, input.z) > 0.05) {
			if (this._route) this._finishRoute({ status: 'cancelled', reason: 'took_over' });
			const yaw = this._cam.yaw;
			// Forward is from the camera towards the avatar; right is screen right.
			const fx = -Math.sin(yaw);
			const fz = -Math.cos(yaw);
			const rx = Math.cos(yaw);
			const rz = -Math.sin(yaw);
			mx = rx * input.x + fx * -input.z;
			mz = rz * input.x + fz * -input.z;
			const mag = Math.min(1, Math.hypot(input.x, input.z));
			speed = mag * (input.run ? WALK_DEFAULTS.runSpeed : WALK_DEFAULTS.speed) * h;
		} else if (this._route) {
			const r = this._route;
			// Pass every waypoint already reached in this same frame, so the walk
			// never drops to idle for a frame at a corner.
			let wp = r.path[r.i];
			while (wp && Math.hypot(wp.x - this._pos.x, wp.z - this._pos.z) <= ARRIVE * h) {
				r.i++;
				r.best = Infinity;
				r.still = 0;
				wp = r.path[r.i];
			}
			if (wp) {
				const dx = wp.x - this._pos.x;
				const dz = wp.z - this._pos.z;
				const d = Math.hypot(dx, dz);
				mx = dx;
				mz = dz;
				speed = Math.min(WALK_DEFAULTS.speed * h, d / Math.max(dt, 1e-3));
				if (d < r.best - 0.01 * h) {
					r.best = d;
					r.still = 0;
				} else {
					r.still += dt;
				}
			}
		}

		const len = Math.hypot(mx, mz);
		const moving = len > 1e-6 && speed > 0 && dt > 0;
		if (moving) {
			const total = speed * dt;
			const steps = Math.max(1, Math.ceil(total / (world.radius * 0.5)));
			let p = this._pos;
			for (let s = 0; s < steps; s++) {
				const next = resolvePosition({ x: p.x + (mx / len) * (total / steps), z: p.z + (mz / len) * (total / steps) }, world);
				if (next.edge) this._edgeGlow = 1;
				p = next;
			}
			if (this._route) this._route.travelled += Math.hypot(p.x - this._pos.x, p.z - this._pos.z);
			this._pos = { x: p.x, z: p.z };
			this._moved = true;
			this._faceGoal = Math.atan2(mx, mz);
			this._turnTowards(this._faceGoal, dt);
		} else {
			// Finish the turn a short tap started.
			if (this._faceGoal != null && !this._route) {
				this._turnTowards(this._faceGoal, dt);
				if (Math.abs(angleDelta(this._heading, this._faceGoal)) < 1e-3) this._faceGoal = null;
			}
			// A prop that appeared where the avatar stands nudges it aside.
			const out = resolvePosition(this._pos, world);
			const off = Math.hypot(out.x - this._pos.x, out.z - this._pos.z);
			if (off > 1e-4 * h) {
				const k = 1 - Math.exp(-PUSH_RATE * dt);
				this._pos = { x: this._pos.x + (out.x - this._pos.x) * k, z: this._pos.z + (out.z - this._pos.z) * k };
				this._moved = true;
			}
		}

		if (this._route) this._advanceRoute(dt);
		this._animate(moving, input?.run && Math.hypot(input.x, input.z) > 0.05);
		this._apply();
		this._updateCamera(v, dt);
		this._updateVisual(v, world, dt);
		v.invalidate?.();
	}

	/** Drop the hook, the visuals and any route. */
	dispose() {
		this._finishRoute({ status: 'cancelled', reason: 'gone' });
		this._unbindPointer();
		this._stopPump();
		this._unhook();
		this._removeVisual();
		this._home = null;
		this._content = null;
		this.mode = 'orbit';
	}

	// ── internals ─────────────────────────────────────────────────────────

	// Record home and hook into the frame loop. False before the avatar loads.
	_claim() {
		const v = this._getViewer();
		const content = v?.content;
		if (!content || !v.scene) return false;
		if (this._home && content === this._content) return true;
		if (this._home) this._reset();
		content.updateMatrixWorld(true);
		const box = new Box3().setFromObject(content);
		if (box.isEmpty()) return false;
		const size = box.getSize(new Vector3());
		const centre = box.getCenter(new Vector3());
		const height = Math.max(size.y, 0.2);
		const facing = estimateFacingYaw(content, height) ?? 0;
		this._content = content;
		this._home = {
			x: centre.x,
			z: centre.z,
			floor: box.min.y,
			height,
			radius: Math.hypot(size.x, size.z) / 2,
			facing,
			baseRot: content.rotation.y,
			// The body's centre relative to the model root, so turning spins the
			// body on the spot whatever the root's own origin is.
			pivot: { x: centre.x - content.position.x, z: centre.z - content.position.z },
		};
		this._pos = { x: centre.x, z: centre.z };
		this._heading = facing;
		this._faceGoal = null;
		this._moved = false;
		this._hookInto(v);
		return true;
	}

	_reset() {
		this._finishRoute({ status: 'cancelled', reason: 'gone' });
		this._unbindPointer();
		this._removeVisual();
		this._unhook();
		this._home = null;
		this._content = null;
		if (this.mode !== 'orbit') {
			this.mode = 'orbit';
			this._emit('agent:walk-mode', { active: false });
		}
	}

	_world() {
		const h = this._home.height;
		const floor = this._home.floor;
		const all = this._props.footprints().filter((f) => !f.onTopOf);
		// A rug or a mat is walked over, not around.
		const boxes = all.filter((f) => f.top - floor >= WALK_DEFAULTS.flat * h);
		const home = { x: this._home.x, z: this._home.z };
		const stageR = stageRadius(home, all, { min: WALK_DEFAULTS.minStage * h, margin: WALK_DEFAULTS.stageMargin * h, max: WALK_DEFAULTS.maxStage * h });
		return { boxes, radius: WALK_DEFAULTS.radius * h, home, stageR, cell: WALK_DEFAULTS.cell * h };
	}

	_toM(units) {
		return Math.round(((units * PERSON_M) / this._home.height) * 100) / 100;
	}

	_turnTowards(yaw, dt) {
		const k = this._reduced() ? 1 : 1 - Math.exp(-TURN_RATE * dt);
		this._heading += angleDelta(this._heading, yaw) * k;
	}

	_advanceRoute(dt) {
		const r = this._route;
		if (this._now() - r.t0 > ROUTE_MAX_S * 1000) return void this._finishRoute({ status: 'blocked' });
		if (r.still > STUCK_S) return void this._finishRoute({ status: 'blocked' });
		if (r.i < r.path.length) return;
		// There: turn to face what it walked up to, then report.
		if (r.face) {
			const want = yawTo(this._pos, r.face);
			r.facing += dt;
			this._faceGoal = want;
			this._turnTowards(want, dt);
			if (Math.abs(angleDelta(this._heading, want)) > 0.06 && r.facing < FACE_S) return;
		}
		this._finishRoute({ status: 'arrived' });
	}

	_finishRoute(result) {
		const r = this._route;
		if (!r) return;
		this._route = null;
		const out = { ...result };
		if (result.status === 'arrived' || result.status === 'blocked' || result.reason === 'took_over' || result.reason === 'stopped') {
			out.distance_m = this._home ? this._toM(r.travelled) : 0;
			out.ms = Math.round(this._now() - r.t0);
		}
		this._emit('agent:walk', { status: out.status, reason: out.reason || null, target: r.label });
		r.resolve(out);
	}

	_animate(moving, running) {
		const a = this._anim;
		const now = this._now();
		if (moving) {
			const run = running ? a.run?.() || null : null;
			const want = run || a.walk();
			// Re-assert now and then: a gesture started mid-walk must not slide.
			if (want !== this._animWant || (now - this._animCheck > 600 && a.current() !== want)) {
				this._animWant = want;
				this._animCheck = now;
				a.play(want, 0.22);
			}
		} else if (this._animWant && this._animWant !== 'idle') {
			this._animWant = 'idle';
			const cur = a.current();
			const walkish = cur === a.walk() || (a.run && cur === a.run());
			if (walkish || cur == null) a.play(a.idle(), 0.3);
		}
	}

	_apply() {
		const c = this._content;
		const h = this._home;
		const turn = this._heading - h.facing;
		c.rotation.y = h.baseRot + turn;
		// Rotating by `turn` about Y moves the body centre (pivot) with it.
		const px = h.pivot.x * Math.cos(turn) + h.pivot.z * Math.sin(turn);
		const pz = -h.pivot.x * Math.sin(turn) + h.pivot.z * Math.cos(turn);
		c.position.x = this._pos.x - px;
		c.position.z = this._pos.z - pz;
	}

	_updateCamera(v, dt) {
		const cam = v.activeCamera;
		const controls = v.controls;
		if (!cam || !controls || this.mode === 'orbit') return;
		const h = this._home.height;
		if (this.mode === 'returning') {
			const r = this._return;
			const t = this._reduced() ? 1 : Math.min(1, (this._now() - r.t0) / RETURN_MS);
			const k = 1 - Math.pow(1 - t, 3);
			cam.position.lerpVectors(r.fromPos, this._orbit.pos, k);
			this._look.lerpVectors(r.fromTarget, this._orbit.target, k);
			controls.target.copy(this._look);
			cam.lookAt(this._look);
			if (t >= 1) {
				controls.enabled = this._orbit.enabled;
				controls.update?.();
				this.mode = 'orbit';
				this._return = null;
				this._orbit = null;
				this._props.reframe?.();
			}
			return;
		}
		const look = new Vector3(this._pos.x, this._home.floor + CAM.lookY * h, this._pos.z);
		const { yaw, pitch, dist } = this._cam;
		const goal = new Vector3(
			look.x + Math.sin(yaw) * Math.cos(pitch) * dist,
			look.y + Math.sin(pitch) * dist,
			look.z + Math.cos(yaw) * Math.cos(pitch) * dist,
		);
		const snap = this._reduced();
		cam.position.lerp(goal, snap ? 1 : 1 - Math.exp(-7 * dt));
		this._look.lerp(look, snap ? 1 : 1 - Math.exp(-12 * dt));
		controls.target.copy(this._look);
		cam.lookAt(this._look);
		cam.updateMatrixWorld?.();
	}

	// The walkable stage: a faint disc with an edge ring, shown in walk mode,
	// glowing for a moment when the avatar walks into the edge.
	_ensureVisual(v) {
		if (this._visual) {
			if (this._visual.group.parent !== v.scene) v.scene.add(this._visual.group);
			return;
		}
		const mat = (opacity) => new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false });
		const disc = new Mesh(new CircleGeometry(1, 72), mat(0));
		const ring = new Mesh(new RingGeometry(0.986, 1, 120), mat(0));
		for (const m of [disc, ring]) {
			m.rotation.x = -Math.PI / 2;
			m.renderOrder = 1;
			m.raycast = () => {};
		}
		const group = new Group();
		group.name = 'agent-3d:walk-stage';
		group.add(disc, ring);
		v.scene.add(group);
		this._visual = { group, disc, ring, shown: 0 };
	}

	_updateVisual(v, world, dt) {
		const vis = this._visual;
		if (!vis) return;
		const want = this.mode === 'walk' ? 1 : 0;
		vis.shown += (want - vis.shown) * (1 - Math.exp(-STAGE_FADE * dt));
		if (this._reduced()) vis.shown = want;
		this._edgeGlow = Math.max(0, this._edgeGlow - dt * 1.8);
		const h = this._home.height;
		vis.group.position.set(world.home.x, this._home.floor + 0.002 * h, world.home.z);
		vis.group.scale.setScalar(world.stageR);
		vis.disc.material.opacity = 0.06 * vis.shown;
		vis.ring.material.opacity = (0.32 + 0.5 * this._edgeGlow) * vis.shown;
		vis.group.visible = vis.shown > 0.01;
		if (!want && vis.shown < 0.01 && this.mode === 'orbit') this._removeVisual();
	}

	_removeVisual() {
		const vis = this._visual;
		if (!vis) return;
		vis.group.parent?.remove(vis.group);
		for (const m of [vis.disc, vis.ring]) {
			m.geometry.dispose();
			m.material.dispose();
		}
		this._visual = null;
	}

	_hookInto(v) {
		if (this._hooked === v) return;
		this._unhook();
		if (!v._afterAnimateHooks) v._afterAnimateHooks = [];
		v._afterAnimateHooks.push(this._hook);
		this._hooked = v;
	}

	_unhook() {
		const hooks = this._hooked?._afterAnimateHooks;
		if (hooks) {
			const i = hooks.indexOf(this._hook);
			if (i >= 0) hooks.splice(i, 1);
		}
		this._hooked = null;
	}

	// The viewer renders on demand and stops drawing when nothing animates (a
	// still idle under reduced motion). While the walker has work, ask for a
	// frame every display frame so the hook keeps running.
	_startPump() {
		if (this._pump || !this._raf) return;
		const tick = () => {
			this._pump = 0;
			if (!this._busy()) return;
			this._getViewer()?.invalidate?.();
			this._pump = this._raf(tick);
		};
		this._pump = this._raf(tick);
	}

	_stopPump() {
		if (this._pump) this._cancelRaf(this._pump);
		this._pump = 0;
	}

	_busy() {
		return Boolean(this._home) && (this.mode !== 'orbit' || Boolean(this._route) || (this._visual && this._visual.shown > 0.01));
	}

	// ── look around (walk mode) ───────────────────────────────────────────

	_bindPointer(canvas) {
		if (!canvas || this._canvas === canvas) return;
		this._unbindPointer();
		this._canvas = canvas;
		canvas.addEventListener('pointerdown', this._onPointerDown);
		canvas.addEventListener('pointermove', this._onPointerMove);
		canvas.addEventListener('pointerup', this._onPointerUp);
		canvas.addEventListener('pointercancel', this._onPointerUp);
		canvas.addEventListener('wheel', this._onWheel, { passive: false });
		this._touchAction = canvas.style.touchAction;
		canvas.style.touchAction = 'none';
	}

	_unbindPointer() {
		const c = this._canvas;
		if (!c) return;
		c.removeEventListener('pointerdown', this._onPointerDown);
		c.removeEventListener('pointermove', this._onPointerMove);
		c.removeEventListener('pointerup', this._onPointerUp);
		c.removeEventListener('pointercancel', this._onPointerUp);
		c.removeEventListener('wheel', this._onWheel);
		c.style.touchAction = this._touchAction || '';
		this._canvas = null;
		this._pointers.clear();
	}

	_pointerDown(e) {
		if (this.mode !== 'walk') return;
		this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		this._canvas?.setPointerCapture?.(e.pointerId);
		if (this._pointers.size === 2) this._pinch = this._spread();
	}

	_pointerMove(e) {
		const p = this._pointers.get(e.pointerId);
		if (!p || this.mode !== 'walk') return;
		const dx = e.clientX - p.x;
		const dy = e.clientY - p.y;
		p.x = e.clientX;
		p.y = e.clientY;
		if (this._pointers.size >= 2) {
			const s = this._spread();
			if (this._pinch > 0 && s > 0) this._zoom(this._pinch / s);
			this._pinch = s;
			return;
		}
		this.look(-dx * LOOK_YAW_PER_PX, dy * LOOK_PITCH_PER_PX);
		this._startPump();
	}

	_pointerUp(e) {
		this._pointers.delete(e.pointerId);
		if (this._pointers.size < 2) this._pinch = 0;
	}

	_wheel(e) {
		if (this.mode !== 'walk') return;
		e.preventDefault();
		this._zoom(Math.exp(Math.max(-200, Math.min(200, e.deltaY)) * 0.0015));
	}

	_spread() {
		const [a, b] = [...this._pointers.values()];
		return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
	}

	_zoom(factor) {
		if (!this._home) return;
		const h = this._home.height;
		this._cam.dist = Math.min(CAM.maxDist * h, Math.max(CAM.minDist * h, this._cam.dist * factor));
		this._startPump();
	}
}
