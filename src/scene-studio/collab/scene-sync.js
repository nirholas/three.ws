// Two-way binding between the Scene Studio editor and the shared Yjs document
// (layout in doc-schema.js).
//
// Local to shared: the editor's own signals mark objects dirty, a short
// debounce later `flushLocal` writes only what changed inside one Yjs
// transaction tagged with `origin`.
//
// Shared to local: changes from other people (and from Y.UndoManager, which
// writes under its own origin) are applied straight to the scene graph through
// the editor's own addObject / removeObject and the same change signals the UI
// already listens to. They deliberately do not go through editor.execute: the
// editor's undo stack stays one person's, and Y.UndoManager (undo.js) is what
// undoes. While applying, `applying` is true and the local signal handlers do
// nothing, so a remote change never echoes back.
//
// Not synced on purpose: object scripts (they run with `new Function`, so a
// peer's script would execute on every other participant's session), the
// scene environment texture, the camera, and selection (presence carries it).
import * as THREE from 'three';
import * as Y from 'yjs';
import { ObjectKey as K, ROOT, docMaps } from './doc-schema.js';

const EPS = 1e-7;
const LOADER_META = { version: 4.7, type: 'Object', generator: 'three.ws scene-studio collab' };
const arr = (m) => (Array.isArray(m) ? m : m ? [m] : []);

/** True when a top-level subtree must travel as one unit (skeleton and clip references cross object boundaries). */
export function isAtomicRoot(object) {
	let atomic = false;
	object.traverse((o) => {
		if (o.isSkinnedMesh || (o.animations && o.animations.length)) atomic = true;
	});
	return atomic;
}

/** One object's JSON with no children, no matrix, and its geometry and materials left as uuid references. */
export function nodeJSON(object) {
	const kids = object.children;
	object.children = [];
	try {
		const meta = { geometries: {}, materials: {}, textures: {}, images: {}, shapes: {}, skeletons: {}, animations: {}, nodes: {} };
		if (object.geometry) meta.geometries[object.geometry.uuid] = true;
		for (const m of arr(object.material)) meta.materials[m.uuid] = true;
		const json = object.toJSON(meta).object;
		delete json.matrix;
		delete json.children;
		return json;
	} finally {
		object.children = kids;
	}
}

/** A whole subtree with every asset inline, as an ObjectLoader-ready wrapper string. */
export function treeJSON(object) {
	const json = object.toJSON();
	delete json.object.matrix;
	return JSON.stringify(json);
}

function flatAssets(wrapper, materialJson) {
	for (const mj of materialJson) {
		for (const t of mj.textures || []) (wrapper.textures ||= []).push(t);
		for (const i of mj.images || []) (wrapper.images ||= []).push(i);
	}
}

const same3 = (a, b) => a && b && Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS && Math.abs(a[2] - b[2]) < EPS;
const rotArray = (o) => [o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.order];
const sameRot = (a, b) => a && b && same3(a, b) && a[3] === b[3];

export class SceneSync {
	/**
	 * @param {object} editor  the vendored three.js editor
	 * @param {import('yjs').Doc} doc
	 * @param {{origin: object, author: () => string}} opts
	 */
	constructor(editor, doc, { origin, author }) {
		this.editor = editor;
		this.doc = doc;
		this.origin = origin;
		this.author = author;
		this.m = docMaps(doc);
		this.applying = false;
		this.dirty = new Set();
		this.forceGeo = new Set();
		this.sceneDirty = false;
		this.timer = 0;
		this.live = new Map();
		this.matVersion = new Map();
		this.lastData = new Map();
		this.loader = new THREE.ObjectLoader();
		this.readOnly = false;
		this.disposers = [];
		this.remoteChanged = new Set();
		this.remoteAssets = new Set();
		this.remoteScene = false;
		this.remoteTimer = 0;
	}

