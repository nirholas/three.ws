import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Object3D, Scene } from 'three';
import {
	collectComponents,
	createSceneRuntime,
	listComponents,
	registerComponent,
	unregisterComponent,
	writeComponent,
} from '../src/index.js';

let log;

function object(name, components = {}) {
	const o = new Object3D();
	o.name = name;
	for (const [key, data] of Object.entries(components)) writeComponent(o, key, data);
	return o;
}

function sceneOf(...objects) {
	const scene = new Scene();
	scene.add(...objects);
	return scene;
}

/** A promise to settle by hand. */
function deferred() {
	const d = {};
	d.promise = new Promise((resolve, reject) => Object.assign(d, { resolve, reject }));
	return d;
}

const summary = (runtime) => runtime.errors.map((e) => `${e.phase}:${e.name}:${e.object}:${e.message}`);

beforeEach(() => {
	log = [];
	for (const c of listComponents()) unregisterComponent(c.name);
	registerComponent('spin', {
		defaults: { speed: 1, axis: 'y' },
		attach(o, data, ctx) {
			log.push(`attach:${o.name}:${data.speed}:${data.axis}`);
			const counter = ctx.services.get('counter') ?? ctx.services.set('counter', {
				users: 0,
				ticks: 0,
				disposed: 0,
				update() { this.ticks++; },
				dispose() { this.disposed++; },
			}).get('counter');
			counter.users++;
			return { o, data };
		},
		update({ o, data }, dt) {
			o.rotation[data.axis] += data.speed * dt;
		},
		detach({ o }) {
			log.push(`detach:${o.name}`);
		},
	});
});

test('attaches, updates, detaches in reverse and restores transforms', async () => {
	const a = object('a', { spin: { speed: 2 } });
	const b = object('b', { spin: { axis: 'x' }, unregistered: { any: 1 } });
	const g = new Group();
	g.add(b);
	const scene = sceneOf(a, g);
	assert.deepEqual(collectComponents(scene).map((c) => `${c.object.name}:${c.name}`), ['a:spin', 'b:spin', 'b:unregistered']);

	const runtime = createSceneRuntime({ scene });
	assert.equal(await runtime.start(), runtime);
	assert.equal(runtime.running, true);
	assert.deepEqual(log, ['attach:a:2:y', 'attach:b:1:x']);
	const counter = runtime.services.get('counter');
	assert.equal(counter.users, 2);
	runtime.update(0.5);
	assert.ok(Math.abs(a.rotation.y - 1) < 1e-9);
	assert.ok(Math.abs(b.rotation.x - 0.5) < 1e-9);
	assert.equal(counter.ticks, 1);

	a.position.set(1, 2, 3);
	a.scale.setScalar(4);
	a.visible = false;
	runtime.stop();
	assert.deepEqual(log.slice(2), ['detach:b', 'detach:a']);
	assert.deepEqual([...a.position, ...a.scale, a.visible], [0, 0, 0, 1, 1, 1, true]);
	assert.ok(Math.abs(a.rotation.y) < 1e-9);
	assert.ok(Math.abs(b.rotation.x) < 1e-9);
	runtime.update(1);
	assert.equal(counter.ticks, 1);

	assert.equal(counter.disposed, 0);
	runtime.dispose();
	runtime.dispose();
	assert.equal(counter.disposed, 1);
	await assert.rejects(runtime.start(), /disposed/);
});

test('stored data is not shared with the running component', async () => {
	registerComponent('mutate', { attach: (_, data) => { data.list.push(1); } });
	const a = object('a', { mutate: { list: [] } });
	await createSceneRuntime({ scene: sceneOf(a) }).start();
	assert.deepEqual(a.userData.components.mutate, { list: [] });
});

test('a failing attach is reported and the rest keeps running', async () => {
	const boom = new Error('kaboom');
	registerComponent('boom', { attach() { throw boom; } });
	registerComponent('late', { async attach() { throw new Error('late kaboom'); } });
	const a = object('a', { boom: {}, late: {}, spin: {} });
	const runtime = createSceneRuntime({ scene: sceneOf(a) });
	await runtime.start();
	assert.deepEqual(summary(runtime), ['attach:boom:a:kaboom', 'attach:late:a:late kaboom']);
	assert.equal(runtime.errors[0].error, boom);
	assert.deepEqual(runtime.attached.map((x) => x.name), ['spin']);
	runtime.update(1);
	assert.ok(Math.abs(a.rotation.y - 1) < 1e-9);
});

