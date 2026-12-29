import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, BoxGeometry, MeshBasicMaterial, Object3D, ObjectLoader, Scene, Vector3 } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
	componentData,
	getComponent,
	listComponents,
	readComponent,
	registerComponent,
	unregisterComponent,
	validateComponentData,
	writeComponent,
} from '../src/index.js';

const attach = () => null;

beforeEach(() => {
	for (const c of listComponents()) unregisterComponent(c.name);
	registerComponent('spin', {
		schema: [
			{ key: 'speed', type: 'number', min: 0, max: 10 },
			{ key: 'axis', type: 'enum', options: ['x', 'y', 'z'] },
		],
		defaults: { speed: 1, axis: 'y' },
		attach,
	});
});

test('registers, lists, replaces and removes components', () => {
	assert.deepEqual(getComponent('spin').defaults, { speed: 1, axis: 'y' });
	assert.equal(getComponent('spin').label, 'spin');
	registerComponent('glow', { attach, label: 'Glow' });
	assert.deepEqual(listComponents().map((c) => c.name), ['spin', 'glow']);
	registerComponent('glow', { attach, label: 'Glow 2' });
	assert.equal(getComponent('glow').label, 'Glow 2');
	assert.equal(unregisterComponent('glow'), true);
	assert.equal(unregisterComponent('glow'), false);
	assert.equal(getComponent('glow'), null);
});

test('rejects bad names, a missing attach and bad schemas', () => {
	for (const name of ['Bad Name', 'Spin', '', '__proto__', 'a'.repeat(49), 5]) {
		assert.throws(() => registerComponent(name, { attach }), /invalid component name/);
	}
	assert.throws(() => registerComponent('ok', {}), /needs an attach/);
	assert.throws(() => registerComponent('ok', { attach, schema: {} }), /must be an array/);
	assert.throws(() => registerComponent('ok', { attach, schema: [{ type: 'number' }] }), /needs a key/);
	assert.throws(() => registerComponent('ok', { attach, schema: [{ key: 'a', type: 'weird' }] }), /unknown type/);
	assert.throws(() => registerComponent('ok', { attach, schema: [{ key: 'a', type: 'enum' }] }), /needs options/);
	assert.equal(getComponent('ok'), null);
});

test('the definition does not share state with the caller', () => {
	const defaults = { offset: [0, 0, 0] };
	const options = ['up', 'down'];
	registerComponent('hover', { attach, defaults, schema: [{ key: 'way', type: 'enum', options }] });
	defaults.offset[1] = 9;
	options.push('left');
	assert.equal(validateComponentData('hover', { way: 'left' }).ok, false);
	assert.deepEqual(getComponent('hover').defaults, { offset: [0, 0, 0] });
	validateComponentData('hover', {}).value.offset[1] = 9;
	assert.deepEqual(getComponent('hover').defaults, { offset: [0, 0, 0] });
});

test('validation fills defaults, drops unknown keys and lists every error', () => {
	assert.deepEqual(validateComponentData('spin', { speed: '3', extra: 1 }), { ok: true, value: { speed: 3, axis: 'y' } });
	assert.deepEqual(validateComponentData('spin'), { ok: true, value: { speed: 1, axis: 'y' } });
	assert.deepEqual(validateComponentData('spin', { speed: 99, axis: 'w' }), {
		ok: false,
		errors: ['speed must be at most 10', 'axis must be one of x, y, z'],
	});
	assert.deepEqual(validateComponentData('missing', {}), { ok: false, errors: ['no component named missing'] });
	for (const data of [null, [], 'x', 1]) assert.equal(validateComponentData('spin', data).ok, false);
});

