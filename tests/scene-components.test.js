/**
 * Shared scene-component registry and runtime (src/shared/scene-components/).
 *
 * Contract: components register by name with a schema, defaults and
 * attach/detach/update; data lives on object.userData.components as plain
 * JSON (survives a toJSON round trip); the runtime attaches every registered
 * component it finds, ticks update, detaches in reverse order on stop and
 * restores transforms; a failing component is reported, never fatal; shared
 * services tick once per frame and are disposed with the runtime.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { Scene, Mesh, BoxGeometry, MeshBasicMaterial, Group, ObjectLoader } from 'three';
import {
	registerComponent,
	unregisterComponent,
	getComponent,
	listComponents,
	validateComponentData,
	componentData,
	writeComponent,
	readComponent,
} from '../src/shared/scene-components/index.js';
import { createSceneRuntime, collectComponents } from '../src/shared/scene-components/runtime.js';

const log = [];

beforeEach(() => {
	log.length = 0;
	for (const c of listComponents()) if (c.name.startsWith('t')) unregisterComponent(c.name);
	registerComponent('tspin', {
		schema: [
			{ key: 'speed', type: 'number', min: 0, max: 10 },
			{ key: 'axis', type: 'enum', options: ['x', 'y', 'z'] },
		],
		defaults: { speed: 1, axis: 'y' },
		attach(object, data, ctx) {
			log.push(`attach:${object.name}:${data.speed}:${data.axis}`);
			const shared = ctx.services.get('counter') ?? ctx.services.set('counter', { n: 0, ticks: 0, disposed: false, update() { this.ticks++; }, dispose() { this.disposed = true; } }).get('counter');
			shared.n++;
			return { object, data };
		},
		detach(handle) {
			log.push(`detach:${handle.object.name}`);
		},
		update(handle, dt) {
			handle.object.rotation[handle.data.axis] += handle.data.speed * dt;
		},
	});
});

function box(name) {
	const m = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
	m.name = name;
	return m;
}

describe('registry', () => {
	it('registers, lists and looks up components', () => {
		expect(getComponent('tspin').defaults).toEqual({ speed: 1, axis: 'y' });
		expect(listComponents().some((c) => c.name === 'tspin')).toBe(true);
		expect(getComponent('nope')).toBeNull();
	});

	it('rejects bad names and missing attach', () => {
		expect(() => registerComponent('Bad Name', { attach() {} })).toThrow();
		expect(() => registerComponent('tok', {})).toThrow();
		expect(() => registerComponent('tok', { attach() {}, schema: [{ key: 'a', type: 'weird' }] })).toThrow();
	});

	it('validates data against the schema and fills defaults', () => {
		expect(validateComponentData('tspin', { speed: '3' })).toEqual({ ok: true, value: { speed: 3, axis: 'y' } });
		const bad = validateComponentData('tspin', { speed: 99, axis: 'w' });
		expect(bad.ok).toBe(false);
		expect(bad.errors).toHaveLength(2);
		expect(validateComponentData('missing', {}).ok).toBe(false);
	});

	it('stores data as plain JSON that survives a toJSON round trip', () => {
		const scene = new Scene();
		const a = box('a');
		scene.add(a);
		writeComponent(a, 'tspin', { speed: 2 });
		const copy = new ObjectLoader().parse(scene.toJSON());
		const a2 = copy.getObjectByName('a');
		expect(readComponent(a2, 'tspin')).toEqual({ speed: 2 });
		expect(componentData(a2, 'tspin')).toEqual({ speed: 2, axis: 'y' });
		writeComponent(a2, 'tspin', null);
		expect(a2.userData.components).toBeUndefined();
	});
});

describe('runtime', () => {
	it('attaches, updates, detaches in reverse and restores transforms', async () => {
		const scene = new Scene();
		const a = box('a');
		const g = new Group();
		const b = box('b');
		g.add(b);
		scene.add(a, g);
		writeComponent(a, 'tspin', { speed: 2 });
		writeComponent(b, 'tspin', { axis: 'x' });
		writeComponent(b, 'unregistered', { any: 1 });
		expect(collectComponents(scene)).toHaveLength(3);

		const rt = createSceneRuntime({ scene });
		await rt.start();
		expect(log).toEqual(['attach:a:2:y', 'attach:b:1:x']);
		expect(rt.services.get('counter').n).toBe(2);
		rt.update(0.5);
		expect(a.rotation.y).toBeCloseTo(1);
		expect(b.rotation.x).toBeCloseTo(0.5);
		expect(rt.services.get('counter').ticks).toBe(1); // services tick once per frame
		rt.stop();
		expect(log.slice(2)).toEqual(['detach:b', 'detach:a']);
		expect(a.rotation.y).toBeCloseTo(0);
		expect(b.rotation.x).toBeCloseTo(0);
		const counter = rt.services.get('counter');
		rt.dispose();
		expect(counter.disposed).toBe(true);
		await expect(rt.start()).rejects.toThrow(/disposed/);
	});

	it('reports a failing component and keeps the rest running', async () => {
		registerComponent('tboom', {
			attach() {
				throw new Error('kaboom');
			},
		});
		registerComponent('tlate', {
			async attach() {
				throw new Error('late kaboom');
			},
		});
		const scene = new Scene();
		const a = box('a');
		writeComponent(a, 'tboom', {});
		writeComponent(a, 'tlate', {});
		writeComponent(a, 'tspin', {});
		scene.add(a);
		const rt = createSceneRuntime({ scene });
		await rt.start();
		expect(rt.errors.map((e) => e.message).sort()).toEqual(['kaboom', 'late kaboom']);
		expect(rt.attached.map((x) => x.name)).toEqual(['tspin']);
		rt.update(1);
		expect(a.rotation.y).toBeCloseTo(1);
	});

	it('detaches an async attach that resolves after stop', async () => {
		let release;
		registerComponent('tslow', {
			attach: () => new Promise((r) => (release = r)),
			detach: (h) => log.push(`detach-slow:${h}`),
		});
		const scene = new Scene();
		const a = box('a');
		writeComponent(a, 'tslow', {});
		scene.add(a);
		const rt = createSceneRuntime({ scene });
		const started = rt.start();
		rt.stop();
		release('h1');
		await started;
		expect(log).toContain('detach-slow:h1');
		expect(rt.attached).toEqual([]);
	});
});
