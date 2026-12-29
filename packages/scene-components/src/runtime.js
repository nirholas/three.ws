// Runs the registered components on a scene.
//
//   const runtime = createSceneRuntime({ scene, camera, renderer, domElement });
//   await runtime.start();   // attach every component found on the scene
//   runtime.update(dt);      // once per frame, dt in seconds
//   runtime.stop();          // detach in reverse order, restore transforms
//   runtime.dispose();       // stop, then dispose the shared services
//
// Every attach, update and detach receives
// ctx = { scene, camera, renderer, domElement, runtime, services }.
//
// `services` is a Map for things components share, such as one physics world or
// one audio listener. The first component that needs one creates it:
// `services.get(key) ?? services.set(key, make()).get(key)`. A service's
// update(dt, ctx) runs each frame after the components, and its dispose() runs
// with the runtime's. An async attach should create its services before the
// first await, because the runtime may be disposed while it waits.
//
// A component or service that throws is reported in `runtime.errors` and the
// rest of the scene keeps playing.

import { getComponent, isRecord } from './registry.js';

function snapshotTransforms(scene) {
	const saved = [];
	scene.traverse((object) => {
		saved.push({
			object,
			position: object.position.clone(),
			quaternion: object.quaternion.clone(),
			rotation: object.rotation.clone(),
			scale: object.scale.clone(),
			visible: object.visible,
			// three.js does not rebuild this matrix from the values above.
			matrix: object.matrixAutoUpdate ? null : object.matrix.clone(),
		});
	});
	return saved;
}

function restoreTransforms(saved) {
	for (const s of saved) {
		s.object.position.copy(s.position);
		// Each setter recomputes the other value. The angles go first: the same
		// orientation has several sets of them, and the quaternion picks its own.
		s.object.rotation.copy(s.rotation);
		if (!s.object.quaternion.equals(s.quaternion)) s.object.quaternion.copy(s.quaternion);
		s.object.scale.copy(s.scale);
		s.object.visible = s.visible;
		if (s.matrix) {
			s.object.matrix.copy(s.matrix);
			s.object.matrixWorldNeedsUpdate = true;
		}
	}
}

/** Never throws: a component may throw a value that has no string form. */
function toText(value) {
	try {
		return String(value?.message || value);
	} catch {
		return 'unknown error';
	}
}

/** Calls fn and passes its error to onError, also when fn is async and fails later. */
function guard(fn, onError) {
	try {
		const result = fn();
		if (typeof result?.then === 'function') Promise.resolve(result).catch(onError);
	} catch (err) {
		onError(err);
	}
}

/** Every { object, name, data } the scene carries, registered or not, in traversal order. */
export function collectComponents(scene) {
	const found = [];
	scene.traverse((object) => {
		const components = object.userData?.components;
		if (!isRecord(components)) return;
		for (const [name, data] of Object.entries(components)) {
			if (isRecord(data)) found.push({ object, name, data });
		}
	});
	return found;
}

export function createSceneRuntime({ scene, camera = null, renderer = null, domElement = null, services = new Map() } = {}) {
	if (!scene) throw new TypeError('createSceneRuntime needs a scene');
	const attached = []; // { def, object, handle, ready, failed }
	const errors = [];
	let failedServices = new Set();
	let saved = null;
	let starting = null;
	let running = false;
	let stopping = false;
	let disposed = false;
	let generation = 0;

	function report(phase, name, object, error) {
		errors.push({
			phase,
			name: toText(name),
			object: object ? object.name || object.uuid : null,
			message: toText(error),
			error,
		});
	}

	function detach({ def, object }, handle) {
		guard(
			() => def.detach?.(handle, ctx),
			(err) => report('detach', def.name, object, err),
		);
	}

	function drop(entry) {
		const i = attached.indexOf(entry);
		if (i >= 0) attached.splice(i, 1);
	}

	async function attachAll(gen) {
		const pending = [];
		for (const { object, name, data } of collectComponents(scene)) {
			// An attach may stop the runtime.
			if (gen !== generation) break;
			const def = getComponent(name);
			if (!def) continue;
			const entry = { def, object, handle: null, ready: false, failed: false };
			attached.push(entry);
			let result;
			try {
				result = def.attach(object, { ...structuredClone(def.defaults), ...structuredClone(data) }, ctx);
			} catch (err) {
				report('attach', name, object, err);
				drop(entry);
				continue;
			}
			pending.push(
				Promise.resolve(result).then(
					(handle) => {
						// Stopped or restarted while this attach was in flight.
						if (gen !== generation) {
							detach(entry, handle);
							return;
						}
						entry.handle = handle;
						entry.ready = true;
					},
					(err) => {
						report('attach', name, object, err);
						drop(entry);
					},
				),
			);
		}
		await Promise.all(pending);
		return runtime;
	}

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
			// A detach may call start(), but stop() still has to finish.
			if (stopping) return runtime;
			if (running) return starting ?? runtime;
			running = true;
			starting = null;
			errors.length = 0;
			failedServices = new Set();
			saved = snapshotTransforms(scene);
			const gen = ++generation;
			const started = attachAll(gen);
			// An attach may have restarted the runtime, which set its own promise.
			if (gen === generation) starting = started;
			return started;
		},
		update(dt) {
			if (!running) return;
			const gen = generation;
			// Kept for this run: an async failure may arrive after a restart.
			const failed = failedServices;
			for (const entry of attached) {
				if (!entry.ready || entry.failed || !entry.def.update) continue;
				guard(
					() => entry.def.update(entry.handle, dt, ctx),
					(err) => {
						// Reported once, then skipped, or it would fail again every frame.
						if (entry.failed) return;
						entry.failed = true;
						report('update', entry.def.name, entry.object, err);
					},
				);
				// An update may stop the runtime.
				if (gen !== generation) return;
			}
			for (const [key, service] of services) {
				if (failed.has(service)) continue;
				guard(
					() => service?.update?.(dt, ctx),
					(err) => {
						if (failed.has(service)) return;
						failed.add(service);
						report('update', key, null, err);
					},
				);
				if (gen !== generation) return;
			}
		},
		stop() {
			if (!running) return;
			running = false;
			stopping = true;
			generation++;
			for (let i = attached.length - 1; i >= 0; i--) {
				if (attached[i].ready) detach(attached[i], attached[i].handle);
			}
			attached.length = 0;
			restoreTransforms(saved);
			saved = null;
			stopping = false;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			runtime.stop();
			for (const [key, service] of services) {
				guard(
					() => service?.dispose?.(),
					(err) => report('dispose', key, null, err),
				);
			}
			services.clear();
		},
	};

	const ctx = { scene, camera, renderer, domElement, runtime, services };
	runtime.ctx = ctx;
	return runtime;
}
