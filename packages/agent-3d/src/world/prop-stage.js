// Props around an avatar: extra GLB models placed in the same three.js scene
// as the <agent-3d> body, sized against it, sat on its floor and laid out on
// arcs beside and in front of it. Backs <agent-3d>.addProp() and friends
// (src/element.js) and the voice world builder (/voice/grok/world).
//
// Layout. Every prop takes a slot: a spot on the floor named after where it
// sits relative to the avatar (left, right, front_left, ...). Slots come in
// rings; when a named slot is taken the prop goes to the same direction one
// ring further out. A prop can also sit on top of another prop, centred on
// its top face. Positions are in units of the avatar's height, and every
// position is pushed out until the prop's footprint clears the avatar's and
// stays well short of the camera.
//
// Size. Catalog models are authored in metres, so a prop keeps its real size
// relative to a 1.75 m person when that size is plausible. A model with no
// trustworthy scale (generated models come out unit-sized) is scaled to a
// size class instead: small, medium or large.
//
// Lifecycle. A prop is added to the scene only once its GLB has fully loaded
// and its shaders have compiled, then scales in over about 300 ms. Removing it
// disposes its geometries, materials and textures.
//
// Framing. After every change the camera eases back along its view ray just
// far enough to keep the avatar and every prop in view, and returns to where
// it was when the last prop goes. It never moves in past that distance.

import { Box3, Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MANAGER, disposeContent, getDecoders, traverseMaterials } from '../viewer/internal.js';

export const MAX_PROPS = 12;
export const PROP_SLOTS = Object.freeze(['right', 'left', 'front_right', 'front_left', 'behind_right', 'behind_left', 'front', 'behind']);
export const PROP_SIZES = Object.freeze(['small', 'medium', 'large']);

// Slot directions on the floor plane, as [x, z] in avatar heights for ring 0.
// +Z faces the camera (src/viewer.js frames the avatar from +Z).
const SLOT_XZ = {
	right: [0.62, 0.1],
	left: [-0.62, 0.1],
	front_right: [0.46, 0.5],
	front_left: [-0.46, 0.5],
	behind_right: [0.5, -0.5],
	behind_left: [-0.5, -0.5],
	front: [0, 0.62],
	behind: [0, -0.62],
};
const RING_STEP = 0.55; // each further ring is this many avatar heights further out
const PERSON_M = 1.75;
const SIZE_CLASS = { small: 0.22, medium: 0.5, large: 0.95 }; // largest dimension, in avatar heights
const MAX_DIM = 1.3; // no prop taller or wider than 1.3 avatars
const MIN_DIM = 0.06;
const ON_TOP_FILL = 0.8; // a prop on another covers at most this share of its top
const SCALE_IN_MS = 300;
const CAMERA_CLEARANCE = 0.35; // keep this many avatar heights between a prop and the camera
const FOOT_GAP = 0.04; // floor gap between neighbouring footprints, in avatar heights
const FRAME_MARGIN = 0.88; // keep the scene inside this share of the view
const FRAME_MS = 600;

/** Thrown for an unusable call; `code` is stable for callers and tests. */
export class PropError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/**
 * @typedef {object} PropRecord
 * @property {string} id
 * @property {string} title
 * @property {string} url
 * @property {string|null} slot       floor slot, or null when on top of another prop
 * @property {number} ring
 * @property {string|null} onTopOf    id of the prop it sits on
 * @property {string|null} license
 * @property {string|null} source
 * @property {object} meta
 */