	start() {
		const s = this.editor.signals;
		const mark = (o) => {
			if (this.applying || this.readOnly) return;
			if (o) this.dirty.add(o);
			this.schedule();
		};
		const on = (sig, fn) => {
			sig.add(fn);
			this.disposers.push(() => sig.remove(fn));
		};
		on(s.objectAdded, (o) => o.traverse((c) => mark(c)));
		on(s.objectChanged, mark);
		on(s.objectRemoved, () => mark());
		on(s.sceneGraphChanged, () => mark());
		on(s.materialChanged, (o) => {
			if (o) this.dirty.add(o);
			mark();
		});
		on(s.geometryChanged, (o) => {
			if (o) {
				this.dirty.add(o);
				this.forceGeo.add(o);
			}
			mark();
		});
		const sceneProp = () => {
			if (this.applying || this.readOnly) return;
			this.sceneDirty = true;
			this.schedule();
		};
		on(s.sceneBackgroundChanged, sceneProp);
		on(s.sceneFogChanged, sceneProp);

		const handler = (events, tr) => {
			if (tr.origin === this.origin) return;
			for (const ev of events) {
				if (ev.path.length === 0) for (const key of ev.changes.keys.keys()) this.remoteChanged.add(key);
				else this.remoteChanged.add(ev.path[0]);
			}
			this.scheduleRemote();
		};
		this.m.objects.observeDeep(handler);
		this.disposers.push(() => this.m.objects.unobserveDeep(handler));

		const assetObs = (map) => (ev) => {
			if (ev.transaction.origin === this.origin) return;
			for (const key of ev.keysChanged) this.remoteAssets.add(`${map}:${key}`);
			this.scheduleRemote();
		};
		const g = assetObs('g');
		const mt = assetObs('m');
		this.m.geometries.observe(g);
		this.m.materials.observe(mt);
		const sc = (ev) => {
			if (ev.transaction.origin === this.origin) return;
			this.remoteScene = true;
			this.scheduleRemote();
		};
		this.m.scene.observe(sc);
		this.disposers.push(() => {
			this.m.geometries.unobserve(g);
			this.m.materials.unobserve(mt);
			this.m.scene.unobserve(sc);
		});
	}

	stop() {
		clearTimeout(this.timer);
		clearTimeout(this.remoteTimer);
		for (const d of this.disposers.splice(0)) d();
	}