test('data that cannot be copied fails one component, not the start', async () => {
	const a = object('a', { spin: {} });
	a.userData.components.spin.callback = () => {};
	const runtime = createSceneRuntime({ scene: sceneOf(a, object('b', { spin: {} })) });
	await runtime.start();
	assert.deepEqual(runtime.errors.map((e) => `${e.phase}:${e.object}`), ['attach:a']);
	assert.deepEqual(runtime.attached.map((x) => x.object.name), ['b']);
});

test('a failing update is reported once and the rest keeps running', async () => {
	let calls = 0;
	registerComponent('boom', {
		attach: () => 'h',
		update() { calls++; throw new Error('kaboom'); },
		detach: (h) => log.push(`detach-boom:${h}`),
	});
	const b = object('b', { spin: {} });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { boom: {} }), b) });
	await runtime.start();
	runtime.update(1);
	runtime.update(1);
	assert.equal(calls, 1);
	assert.deepEqual(summary(runtime), ['update:boom:a:kaboom']);
	assert.ok(Math.abs(b.rotation.y - 2) < 1e-9);
	assert.equal(runtime.services.get('counter').ticks, 2);
	runtime.stop();
	assert.ok(log.includes('detach-boom:h'));
	await runtime.start();
	assert.deepEqual(runtime.errors, []);
	runtime.update(1);
	assert.equal(calls, 2);
});

test('a failing service update is reported once and other services keep ticking', async () => {
	let calls = 0;
	let ticks = 0;
	const services = new Map([
		['bad', { update() { calls++; throw new Error('kaboom'); } }],
		['good', { update() { ticks++; } }],
	]);
	const runtime = createSceneRuntime({ scene: new Scene(), services });
	await runtime.start();
	runtime.update(1);
	runtime.update(1);
	assert.deepEqual([calls, ticks], [1, 2]);
	assert.deepEqual(summary(runtime), ['update:bad:null:kaboom']);
});

test('a failing detach still detaches the others and restores transforms', async () => {
	registerComponent('boom', { attach() {}, detach() { throw new Error('kaboom'); } });
	const a = object('a', { spin: {} });
	const runtime = createSceneRuntime({ scene: sceneOf(a, object('b', { boom: {} })) });
	await runtime.start();
	runtime.update(1);
	runtime.stop();
	assert.deepEqual(summary(runtime), ['detach:boom:b:kaboom']);
	assert.ok(log.includes('detach:a'));
	assert.ok(Math.abs(a.rotation.y) < 1e-9);
	assert.deepEqual(runtime.attached, []);
});

test('a failing service dispose still disposes the others', () => {
	let disposed = 0;
	const services = new Map([
		['bad', { dispose() { throw new Error('kaboom'); } }],
		['good', { dispose() { disposed++; } }],
	]);
	const runtime = createSceneRuntime({ scene: new Scene(), services });
	runtime.dispose();
	assert.equal(disposed, 1);
	assert.equal(services.size, 0);
	assert.deepEqual(summary(runtime), ['dispose:bad:null:kaboom']);
});

test('an attach that finishes after stop is detached, even if that fails', async () => {
	const d = deferred();
	registerComponent('slow', {
		attach: () => d.promise,
		detach(h) { log.push(`detach-slow:${h}`); throw new Error('kaboom'); },
	});
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { slow: {} })) });
	const started = runtime.start();
	runtime.stop();
	d.resolve('h1');
	await started;
	assert.deepEqual(log, ['detach-slow:h1']);
	assert.deepEqual(summary(runtime), ['detach:slow:a:kaboom']);
	assert.deepEqual(runtime.attached, []);
});

test('an attach left over from an earlier run does not join the new one', async () => {
	const runs = [deferred(), deferred()];
	let n = 0;
	registerComponent('slow', { attach: () => runs[n++].promise, detach: (h) => log.push(`detach-slow:${h}`) });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { slow: {} })) });
	const first = runtime.start();
	runtime.stop();
	const second = runtime.start();
	runs[0].resolve('old');
	await first;
	runs[1].resolve('new');
	await second;
	assert.deepEqual(log, ['detach-slow:old']);
	assert.deepEqual(runtime.attached.map((x) => x.handle), ['new']);
});

test('a second start() waits for the attaches in flight', async () => {
	const d = deferred();
	registerComponent('slow', { attach: () => d.promise });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { slow: {} })) });
	runtime.start();
	setImmediate(() => d.resolve('h'));
	assert.equal(await runtime.start(), runtime);
	assert.equal(runtime.attached[0].handle, 'h');
});

test('an attach that stops the runtime ends the start', async () => {
	registerComponent('quit', { attach(o, data, ctx) { ctx.runtime.stop(); }, detach: () => log.push('detach-quit') });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { quit: {} }), object('b', { spin: {} })) });
	await runtime.start();
	assert.deepEqual(log, ['detach-quit']);
	assert.deepEqual(runtime.attached, []);
	assert.equal(runtime.running, false);
});

