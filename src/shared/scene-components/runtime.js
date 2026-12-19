// Scene-component runtime: brings the components registered in ./index.js to
// life on a scene while it plays (Scene Studio Play, a published build,
// <three-scene>).
//
//   runtime = createSceneRuntime({ scene, camera, renderer, domElement }), then:
//   await runtime.start();      // attach every component found on the scene
//   runtime.update(dt);         // once per frame, dt in seconds
//   runtime.stop();             // detach in reverse order, restore transforms
//   runtime.dispose();          // stop, then dispose shared services
//
// `ctx` handed to every attach/detach/update is
// { scene, camera, renderer, domElement, runtime, services }. `services` is a
// Map components use to share one singleton each (one physics world, one audio
// listener, one navigation mesh): the first component that needs one creates
// it with `services.get(key) ?? services.set(key, make()).get(key)`. A service
// with an update(dt, ctx) method is ticked after the components every frame,
// and one with a dispose() method is disposed with the runtime.
//
// A component whose attach throws or rejects is reported in `runtime.errors`
// and skipped; the rest of the scene still plays.

import { getComponent } from './index.js';

function snapshotTransforms(scene) {
	const saved = [];
	scene.traverse((object) => {
		saved.push({
			object,
			position: object.position.clone(),
			quaternion: object.quaternion.clone(),
			scale: object.scale.clone(),
			visible: object.visible,
		});
	});
	return saved;
}

function restoreTransforms(saved) {
	for (const s of saved) {
		s.object.position.copy(s.position);
		s.object.quaternion.copy(s.quaternion);
		s.object.scale.copy(s.scale);
		s.object.visible = s.visible;
	}
}

/** Every (object, name, data) the scene carries, in traversal order. */
export function collectComponents(scene) {
	const found = [];
	scene.traverse((object) => {
		const comps = object.userData?.components;
		if (!comps || typeof comps !== 'object') return;
		for (const [name, data] of Object.entries(comps)) {
			if (data && typeof data === 'object') found.push({ object, name, data });
		}
	});
	return found;
}

export function createSceneRuntime({ scene, camera = null, renderer = null, domElement = null, services = new Map() } = {}) {
	if (!scene) throw new TypeError('createSceneRuntime needs a scene');
	const attached = []; // { def, object, handle }
	const errors = [];
	let saved = null;
	let running = false;
	let disposed = false;
	let generation = 0;

	const runtime = {
		services,
		errors,
		get running() {
			return running;
		},
		get attached() {
			return attached.map(({ def, object, handle }) => ({ name: def.name, object, handle }));
		},
		async start() {
			if (disposed) throw new Error('this scene runtime was disposed');
			if (running) return runtime;
			running = true;
			const gen = ++generation;
			saved = snapshotTransforms(scene);
			const pending = [];
			for (const { object, name, data } of collectComponents(scene)) {
				const def = getComponent(name);
				if (!def) continue;
				const merged = { ...structuredClone(def.defaults), ...structuredClone(data) };
				const entry = { def, object, handle: null, ready: false };
				attached.push(entry);
				let result;
				try {
					result = def.attach(object, merged, ctx);
				} catch (err) {
					errors.push({ name, object: object.name || object.uuid, message: err?.message || String(err) });
					attached.splice(attached.indexOf(entry), 1);
					continue;
				}
				pending.push(
					Promise.resolve(result).then(
						(handle) => {
							// Stopped (or restarted) while this attach was in flight:
							// detach it at once rather than leaving it running.
							if (gen !== generation || !running) {
								def.detach?.(handle, ctx);
								return;
							}
							entry.handle = handle;
							entry.ready = true;
						},
						(err) => {
							errors.push({ name, object: object.name || object.uuid, message: err?.message || String(err) });
							const i = attached.indexOf(entry);
							if (i >= 0) attached.splice(i, 1);
						},
					),
				);
			}
			await Promise.all(pending);
			return runtime;
		},
		update(dt) {
			if (!running) return;
			for (const entry of attached) {
				if (!entry.ready || !entry.def.update) continue;
				entry.def.update(entry.handle, dt, ctx);
			}
			for (const service of services.values()) service?.update?.(dt, ctx);
		},
		stop() {
			if (!running) return;
			running = false;
			generation++;
			for (let i = attached.length - 1; i >= 0; i--) {
				const entry = attached[i];
				if (entry.ready) entry.def.detach?.(entry.handle, ctx);
			}
			attached.length = 0;
			if (saved) restoreTransforms(saved);
			saved = null;
		},
		dispose() {
			if (disposed) return;
			runtime.stop();
			for (const service of services.values()) service?.dispose?.();
			services.clear();
			disposed = true;
		},
	};

	const ctx = { scene, camera, renderer, domElement, runtime, services };
	runtime.ctx = ctx;
	return runtime;
}