test('every field type accepts and rejects the right values', () => {
	const cases = [
		[{ type: 'number' }, [0, -1.5, '2'], ['', 'x', NaN, Infinity, null, true, [1]]],
		[{ type: 'number', min: 0, max: 1 }, [0, 1], [-0.1, 1.1]],
		[{ type: 'integer' }, [3, '4'], [1.5, '1.5']],
		[{ type: 'boolean' }, [true, false], [0, 'true', null]],
		[{ type: 'string' }, ['', 'a'.repeat(200)], ['a'.repeat(201), 5, null]],
		[{ type: 'string', maxLength: 3 }, ['abc'], ['abcd']],
		[{ type: 'enum', options: ['a', 2] }, ['a', 2], ['b', '2', null]],
		[{ type: 'vec3' }, [[1, 2, 3]], [[1, 2], [1, 2, 3, 4], [1, 2, '3'], [1, 2, NaN], { x: 1, y: 2 }, 'abc', null]],
	];
	for (const [field, good, bad] of cases) {
		registerComponent('one', { attach, schema: [{ key: 'v', ...field }] });
		for (const v of good) assert.equal(validateComponentData('one', { v }).ok, true, `${field.type} ${JSON.stringify(v)}`);
		for (const v of bad) assert.equal(validateComponentData('one', { v }).ok, false, `${field.type} ${JSON.stringify(v)}`);
	}
	assert.deepEqual(validateComponentData('one', { v: new Vector3(1, 2, 3) }), { ok: true, value: { v: [1, 2, 3] } });
});

test('a vec3 array with holes is rejected', () => {
	registerComponent('one', { attach, schema: [{ key: 'v', type: 'vec3' }] });
	assert.equal(validateComponentData('one', { v: new Array(3) }).ok, false);
});

test('writes, reads and removes data without sharing it', () => {
	const object = new Object3D();
	object.userData.other = 1;
	const data = { speed: 2, nested: { a: 1 } };
	assert.equal(writeComponent(object, 'spin', data), object);
	data.nested.a = 9;
	assert.deepEqual(readComponent(object, 'spin'), { speed: 2, nested: { a: 1 } });
	const merged = componentData(object, 'spin');
	assert.deepEqual(merged, { speed: 2, axis: 'y', nested: { a: 1 } });
	merged.nested.a = 9;
	assert.equal(readComponent(object, 'spin').nested.a, 1);
	writeComponent(object, 'later', { any: 1 });
	assert.deepEqual(componentData(object, 'later'), { any: 1 });
	writeComponent(object, 'spin', null);
	writeComponent(object, 'later', null);
	assert.deepEqual(object.userData, { other: 1 });
	assert.equal(readComponent(object, 'spin'), null);
	assert.equal(componentData(object, 'spin'), null);
	assert.equal(readComponent(null, 'spin'), null);
	assert.throws(() => writeComponent(null, 'spin', {}), /needs an object/);
});

test('writing under a name that can never be registered throws', () => {
	const object = new Object3D();
	for (const name of ['__proto__', 'Bad Name', '']) {
		assert.throws(() => writeComponent(object, name, { a: 1 }), /invalid component name/);
	}
	assert.deepEqual(object.userData, {});
});

test('writing data that is not an object throws', () => {
	const object = new Object3D();
	for (const data of [5, 'fast', true, [1]]) assert.throws(() => writeComponent(object, 'spin', data), /must be an object/);
	assert.deepEqual(object.userData, {});
});

test('writing replaces a components value that is not an object', () => {
	const object = new Object3D();
	for (const components of ['abc', [{}], 5]) {
		object.userData.components = components;
		writeComponent(object, 'spin', {});
		assert.deepEqual(object.userData.components, { spin: {} });
	}
});

test('reading ignores inherited names and data that is not an object', () => {
	const object = new Object3D();
	object.userData.components = { spin: [1], glow: 5 };
	for (const name of ['spin', 'glow', '__proto__', 'constructor']) assert.equal(readComponent(object, name), null, name);
});

test('data survives scene.toJSON() and Object3D.clone()', () => {
	const scene = new Scene();
	const box = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
	box.name = 'box';
	writeComponent(box, 'spin', { speed: 2 });
	scene.add(box);
	const json = JSON.parse(JSON.stringify(scene.toJSON()));
	const loaded = new ObjectLoader().parse(json).getObjectByName('box');
	assert.deepEqual(readComponent(loaded, 'spin'), { speed: 2 });
	assert.deepEqual(componentData(loaded, 'spin'), { speed: 2, axis: 'y' });

	const copy = box.clone();
	writeComponent(copy, 'spin', { speed: 7 });
	assert.deepEqual(readComponent(box, 'spin'), { speed: 2 });
});

test('data survives a glTF export and import', async () => {
	const scene = new Scene();
	const group = new Group();
	group.name = 'lamp';
	writeComponent(group, 'spin', { speed: 2 });
	scene.add(group);
	const gltf = await new GLTFExporter().parseAsync(scene);
	const loaded = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '');
	assert.deepEqual(readComponent(loaded.scene.getObjectByName('lamp'), 'spin'), { speed: 2 });
});