	schedule() {
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = 0;
			this.flushLocal();
		}, 16);
	}

	scheduleRemote() {
		if (this.remoteTimer) return;
		this.remoteTimer = setTimeout(() => {
			this.remoteTimer = 0;
			this.applyRemote();
		}, 0);
	}

	/** Mark everything dirty and write it: the first writer of a room seeds it this way. */
	seed() {
		this.editor.scene.traverse((o) => this.dirty.add(o));
		this.sceneDirty = true;
		this.flushLocal();
	}

	// ------------------------------------------------------------------ local to shared

	flushLocal() {
		if (this.applying || this.readOnly) return;
		const { objects, geometries, materials, scene } = this.m;
		const scn = this.editor.scene;
		const dirty = this.dirty;
		const forceGeo = this.forceGeo;
		this.dirty = new Set();
		this.forceGeo = new Set();
		const by = this.author();

		const dirtyRoots = new Set();
		for (const o of dirty) {
			let p = o;
			while (p && p.parent && p.parent !== scn) p = p.parent;
			if (p && p.parent === scn) dirtyRoots.add(p);
		}

		this.doc.transact(() => {
			const seen = new Set();
			const writeAssets = (o) => {
				const g = o.geometry;
				if (g && (!geometries.has(g.uuid) || forceGeo.has(o))) {
					const str = JSON.stringify(g.toJSON());
					if (geometries.get(g.uuid) !== str) geometries.set(g.uuid, str);
				}
				for (const mat of arr(o.material)) {
					if (!materials.has(mat.uuid) || this.matVersion.get(mat.uuid) !== mat.version) {
						const str = JSON.stringify(mat.toJSON());
						if (materials.get(mat.uuid) !== str) materials.set(mat.uuid, str);
						this.matVersion.set(mat.uuid, mat.version);
					}
				}
			};
			const setIf = (y, key, value, equal) => {
				const cur = y.get(key);
				if (equal ? !equal(cur, value) : cur !== value) y.set(key, value);
			};
			const writeNode = (o, parentId, index) => {
				const id = o.uuid;
				seen.add(id);
				const y = objects.get(id);
				const isNew = !y;
				const atomic = parentId === ROOT && isAtomicRoot(o);
				const changedNow = isNew || dirty.has(o) || (atomic && dirtyRoots.has(o));
				let data = y ? y.get(K.data) : undefined;
				if (changedNow) {
					if (atomic) {
						data = treeJSON(o);
					} else {
						data = JSON.stringify(nodeJSON(o));
						writeAssets(o);
					}
				}
				const fields = {
					[K.parent]: parentId,
					[K.order]: index,
					[K.pos]: [o.position.x, o.position.y, o.position.z],
					[K.rot]: rotArray(o),
					[K.scl]: [o.scale.x, o.scale.y, o.scale.z],
				};
				if (isNew) {
					objects.set(id, new Y.Map(Object.entries({ ...fields, [K.kind]: atomic ? 'tree' : 'node', [K.data]: data, [K.by]: by })));
				} else {
					setIf(y, K.parent, fields[K.parent]);
					setIf(y, K.order, fields[K.order]);
					setIf(y, K.pos, fields[K.pos], same3);
					setIf(y, K.scl, fields[K.scl], same3);
					setIf(y, K.rot, fields[K.rot], sameRot);
					if (changedNow) {
						setIf(y, K.data, data);
						setIf(y, K.by, by);
					}
				}
				if (changedNow) this.lastData.set(id, data);
				this.live.set(id, o);
				if (!atomic) o.children.forEach((c, i) => writeNode(c, id, i));
			};
			scn.children.forEach((c, i) => writeNode(c, ROOT, i));

			for (const id of [...this.live.keys()]) {
				if (!seen.has(id)) {
					this.live.delete(id);
					objects.delete(id);
				}
			}

			if (this.sceneDirty) {
				this.sceneDirty = false;
				const bg = scn.background && scn.background.isColor ? { color: scn.background.getHex() } : null;
				const fog = scn.fog
					? scn.fog.isFogExp2
						? { type: 'FogExp2', color: scn.fog.color.getHex(), density: scn.fog.density }
						: { type: 'Fog', color: scn.fog.color.getHex(), near: scn.fog.near, far: scn.fog.far }
					: null;
				setIf(scene, 'background', JSON.stringify(bg));
				setIf(scene, 'fog', JSON.stringify(fog));
			}
		}, this.origin);
	}

	// ------------------------------------------------------------------ shared to local

	/** Replace the local scene with the document, used when joining a room that already has content. */
	loadAll() {
		this.applying = true;
		try {
			this.editor.clear();
			for (const o of [...this.editor.scene.children]) this.editor.removeObject(o);
			this.live.clear();
		} finally {
			this.applying = false;
		}
		for (const id of this.m.objects.keys()) this.remoteChanged.add(id);
		this.remoteScene = true;
		this.applyRemote();
	}

	/** Discard local divergence (a viewer's blocked edit) and show the document again. */
	resetToDoc() {
		this.loadAll();
	}

	buildNode(y) {
		const data = JSON.parse(y.get(K.data));
		if (y.get(K.kind) === 'tree') return this.loader.parse(data);
		const wrapper = { metadata: LOADER_META, object: data };
		const mats = [];
		if (data.geometry) {
			const g = this.editor.geometries[data.geometry];
			const gs = this.m.geometries.get(data.geometry);
			// A geometry the editor already holds is swapped in below; the loader only needs an entry to resolve the reference.
			if (!g && gs) wrapper.geometries = [JSON.parse(gs)];
			else if (g) wrapper.geometries = [{ uuid: g.uuid, type: 'BufferGeometry', data: { attributes: {} } }];
		}
		for (const mu of arr(data.material)) {
			if (this.editor.materials[mu]) {
				mats.push({ uuid: mu, type: 'MeshBasicMaterial' });
				continue;
			}
			const ms = this.m.materials.get(mu);
			if (ms) mats.push(JSON.parse(ms));
		}
		if (mats.length) {
			wrapper.materials = mats;
			flatAssets(wrapper, mats);
		}
		const object = this.loader.parse(wrapper);
		if (data.geometry && this.editor.geometries[data.geometry] && object.geometry) object.geometry = this.editor.geometries[data.geometry];
		if (object.material !== undefined && data.material !== undefined) {
			const resolved = arr(data.material).map((mu) => this.editor.materials[mu]);
			if (resolved.every(Boolean)) object.material = Array.isArray(data.material) ? resolved : resolved[0];
		}
		return object;
	}

	applyTransform(o, y) {
		const p = y.get(K.pos);
		const r = y.get(K.rot);
		const s = y.get(K.scl);
		if (p) o.position.set(p[0], p[1], p[2]);
		if (r) o.rotation.set(r[0], r[1], r[2], r[3]);
		if (s) o.scale.set(s[0], s[1], s[2]);
		o.updateMatrix();
	}

	/** Copy the fields of a node's JSON that the editor lets people change onto the live object. */
	applyNodeData(o, data) {
		o.name = data.name ?? '';
		o.visible = data.visible !== false;
		if (data.castShadow !== undefined) o.castShadow = !!data.castShadow;
		if (data.receiveShadow !== undefined) o.receiveShadow = !!data.receiveShadow;
		if (data.renderOrder !== undefined) o.renderOrder = data.renderOrder;
		o.userData = data.userData ? JSON.parse(JSON.stringify(data.userData)) : {};
		if (o.isLight) {
			if (data.color !== undefined && o.color) o.color.setHex(data.color);
			if (data.groundColor !== undefined && o.groundColor) o.groundColor.setHex(data.groundColor);
			for (const k of ['intensity', 'distance', 'angle', 'penumbra', 'decay']) if (data[k] !== undefined && k in o) o[k] = data[k];
		}
		if (o.isCamera) {
			for (const k of ['fov', 'near', 'far', 'zoom', 'left', 'right', 'top', 'bottom']) if (data[k] !== undefined && k in o) o[k] = data[k];
			o.updateProjectionMatrix?.();
		}
		if (o.isMesh || o.isLine || o.isPoints || o.isSprite) {
			if (data.geometry && o.geometry && o.geometry.uuid !== data.geometry) {
				const g = this.editor.geometries[data.geometry] || this.geometryFromAsset(data.geometry);
				if (g) o.geometry = g;
			}
			if (data.material !== undefined) {
				const want = arr(data.material);
				const have = arr(o.material).map((m) => m.uuid);
				if (want.length !== have.length || want.some((u, i) => u !== have[i])) {
					const resolved = want.map((u) => this.editor.materials[u] || this.materialFromAsset(u));
					if (resolved.every(Boolean)) {
						for (const m of resolved) this.editor.addMaterial(m);
						o.material = Array.isArray(data.material) ? resolved : resolved[0];
					}
				}
			}
		}
	}

	geometryFromAsset(uuid) {
		const s = this.m.geometries.get(uuid);
		if (!s) return null;
		const g = this.loader.parseGeometries([JSON.parse(s)], {})[uuid];
		if (g) this.editor.addGeometry(g);
		return g || null;
	}

	materialFromAsset(uuid) {
		const s = this.m.materials.get(uuid);
		if (!s) return null;
		const json = JSON.parse(s);
		const images = this.loader.parseImages(json.images || [], () => {});
		const textures = this.loader.parseTextures(json.textures || [], images);
		return this.loader.parseMaterials([json], textures)[uuid] || null;
	}

	applyRemote() {
		const objects = this.m.objects;
		const changed = this.remoteChanged;
		const assets = this.remoteAssets;
		const sceneChanged = this.remoteScene;
		this.remoteChanged = new Set();
		this.remoteAssets = new Set();
		this.remoteScene = false;
		const editor = this.editor;
		const scn = editor.scene;
		this.applying = true;
		try {
			// Assets first, so objects built below find them.
			for (const key of assets) this.applyAsset(key);

			for (const id of [...this.live.keys()]) {
				if (objects.has(id)) continue;
				const o = this.live.get(id);
				this.live.delete(id);
				this.lastData.delete(id);
				if (editor.selected === o) editor.deselect();
				if (o.parent) editor.removeObject(o);
			}

			let pending = [...objects.keys()].filter((id) => !this.live.has(id));
			while (pending.length) {
				const next = [];
				for (const id of pending) {
					const y = objects.get(id);
					const parentId = y.get(K.parent);
					const parent = parentId === ROOT ? scn : this.live.get(parentId);
					if (!parent || !y.get(K.data)) {
						next.push(id);
						continue;
					}
					let o;
					try {
						o = this.buildNode(y);
					} catch (err) {
						console.warn('[collab] could not build a remote object', err);
						continue;
					}
					o.uuid = id;
					this.applyTransform(o, y);
					if (y.get(K.kind) === 'node') this.applyNodeData(o, JSON.parse(y.get(K.data)));
					this.lastData.set(id, y.get(K.data));
					this.live.set(id, o);
					editor.addObject(o, parent, parent.children.length);
				}
				if (next.length === pending.length) break;
				pending = next;
			}

			for (const id of changed) {
				const y = objects.get(id);
				const o = this.live.get(id);
				if (!y || !o) continue;
				const data = y.get(K.data);
				if (data !== this.lastData.get(id)) {
					this.lastData.set(id, data);
					if (y.get(K.kind) === 'tree') this.replaceTree(id, y);
					else this.applyNodeData(o, JSON.parse(data));
				}
				const o2 = this.live.get(id);
				this.applyTransform(o2, y);
				editor.signals.objectChanged.dispatch(o2);
			}

			this.reorder();
			if (sceneChanged) this.applySceneProps();
			editor.signals.sceneGraphChanged.dispatch();
			if (editor.selected) editor.signals.refreshSidebarObject3D.dispatch(editor.selected);
		} finally {
			this.applying = false;
		}
	}

	replaceTree(id, y) {
		const editor = this.editor;
		const old = this.live.get(id);
		const fresh = this.buildNode(y);
		fresh.uuid = id;
		const parent = old.parent;
		const index = parent.children.indexOf(old);
		const wasSelected = editor.selected === old;
		editor.removeObject(old);
		editor.addObject(fresh, parent, index);
		this.live.set(id, fresh);
		if (wasSelected) editor.select(fresh);
	}

	/** Make every tracked parent's children follow the shared parent and order. */
	reorder() {
		const objects = this.m.objects;
		const groups = new Map();
		for (const [id, o] of this.live) {
			const y = objects.get(id);
			if (!y) continue;
			const parentId = y.get(K.parent);
			const parent = parentId === ROOT ? this.editor.scene : this.live.get(parentId);
			if (!parent) continue;
			if (o.parent !== parent) {
				if (this.editor.selected === o) this.editor.deselect();
				o.parent?.remove(o);
				parent.add(o);
			}
			if (!groups.has(parent)) groups.set(parent, []);
			groups.get(parent).push([y.get(K.order) ?? 0, id, o]);
		}
		for (const [parent, list] of groups) {
			list.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
			const tracked = new Set(list.map((e) => e[2]));
			const slots = [];
			parent.children.forEach((c, i) => tracked.has(c) && slots.push(i));
			const desired = list.map((e) => e[2]);
			if (slots.every((slot, i) => parent.children[slot] === desired[i])) continue;
			slots.forEach((slot, i) => (parent.children[slot] = desired[i]));
		}
	}

	applyAsset(key) {
		const [kind, uuid] = [key.slice(0, 1), key.slice(2)];
		if (kind === 'g') {
			const fresh = this.geometryFromAsset(uuid);
			if (!fresh) return;
			for (const o of this.live.values()) {
				if (o.geometry && o.geometry.uuid === uuid && o.geometry !== fresh) {
					o.geometry.dispose?.();
					o.geometry = fresh;
					this.editor.signals.geometryChanged.dispatch(o);
				}
			}
			return;
		}
		const s = this.m.materials.get(uuid);
		const existing = this.editor.materials[uuid];
		if (!s || !existing) return;
		const fresh = this.materialFromAsset(uuid);
		if (!fresh) return;
		const keepUuid = existing.uuid;
		existing.copy(fresh);
		existing.uuid = keepUuid;
		existing.needsUpdate = true;
		this.matVersion.set(uuid, existing.version);
		for (const o of this.live.values()) {
			if (arr(o.material).some((m) => m.uuid === uuid)) this.editor.signals.materialChanged.dispatch(o, 0);
		}
	}

	applySceneProps() {
		const s = this.editor.signals;
		const bg = this.m.scene.get('background');
		if (bg !== undefined) {
			const v = JSON.parse(bg);
			if (v) s.sceneBackgroundChanged.dispatch('Color', v.color, null, null, null, 0, 1, new THREE.Euler());
			else s.sceneBackgroundChanged.dispatch('None');
		}
		const fog = this.m.scene.get('fog');
		if (fog !== undefined) {
			const v = JSON.parse(fog);
			if (v) s.sceneFogChanged.dispatch(v.type, v.color, v.near ?? 0.1, v.far ?? 50, v.density ?? 0.05);
			else s.sceneFogChanged.dispatch('None');
		}
	}
}