export class PropStage {
	/**
	 * @param {object} o
	 * @param {() => object|null} o.getViewer    the live src/viewer.js Viewer (null while loading)
	 * @param {(url: string, signal?: AbortSignal) => Promise<{ scene: object }>} o.loadGltf
	 * @param {(object: object) => void} o.dispose     frees GPU resources of a removed prop
	 * @param {(type: string, detail: object) => void} [o.emit]
	 * @param {(point: Vector3) => void} [o.glance]    turn the avatar's gaze to a point for a moment
	 * @param {number} [o.maxProps]
	 * @param {(cb: Function) => number} [o.raf]
	 * @param {() => number} [o.now]
	 * @param {() => ({ avatar?: object, camera?: {x:number,y:number,z:number} }|null)} [o.getLayout]
	 *   once the avatar has walked away from where it stood (src/world/stage-walker.js),
	 *   where it stood and where the orbit camera was: props keep being laid out
	 *   around that spot, so a slot means the same place wherever the avatar is
	 * @param {() => boolean} [o.canFrame]  false while something else drives the camera
	 */
	constructor({ getViewer, loadGltf, dispose, emit = () => {}, glance = () => {}, maxProps = MAX_PROPS, raf = globalThis.requestAnimationFrame, now = () => performance.now(), getLayout = () => null, canFrame = () => true }) {
		this._getLayout = getLayout;
		this._canFrame = canFrame;
		this._getViewer = getViewer;
		this._load = loadGltf;
		this._dispose = dispose;
		this._emit = emit;
		this._glance = glance;
		this.maxProps = maxProps;
		// Called unbound: window.requestAnimationFrame throws "Illegal
		// invocation" when it is called as a method of anything but the window.
		this._raf = typeof raf === 'function' ? (cb) => raf(cb) : null;
		this._now = now;
		this._props = new Map(); // id -> { record, root, inner, size }
		this._seq = 0;
		this._loading = 0;
		this._group = null;
	}

	/** Every placed prop, oldest first. */
	list() {
		return [...this._props.values()].map(({ record }) => ({ ...record, meta: { ...record.meta } }));
	}

	get size() {
		return this._props.size;
	}

	/**
	 * Every prop's footprint on the floor, as an axis-aligned box in world
	 * units at its final size (props are never rotated): { id, title, onTopOf,
	 * minX, maxX, minZ, maxZ, floor, top }. What the walker walks around.
	 */
	footprints() {
		return [...this._props.values()].map((e) => {
			const hx = (e.native.x * e.scale) / 2;
			const hz = (e.native.z * e.scale) / 2;
			const p = e.root.position;
			return { id: e.record.id, title: e.record.title, onTopOf: e.record.onTopOf, minX: p.x - hx, maxX: p.x + hx, minZ: p.z - hz, maxZ: p.z + hz, floor: p.y, top: p.y + e.native.y * e.scale };
		});
	}

	/** Ease the camera to fit the avatar and every prop again (after the walker hands the camera back). */
	reframe() {
		this._frame();
	}

	/** The prop whose id is `id`, or the newest whose title contains `name` (case-insensitive). */
	find({ id, name } = {}) {
		if (id && this._props.has(String(id))) return this._props.get(String(id)).record;
		const q = String(name || id || '').trim().toLowerCase();
		if (!q) return null;
		const all = [...this._props.values()].reverse();
		return (all.find(({ record }) => record.title.toLowerCase() === q) || all.find(({ record }) => record.title.toLowerCase().includes(q)))?.record || null;
	}