test('an update that stops the runtime ends the frame', async () => {
	registerComponent('quit', { attach() {}, update(h, dt, ctx) { ctx.runtime.stop(); } });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { spin: {} }), object('b', { quit: {} })) });
	await runtime.start();
	runtime.update(1);
	assert.equal(runtime.services.get('counter').ticks, 0);
});

test('restores the matrix of an object that updates it by hand', async () => {
	registerComponent('lift', { attach: (o) => o, update(o, dt) { o.position.y += dt; o.updateMatrix(); } });
	const a = object('a', { lift: {} });
	a.matrixAutoUpdate = false;
	const scene = sceneOf(a);
	const runtime = createSceneRuntime({ scene });
	await runtime.start();
	runtime.update(5);
	scene.updateMatrixWorld();
	assert.equal(a.matrixWorld.elements[13], 5);
	runtime.stop();
	scene.updateMatrixWorld();
	assert.equal(a.matrixWorld.elements[13], 0);
});

test('ctx carries what the runtime was given', async () => {
	let seen;
	registerComponent('look', { attach(o, data, ctx) { seen = ctx; } });
	const scene = sceneOf(object('a', { look: {} }));
	const given = { scene, camera: {}, renderer: {}, domElement: {}, services: new Map() };
	const runtime = createSceneRuntime(given);
	await runtime.start();
	assert.equal(seen, runtime.ctx);
	assert.deepEqual(Object.keys(seen).sort(), ['camera', 'domElement', 'renderer', 'runtime', 'scene', 'services']);
	for (const key of Object.keys(given)) assert.equal(seen[key], given[key]);
	assert.throws(() => createSceneRuntime(), /needs a scene/);
});

test('stop() restores the rotation angles, so a second play turns the same way', async () => {
	const a = object('a', { spin: {} });
	a.rotation.set(0, 2, 0);
	const runtime = createSceneRuntime({ scene: sceneOf(a) });
	for (let play = 0; play < 2; play++) {
		await runtime.start();
		runtime.update(0.1);
		assert.ok(Math.abs(a.rotation.y - 2.1) < 1e-9);
		runtime.stop();
		assert.deepEqual(a.rotation.toArray(), [0, 2, 0, 'XYZ']);
	}
});

test('stop() restores a quaternion that angles cannot hold exactly', async () => {
	const a = object('a', { spin: {} });
	// Close to straight up, where three.js rounds the angles.
	a.quaternion.set(0.1, 0.7, 0.1, 0.7).normalize();
	const quaternion = a.quaternion.toArray();
	const rotation = a.rotation.toArray();
	const runtime = createSceneRuntime({ scene: sceneOf(a) });
	await runtime.start();
	runtime.update(1);
	runtime.stop();
	assert.deepEqual(a.quaternion.toArray(), quaternion);
	assert.deepEqual(a.rotation.toArray(), rotation);
});

test('a start() from a detach does not break the stop', async () => {
	registerComponent('again', { attach() {}, detach(h, ctx) { log.push('detach-again'); ctx.runtime.start(); } });
	const a = object('a', { spin: {} });
	const runtime = createSceneRuntime({ scene: sceneOf(a, object('b', { again: {} })) });
	await runtime.start();
	runtime.update(1);
	runtime.stop();
	assert.deepEqual(log, ['attach:a:1:y', 'detach-again', 'detach:a']);
	assert.equal(runtime.running, false);
	assert.equal(a.rotation.y, 0);
	await runtime.start();
	assert.equal(runtime.attached.length, 2);
	runtime.stop();
	assert.deepEqual(runtime.errors, []);
});

test('start() waits for the current run after an attach restarted the runtime', async () => {
	const d = deferred();
	let restarted = false;
	registerComponent('restart', {
		attach(o, data, ctx) {
			if (restarted) return;
			restarted = true;
			ctx.runtime.stop();
			ctx.runtime.start();
		},
	});
	registerComponent('slow', { attach: () => d.promise });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { restart: {} }), object('b', { slow: {} })) });
	await runtime.start();
	setImmediate(() => d.resolve('h'));
	await runtime.start();
	assert.deepEqual(runtime.attached.map((x) => x.handle), [undefined, 'h']);
});

