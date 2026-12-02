import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { computeRooms, validatePlan } from '../src/floorplan/plan.js';
import { ROLES, rolesNeeded } from '../src/homes/furnish-roles.js';
import { metricRooms } from '../src/homes/layout.js';
import { furnishHouse } from '../src/homes/furnish.js';

const home = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/home.json', import.meta.url), 'utf8'));
const plan = validatePlan(home.plan);
const rooms = computeRooms(plan);
const metric = metricRooms(plan, rooms);

/** A real three.js scene standing in for the downloaded glTF: a 1 m cube of arbitrary native scale. */
const scene = () => {
	const s = new THREE.Group();
	s.add(new THREE.Mesh(new THREE.BoxGeometry(3, 2, 1), new THREE.MeshStandardMaterial()));
	return s;
};

/** Furniture list with a unique URL per run so the module's model cache never leaks between tests. */
let run = 0;
const furniture = () => {
	run++;
	return home.furniture.map((f) => ({ ...f, url: `https://models.test/${run}/${f.role}.glb` }));
};

const inside = (x, z, poly) => {
	let c = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, zi] = poly[i], [xj, zj] = poly[j];
		if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
	}
	return c;
};

afterEach(() => vi.restoreAllMocks());

describe('two-bed-apartment furniture', () => {
	it('has a model for all 12 roles in ROLES and every role the plan needs', () => {
		const every = new Set(Object.values(ROLES).flat().map((s) => s.role));
		expect(every.size).toBe(12);
		const have = new Map(home.furniture.map((f) => [f.role, f]));
		for (const role of every) {
			expect(have.has(role), `${role} missing`).toBe(true);
			expect(have.get(role).url).toMatch(/^https:\/\/.+\.glb$/);
		}
		for (const spec of rolesNeeded(metric)) expect(have.has(spec.role)).toBe(true);
	});
});

describe('furnishHouse', () => {
	it('resolves each room role to its catalog model and keeps pieces in their room, clear of doors', async () => {
		const spy = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({ scene: scene() }));
		const res = await furnishHouse({ plan, rooms, built: null, furniture: furniture() });
		expect(res.placed).toBeGreaterThan(8);
		expect(res.skipped.filter((s) => /no model|failed to load/.test(s))).toEqual([]);
		expect(res.obstacles.length).toBe(res.placed);
		expect(spy.mock.calls.length).toBeLessThanOrEqual(12);
		for (const node of res.group.children) {
			const [roomName] = node.name.split(': ');
			const room = metric.find((r) => r.name === roomName);
			expect(room, node.name).toBeTruthy();
			expect(inside(node.position.x, node.position.z, room.polygon), `${node.name} centre outside`).toBe(true);
			for (const d of room.doors) expect(Math.hypot(node.position.x - d.x, node.position.z - d.z), `${node.name} on a door`).toBeGreaterThan(0.5);
		}
		const kitchen = res.group.children.find((n) => n.userData.role === 'counter-run');
		expect(kitchen).toBeTruthy();
		const targets = new Set();
		kitchen.traverse((o) => o.isMesh && targets.add(o.material.userData.target));
		expect([...targets].sort()).toEqual(['cabinets', 'counters', 'fixtures']);
	});

	it('fits a model of any native size to the real footprint of its piece', async () => {
		vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({ scene: scene() }));
		const res = await furnishHouse({ plan, rooms, built: null, furniture: furniture() });
		const sofa = res.group.children.find((n) => n.userData.role === 'sofa');
		const size = new THREE.Box3().setFromObject(sofa).getSize(new THREE.Vector3());
		expect(size.x * size.z).toBeLessThanOrEqual(2.0 * 0.9 + 0.01);
		expect(size.y).toBeGreaterThan(0.1);
		expect(new THREE.Box3().setFromObject(sofa).min.y).toBeCloseTo(0, 3);
	});

	it('starts every download before waiting on any of them', async () => {
		const pending = [];
		const spy = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(() => new Promise((resolve) => pending.push(() => resolve({ scene: scene() }))));
		const list = furniture();
		const job = furnishHouse({ plan, rooms, built: null, furniture: list });
		await new Promise((r) => setTimeout(r, 20));
		expect(spy.mock.calls.length).toBe(new Set(list.map((f) => f.url)).size);
		pending.forEach((fn) => fn());
		const res = await job;
		expect(res.placed).toBeGreaterThan(8);
	});

	it('one failed download skips only that role, and a later run retries it', async () => {
		const list = furniture();
		const bad = list.find((f) => f.role === 'sofa').url;
		let fail = true;
		const spy = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url) => {
			if (url === bad && fail) throw new Error('404');
			return { scene: scene() };
		});
		const res = await furnishHouse({ plan, rooms, built: null, furniture: list });
		expect(res.skipped.some((s) => /sofa model failed to load \(404\)/.test(s))).toBe(true);
		expect(res.group.children.some((n) => n.userData.role === 'sofa')).toBe(false);
		expect(res.group.children.some((n) => n.userData.role === 'bed')).toBe(true);
		expect(res.group.children.some((n) => n.userData.role === 'counter-run')).toBe(true);
		fail = false;
		const again = await furnishHouse({ plan, rooms, built: null, furniture: list });
		expect(again.group.children.some((n) => n.userData.role === 'sofa')).toBe(true);
		expect(spy.mock.calls.filter(([u]) => u === bad).length).toBeGreaterThan(1);
	});

	it('reports a role with no model and still places the rest', async () => {
		vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({ scene: scene() }));
		const list = furniture().filter((f) => f.role !== 'bed');
		const res = await furnishHouse({ plan, rooms, built: null, furniture: list });
		expect(res.skipped.some((s) => /bed has no model yet/.test(s))).toBe(true);
		expect(res.group.children.some((n) => n.userData.role === 'sofa')).toBe(true);
	});

	it('puts a tap on each bathroom sink', async () => {
		vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({ scene: scene() }));
		const res = await furnishHouse({ plan, rooms, built: null, furniture: furniture() });
		const sink = res.group.children.find((n) => n.userData.role === 'sink');
		expect(sink).toBeTruthy();
		expect(sink.children.some((c) => c.children.some((g) => g.name === 'Faucet'))).toBe(true);
	});

	it('marks only the pieces it builds itself as procedural, never the cached model clones', async () => {
		// /floor-plan-to-3d re-furnishes on every edit and disposes only procedural pieces; disposing a
		// clone would free geometry the loader cache still hands to the next layout.
		vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => ({ scene: scene() }));
		const res = await furnishHouse({ plan, rooms, built: null, furniture: furniture() });
		const procedural = new Set();
		res.group.traverse((o) => o.userData.procedural && procedural.add(o));
		const models = res.group.children.filter((n) => !procedural.has(n));
		expect(models.length).toBeGreaterThan(0);
		// Everything a cached model clone carries is shared with the cache: none of it may be marked.
		// A placed model is a wrapper whose first child is the clone (a sink's tap is added beside it).
		for (const node of models) node.children[0].traverse((o) => expect(o.userData.procedural).toBeFalsy());
		expect([...procedural].some((o) => o.userData.role === 'counter-run')).toBe(true);
		expect([...procedural].some((o) => o.name === 'Faucet')).toBe(true);
	});
});