	/**
	 * Load a GLB and place it. Resolves the new PropRecord once it is in the
	 * scene; rejects with PropError (codes: limit, not_ready, load_failed,
	 * bad_target, empty_model).
	 */
	async add(url, { title = 'Prop', slot = null, onTopOf = null, size = null, license = null, source = null, meta = {}, signal } = {}) {
		if (this._props.size + this._loading >= this.maxProps) {
			throw new PropError('limit', `The scene already holds ${this.maxProps} props, the most it can. Remove one first.`);
		}
		const viewer = this._viewer();
		const href = String(url || '');
		if (!/^https:\/\//i.test(href) && !/^(blob:|\/)/.test(href)) throw new PropError('bad_url', 'A prop needs an https link to a GLB model.');
		this._loading++;
		let gltf;
		try {
			gltf = await this._load(href, signal);
		} catch (err) {
			if (err?.name === 'AbortError') throw err;
			throw new PropError('load_failed', describeLoadFailure(href, err));
		} finally {
			this._loading--;
		}
		const model = gltf?.scene || gltf?.scenes?.[0];
		if (!model) throw new PropError('empty_model', 'That model has no scene to show.');
		if (this._viewer() !== viewer) throw new PropError('not_ready', 'The avatar changed while the prop was loading.');

		const id = `p${++this._seq}`;
		const inner = new Group();
		inner.add(model);
		// Recentre so the model's bottom centre is the wrapper's origin.
		model.updateMatrixWorld(true);
		const box = new Box3().setFromObject(model);
		if (box.isEmpty()) throw new PropError('empty_model', 'That model has no visible geometry.');
		const native = box.getSize(new Vector3());
		const centre = box.getCenter(new Vector3());
		model.position.sub(new Vector3(centre.x, box.min.y, centre.z));
		model.traverse((n) => {
			if (n.isMesh) {
				n.castShadow = true;
				n.receiveShadow = true;
			}
		});
		const root = new Group();
		root.name = `prop:${id}`;
		root.userData.propId = id;
		root.add(inner);

		const record = { id, title: String(title).slice(0, 120), url: href, slot: null, ring: 0, onTopOf: null, license, source, meta: { ...meta } };
		const entry = { record, root, inner, native, scale: 1 };
		const target = onTopOf ? this._entryFor(onTopOf) : null;
		if (onTopOf && !target) throw new PropError('bad_target', `There is no prop "${onTopOf}" to put it on.`);

		entry.scale = this._fitScale(native, size, target);
		inner.scale.setScalar(entry.scale);
		this._props.set(id, entry);
		this._place(entry, { slot, onTopOf: target?.record.id || null });

		await this._compile(viewer, root);
		// Removed (or cleared) while its shaders compiled: remove() already freed
		// it, so it must not reach the scene as a model no call can reach.
		if (this._props.get(id) !== entry) throw new PropError('removed', 'That object was removed before it appeared.');
		this._group_(viewer).add(root);
		this._scaleIn(root);
		this._emit('agent:prop-added', { id, title: record.title, url: href, slot: record.slot, onTopOf: record.onTopOf });
		this._glance(this._centreOf(entry));
		this._frame();
		return { ...record, meta: { ...record.meta } };
	}

	/** Move a prop to a floor slot, or on top of another prop. Returns the updated record. */
	move(idOrName, { slot = null, onTopOf = null } = {}) {
		const entry = this._entryFor(idOrName);
		if (!entry) throw new PropError('not_found', `There is no prop "${idOrName}".`);
		let target = null;
		if (onTopOf) {
			target = this._entryFor(onTopOf);
			if (!target) throw new PropError('bad_target', `There is no prop "${onTopOf}" to put it on.`);
			if (target === entry || this._isAbove(target, entry)) throw new PropError('bad_target', 'A prop cannot sit on itself or on something resting on it.');
			// Shrink to fit the new support when it is too big for its top.
			entry.scale = this._fitScale(entry.native, entry.record.meta.size || null, target);
			entry.inner.scale.setScalar(entry.scale);
		}
		const lifted = this._dependants(entry);
		this._place(entry, { slot, onTopOf: target?.record.id || null });
		for (const dep of lifted) this._place(dep, { onTopOf: dep.record.onTopOf });
		this._getViewer()?.invalidate?.();
		this._glance(this._centreOf(entry));
		this._frame();
		return { ...entry.record, meta: { ...entry.record.meta } };
	}

	/** Remove one prop (and whatever rests on it). Returns the removed ids. */
	remove(idOrName) {
		const entry = this._entryFor(idOrName);
		if (!entry) return [];
		const removed = [];
		for (const dep of this._dependants(entry)) removed.push(...this.remove(dep.record.id));
		this._props.delete(entry.record.id);
		entry.root.parent?.remove(entry.root);
		this._dispose(entry.root);
		removed.push(entry.record.id);
		this._emit('agent:prop-removed', { id: entry.record.id, title: entry.record.title });
		this._getViewer()?.invalidate?.();
		this._frame();
		return removed;
	}

	/** Remove every prop. Returns how many were removed. */
	clear() {
		const ids = [...this._props.keys()];
		let n = 0;
		for (const id of ids) if (this._props.has(id)) n += this.remove(id).length;
		return n;
	}

	dispose() {
		this.clear();
		this._group?.parent?.remove(this._group);
		this._group = null;
	}

	// ── internals ─────────────────────────────────────────────────────────

	_viewer() {
		const v = this._getViewer();
		if (!v?.scene) throw new PropError('not_ready', 'The avatar is still loading. Try again in a moment.');
		return v;
	}

	_group_(viewer) {
		if (!this._group || this._group.parent !== viewer.scene) {
			this._group = this._group || new Group();
			this._group.name = 'agent-3d:props';
			viewer.scene.add(this._group);
		}
		return this._group;
	}

	_entryFor(idOrName) {
		if (!idOrName) return null;
		const rec = this.find({ id: idOrName, name: idOrName });
		return rec ? this._props.get(rec.id) : null;
	}

	/** Avatar metrics in world units: floor height, height, footprint radius. */
	_avatar() {
		const pinned = this._getLayout()?.avatar;
		if (pinned) return pinned;
		const v = this._getViewer();
		const box = v?.content ? new Box3().setFromObject(v.content) : null;
		if (!box || box.isEmpty()) return { floor: 0, height: PERSON_M, radius: 0.3, cx: 0, cz: 0 };
		const size = box.getSize(new Vector3());
		const centre = box.getCenter(new Vector3());
		const height = Math.max(size.y, 0.2);
		// Half the footprint's diagonal: a circle that holds the whole footprint.
		return { floor: box.min.y, height, radius: Math.hypot(size.x, size.z) / 2, cx: centre.x, cz: centre.z };
	}

	_fitScale(native, sizeClass, support) {
		const a = this._avatar();
		const largest = Math.max(native.x, native.y, native.z) || 1;
		let s;
		if (sizeClass && SIZE_CLASS[sizeClass]) {
			s = (SIZE_CLASS[sizeClass] * a.height) / largest;
		} else {
			// Authored in metres: keep the real size relative to the avatar when plausible.
			const real = (a.height / PERSON_M) * largest;
			s = real >= MIN_DIM * a.height && real <= MAX_DIM * a.height ? a.height / PERSON_M : (SIZE_CLASS.medium * a.height) / largest;
		}
		s = Math.min(s, (MAX_DIM * a.height) / largest);
		if (support) {
			const top = support.native.clone().multiplyScalar(support.scale);
			const maxFoot = Math.min(top.x, top.z) * ON_TOP_FILL;
			const foot = Math.max(native.x, native.z) * s;
			if (foot > maxFoot && maxFoot > 0) s *= maxFoot / foot;
		}
		return s;
	}

	_place(entry, { slot = null, onTopOf = null }) {
		const a = this._avatar();
		const rec = entry.record;
		if (onTopOf) {
			const support = this._props.get(onTopOf);
			const top = support.root.position.y + support.native.y * support.scale;
			entry.root.position.set(support.root.position.x, top, support.root.position.z);
			rec.slot = null;
			rec.ring = 0;
			rec.onTopOf = onTopOf;
			return;
		}
		const wanted = slot && SLOT_XZ[slot] ? slot : null;
		const { slot: s, ring } = this._freeSlot(wanted, entry);
		const [ux, uz] = SLOT_XZ[s];
		const dir = new Vector3(ux, 0, uz);
		const base = dir.length();
		dir.normalize();
		const footprint = this._footRadius(entry);
		const gap = FOOT_GAP * a.height;
		let dist = (base + ring * RING_STEP) * a.height;
		dist = Math.max(dist, a.radius + footprint + gap);
		// Walk outwards along the slot's direction until the prop clears every
		// other prop on the floor (footprints as circles that hold them whole).
		const others = [...this._props.values()].filter((e) => e !== entry && !e.record.onTopOf);
		const clear = (d) =>
			others.every((o) => Math.hypot(a.cx + dir.x * d - o.root.position.x, a.cz + dir.z * d - o.root.position.z) >= footprint + this._footRadius(o) + gap);
		for (let i = 0; i < 200 && !clear(dist); i++) dist += 0.05 * a.height;
		let x = a.cx + dir.x * dist;
		let z = a.cz + dir.z * dist;
		const cam = this._getLayout()?.camera || this._getViewer()?.activeCamera?.position;
		if (cam) {
			const maxZ = cam.z - footprint - CAMERA_CLEARANCE * a.height;
			if (z > maxZ) z = maxZ;
		}
		entry.root.position.set(x, a.floor, z);
		rec.slot = s;
		rec.ring = ring;
		rec.onTopOf = null;
	}

	_freeSlot(wanted, self) {
		const taken = new Set();
		for (const e of this._props.values()) if (e !== self && e.record.slot && !e.record.onTopOf) taken.add(`${e.record.slot}:${e.record.ring}`);
		const order = wanted ? [wanted] : PROP_SLOTS;
		for (let ring = 0; ring < 4; ring++) {
			for (const s of order) if (!taken.has(`${s}:${ring}`)) return { slot: s, ring };
		}
		return { slot: order[0], ring: 4 };
	}

	_footRadius(entry) {
		return (Math.hypot(entry.native.x, entry.native.z) * entry.scale) / 2;
	}

	_dependants(entry) {
		return [...this._props.values()].filter((e) => e.record.onTopOf === entry.record.id);
	}

	_isAbove(candidate, base) {
		let cur = candidate;
		const seen = new Set();
		while (cur?.record.onTopOf && !seen.has(cur)) {
			seen.add(cur);
			if (cur.record.onTopOf === base.record.id) return true;
			cur = this._props.get(cur.record.onTopOf);
		}
		return false;
	}

	_centreOf(entry) {
		const h = entry.native.y * entry.scale;
		return new Vector3(entry.root.position.x, entry.root.position.y + h * 0.5, entry.root.position.z);
	}

	async _compile(viewer, root) {
		const r = viewer.renderer;
		if (typeof r?.compileAsync !== 'function' || !viewer.activeCamera) return;
		try {
			await r.compileAsync(root, viewer.activeCamera, viewer.scene);
		} catch {
			// Compiling early only avoids a first-frame hitch; the render compiles anyway.
		}
	}

	// Ease the camera out until the avatar and every prop fit, or back to the
	// distance it had before the first prop when there are none left.
	_frame() {
		if (!this._canFrame()) return;
		const v = this._getViewer();
		const cam = v?.activeCamera;
		const target = v?.controls?.target;
		if (!cam?.isPerspectiveCamera || !target || typeof v.dollyBy !== 'function') return;
		const radius = cam.position.distanceTo(target);
		if (!this._props.size) {
			if (this._baseRadius && radius > this._baseRadius * 1.001) this._dolly(v, this._baseRadius / radius);
			this._baseRadius = null;
			return;
		}
		if (!this._baseRadius) this._baseRadius = radius;
		const box = new Box3();
		if (v.content) box.expandByObject(v.content);
		for (const e of this._props.values()) {
			const h = e.native.y * e.scale;
			const half = (Math.max(e.native.x, e.native.z) * e.scale) / 2;
			const p = e.root.position;
			box.expandByPoint(new Vector3(p.x - half, p.y, p.z - half));
			box.expandByPoint(new Vector3(p.x + half, p.y + h, p.z + half));
		}
		if (box.isEmpty()) return;
		const probe = cam.clone();
		const dir = probe.position.clone().sub(target);
		const fits = (r) => {
			probe.position.copy(target).add(dir.clone().setLength(r));
			probe.lookAt(target);
			probe.updateMatrixWorld(true);
			for (let i = 0; i < 8; i++) {
				const c = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(probe);
				if (Math.abs(c.x) > FRAME_MARGIN || Math.abs(c.y) > FRAME_MARGIN || c.z > 1) return false;
			}
			return true;
		};
		let want = Math.max(this._baseRadius, radius);
		if (!fits(want)) {
			for (let i = 0; i < 24 && !fits(want); i++) want *= 1.08;
		} else if (radius > this._baseRadius) {
			// Props went away: come back in as far as the scene allows.
			while (want / 1.05 >= this._baseRadius && fits(want / 1.05)) want /= 1.05;
		}
		if (Math.abs(want - radius) / radius > 0.01) this._dolly(v, want / radius);
	}

	// Ease the camera's distance by `factor` over FRAME_MS of wall time, so a
	// device that draws few frames (software GL, an old phone) still finishes
	// in the same time instead of crawling one step per frame.
	_dolly(v, factor) {
		if (typeof this._raf !== 'function') return void v.dollyBy(factor);
		const token = (this._dollyToken = (this._dollyToken || 0) + 1);
		const start = this._now();
		let applied = 1;
		const step = () => {
			if (token !== this._dollyToken || !v.activeCamera) return;
			const t = Math.min(1, (this._now() - start) / FRAME_MS);
			const eased = t * t * (3 - 2 * t);
			const target = Math.pow(factor, eased);
			v.dollyBy(target / applied);
			applied = target;
			if (t < 1) this._raf(step);
		};
		this._raf(step);
	}

	_scaleIn(root) {
		const v = this._getViewer();
		if (typeof this._raf !== 'function') return;
		const start = this._now();
		root.scale.setScalar(0.001);
		const step = () => {
			if (!root.parent) return;
			const t = Math.min(1, (this._now() - start) / SCALE_IN_MS);
			// Ease out with a slight overshoot so the prop settles into place.
			const c = 1.4;
			const e = 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
			root.scale.setScalar(Math.max(0.001, e));
			v?.invalidate?.();
			if (t < 1) this._raf(step);
			else root.scale.setScalar(1);
		};
		this._raf(step);
	}
}

function describeLoadFailure(url, err) {
	let host = 'its host';
	try {
		host = new URL(url, globalThis.location?.href || 'https://three.ws').host;
	} catch {}
	const msg = String(err?.message || err || '');
	if (/failed to fetch|networkerror|load failed|cors/i.test(msg)) {
		return `The model could not be downloaded from ${host}: the host refused the request or does not allow cross-origin loading.`;
	}
	if (/\b40[34]\b/.test(msg)) return `The model is no longer available at ${host}.`;
	return `The model from ${host} could not be loaded: ${msg.slice(0, 160) || 'unknown error'}.`;
}

/**
 * Load a prop GLB the way the viewer loads an avatar: cross-origin anonymous
 * (no cookies to a CDN), with the Draco, KTX2 and Meshopt decoders the
 * catalog and Forge outputs may use. Resolves the parsed glTF.
 */
export async function loadPropGltf(url, renderer, signal) {
	const { dracoLoader, ktx2Loader, meshoptDecoder } = await getDecoders();
	if (signal?.aborted) throw signal.reason || new DOMException('aborted', 'AbortError');
	const loader = new GLTFLoader(MANAGER).setCrossOrigin('anonymous').setDRACOLoader(dracoLoader).setMeshoptDecoder(meshoptDecoder);
	if (renderer) loader.setKTX2Loader(ktx2Loader.detectSupport(renderer));
	return loader.loadAsync(url);
}

/** Free everything a removed prop holds on the GPU: geometry, textures and materials. */
export function disposeProp(root) {
	disposeContent(root);
	traverseMaterials(root, (material) => material.dispose?.());
}