test('async failures are reported like thrown ones', async () => {
	const settle = () => new Promise((resolve) => setImmediate(resolve));
	let calls = 0;
	const fail = async () => { throw new Error('kaboom'); };
	registerComponent('boom', { attach() {}, update() { calls++; return fail(); }, detach: fail });
	const services = new Map([['bad', { update() { calls++; return fail(); }, dispose: fail }]]);
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { boom: {} })), services });
	await runtime.start();
	// Two frames before either failure arrives.
	runtime.update(1);
	runtime.update(1);
	await settle();
	assert.deepEqual(summary(runtime), ['update:boom:a:kaboom', 'update:bad:null:kaboom']);
	runtime.update(1);
	assert.equal(calls, 4);
	runtime.dispose();
	await settle();
	assert.deepEqual(summary(runtime).slice(2).sort(), ['detach:boom:a:kaboom', 'dispose:bad:null:kaboom']);
});

test('an async service failure from an earlier run does not switch it off in the new one', async () => {
	const d = deferred();
	let calls = 0;
	const services = new Map([['net', { update() { return calls++ ? undefined : d.promise; } }]]);
	const runtime = createSceneRuntime({ scene: new Scene(), services });
	await runtime.start();
	runtime.update(1);
	runtime.stop();
	await runtime.start();
	d.reject(new Error('kaboom'));
	await new Promise((resolve) => setImmediate(resolve));
	runtime.update(1);
	assert.equal(calls, 2);
});

test('throwing a value with no string form is reported', async () => {
	const odd = Object.create(null);
	registerComponent('odd', { attach() {}, update() { throw odd; } });
	registerComponent('oddattach', { attach: () => Promise.reject(odd) });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { odd: {}, oddattach: {} })) });
	await runtime.start();
	runtime.update(1);
	assert.deepEqual(summary(runtime), ['attach:oddattach:a:unknown error', 'update:odd:a:unknown error']);
	assert.equal(runtime.errors[1].error, odd);
});

test('a component is not updated before its attach has finished', async () => {
	const d = deferred();
	registerComponent('slow', { attach: () => d.promise, update: (h) => log.push(`update:${h}`) });
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { slow: {} })) });
	const started = runtime.start();
	runtime.update(1);
	assert.deepEqual(log, []);
	d.resolve('h');
	await started;
	runtime.update(1);
	assert.deepEqual(log, ['update:h']);
});

test('a service that failed is updated again after a restart', async () => {
	let calls = 0;
	const services = new Map([['bad', { update() { calls++; throw new Error('kaboom'); } }]]);
	const runtime = createSceneRuntime({ scene: new Scene(), services });
	for (let play = 0; play < 2; play++) {
		await runtime.start();
		runtime.update(1);
		runtime.update(1);
		runtime.stop();
	}
	assert.equal(calls, 2);
});

test('ctx reaches update, detach and a service update', async () => {
	const seen = [];
	registerComponent('look', {
		attach: () => 'h',
		update: (h, dt, ctx) => seen.push([h, dt, ctx]),
		detach: (h, ctx) => seen.push([h, ctx]),
	});
	const services = new Map([['look', { update: (dt, ctx) => seen.push([dt, ctx]) }]]);
	const runtime = createSceneRuntime({ scene: sceneOf(object('a', { look: {} })), services });
	await runtime.start();
	runtime.update(0.5);
	runtime.stop();
	const { ctx } = runtime;
	assert.equal(seen.length, 3);
	for (const args of seen) assert.equal(args.at(-1), ctx);
	assert.deepEqual(seen.map((args) => args.slice(0, -1)), [['h', 0.5], [0.5], ['h']]);
});

test('a service that stops the runtime ends the frame', async () => {
	let ticks = 0;
	const services = new Map([
		['quit', { update(dt, ctx) { ctx.runtime.stop(); } }],
		['next', { update() { ticks++; } }],
	]);
	const runtime = createSceneRuntime({ scene: new Scene(), services });
	await runtime.start();
	runtime.update(1);
	assert.equal(ticks, 0);
});

test('collecting skips data that is not an object', () => {
	const bad = object('bad');
	bad.userData.components = 'abc';
	const mixed = object('mixed');
	mixed.userData.components = { a: 5, b: null, c: [1], d: 'x', spin: {} };
	const list = object('list');
	list.userData.components = [{}];
	assert.deepEqual(collectComponents(sceneOf(bad, mixed, list)).map((c) => `${c.object.name}:${c.name}`), ['mixed:spin']);
});

test('a failure on an unnamed object is reported with its uuid', async () => {
	registerComponent('boom', { attach() { throw new Error('kaboom'); } });
	const a = object('', { boom: {} });
	const runtime = createSceneRuntime({ scene: sceneOf(a) });
	await runtime.start();
	assert.equal(runtime.errors[0].object, a.uuid);
});
