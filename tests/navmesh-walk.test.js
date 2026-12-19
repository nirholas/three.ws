/**
 * /walk navigation (src/walk-navmesh.js) and the Grok walk tools
 * (src/voice/walk-tools.js).
 *
 * The bake test uses a real environment manifest (public/environments) and a
 * real Recast bake: a move from one side of the park to a point behind a
 * collider plans a path that never enters a collider. The navigator test
 * pins the statuses the control channel reports, and the tools test pins the
 * honesty rule: walk_to says "walking" at once and the arrival is reported
 * only when the walk really resolved.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	buildWalkNavScene,
	createWalkNavmeshCache,
	listWalkPlaces,
	resolveWalkPlace,
	WalkNavigator,
	planWalk,
} from '../src/walk-navmesh.js';
import { createWalkTools, walkSettledNote, WALK_TOOL_SCHEMAS } from '../src/voice/walk-tools.js';

const manifest = JSON.parse(readFileSync(new URL('../public/environments/index.json', import.meta.url), 'utf8'));
const envs = manifest.environments || manifest;
const gallery = envs.find((e) => e.name === 'gallery');

function obstaclesOf(env) {
	return (env.colliders || []).map((c) =>
		c.type === 'cylinder'
			? { type: 'cylinder', position: { x: c.x, y: c.halfHeight, z: c.z }, radius: c.radius, halfHeight: c.halfHeight }
			: { type: 'box', position: { x: c.x, y: c.hy, z: c.z }, halfExtents: { x: c.hx, y: c.hy, z: c.hz }, rotationY: c.rotationY || 0 },
	);
}

// True when (x, z) is inside a collider's footprint.
function insideCollider(p, o) {
	if (o.type === 'cylinder') return Math.hypot(p.x - o.position.x, p.z - o.position.z) < o.radius;
	const c = Math.cos(-o.rotationY);
	const s = Math.sin(-o.rotationY);
	const dx = p.x - o.position.x;
	const dz = p.z - o.position.z;
	const lx = dx * c - dz * s;
	const lz = dx * s + dz * c;
	return Math.abs(lx) < o.halfExtents.x && Math.abs(lz) < o.halfExtents.z;
}

function samples(path) {
	const out = [];
	for (let i = 1; i < path.length; i++) {
		const a = path[i - 1];
		const b = path[i];
		const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
		for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
	}
	return out;
}

let navmesh;
let obstacles;

beforeAll(async () => {
	obstacles = obstaclesOf(gallery);
	const cache = createWalkNavmeshCache();
	navmesh = await cache.prepare('gallery', { heightAt: () => 0, radius: 11.5, obstacles });
	expect(cache.get('gallery')).toBe(navmesh);
	expect(cache.prepare('gallery', {})).toBeInstanceOf(Promise); // cached, not rebaked
}, 120_000);

describe('walk environment bake', () => {
	it('bakes the gallery world from its colliders', () => {
		expect(navmesh).toBeTruthy();
		expect(navmesh.stats.navTriangles).toBeGreaterThan(10);
		expect(obstacles.length).toBeGreaterThan(5);
	});

	it('plans around every collider between two far points', () => {
		// Find a pair of points with a collider on the straight line between them.
		const blocked = obstacles.find((o) => Math.hypot(o.position.x, o.position.z) < 9);
		const dir = Math.atan2(blocked.position.z, blocked.position.x);
		const from = { x: blocked.position.x - Math.cos(dir) * 2.5, z: blocked.position.z - Math.sin(dir) * 2.5 };
		const to = { x: blocked.position.x + Math.cos(dir) * 2.5, z: blocked.position.z + Math.sin(dir) * 2.5 };
		const path = planWalk(navmesh, from, to);
		expect(Array.isArray(path)).toBe(true);
		for (const p of samples(path)) for (const o of obstacles) expect(insideCollider(p, o)).toBe(false);
	});

	it('builds the ground as an upward-facing disc', () => {
		const g = buildWalkNavScene({ heightAt: () => 0, radius: 5, obstacles: [] });
		const geom = g.children[0].geometry;
		geom.computeVertexNormals();
		const n = geom.attributes.normal;
		for (let i = 0; i < n.count; i++) if (n.getY(i) !== 0) expect(n.getY(i)).toBeGreaterThan(0.99);
	});
});

describe('places', () => {
	const landmarks = [
		{ name: 'the old shade tree', pos: [-4.15, 0, 4.167] },
		{ name: 'the far benches', pos: [2.6, 0, -1.6] },
	];

	it('lists landmarks and NPCs, and resolves loose names', () => {
		const places = listWalkPlaces({ landmarks, npcs: [{ x: 1, z: 1, label: 'Guide' }] });
		expect(places.map((p) => p.name)).toEqual(['the old shade tree', 'the far benches', 'Guide']);
		expect(resolveWalkPlace('walk to the shade tree', places).name).toBe('the old shade tree');
		expect(resolveWalkPlace('Old Shade Tree', places).name).toBe('the old shade tree');
		expect(resolveWalkPlace('benches', places).name).toBe('the far benches');
		expect(resolveWalkPlace('the guide', places).name).toBe('Guide');
		expect(resolveWalkPlace('the fountain', places)).toBeNull();
	});

	it('falls back to compass points from the avatar, never invented names', () => {
		const places = listWalkPlaces({ landmarks: [], npcs: [], avatar: { x: 9, z: 0 } });
		expect(places.map((p) => p.name)).toEqual(['5 metres north', '5 metres east', '5 metres south', '5 metres west']);
		const east = places[1];
		expect(Math.hypot(east.x, east.z)).toBeLessThanOrEqual(11.5 + 1e-9);
	});
});

describe('WalkNavigator', () => {
	const path = [
		{ x: 0, z: 0 },
		{ x: 2, z: 0 },
		{ x: 2, z: 3 },
	];

	it('hands out corners, arrives, and reports for the poll', async () => {
		const nav = new WalkNavigator();
		const done = nav.begin(path, { place: 'the far benches' });
		expect(nav.status).toBe('walking');
		expect(nav.current()).toEqual({ x: 2, z: 0 });
		expect(nav.remaining({ x: 0, z: 0 })).toBeCloseTo(5);
		expect(nav.report()).toMatchObject({ nav: 'walking', navSeq: '1', navPlace: 'the far benches', navX: '2.000', navZ: '3.000' });
		expect(nav.reached()).toEqual({ x: 2, z: 3 });
		expect(nav.reached()).toBeNull();
		await expect(done).resolves.toMatchObject({ status: 'arrived', place: 'the far benches' });
		expect(nav.report().nav).toBe('arrived');
	});

	it('rejects cancelled, replaced and stuck walks with their codes', async () => {
		const nav = new WalkNavigator({ stuckAfterS: 1 });
		const first = nav.begin(path);
		const second = nav.begin(path);
		await expect(first).rejects.toMatchObject({ code: 'cancelled', reason: 'replaced' });
		nav.cancel('input');
		await expect(second).rejects.toMatchObject({ code: 'cancelled', reason: 'input' });

		const third = nav.begin(path);
		for (let i = 0; i < 80; i++) nav.tick({ x: 0, z: 0 }, 1 / 60);
		await expect(third).rejects.toMatchObject({ code: 'stuck' });
		expect(nav.report()).toMatchObject({ nav: 'stuck', navReason: 'blocked' });

		nav.fail('unreachable', { place: 'the moon', reason: 'unknown_place' });
		expect(nav.report()).toMatchObject({ nav: 'unreachable', navPlace: 'the moon', navReason: 'unknown_place' });
	});
});

describe('Grok walk tools', () => {
	function harness() {
		const settled = [];
		let finish;
		const calls = [];
		const tools = createWalkTools({
			startWalk: async (args) => {
				calls.push(args);
				if (args.place === 'the moon') throw Object.assign(new Error('no'), { code: 'unreachable', reason: 'unknown_place' });
				if (args.x === 99) throw Object.assign(new Error('no'), { code: 'unreachable', reason: 'blocked' });
				return {
					place: args.place ? 'the old shade tree' : null,
					target: args.place ? { x: -4.15, z: 4.167 } : { x: args.x, z: args.z },
					path_m: 6.2,
					eta_s: 6,
					done: new Promise((res, rej) => (finish = { res, rej })),
				};
			},
			stopWalking: () => true,
			listPlaces: () => [
				{ name: 'the far benches', x: 2.6, z: -1.6, kind: 'landmark' },
				{ name: 'the old shade tree', x: -4.15, z: 4.167, kind: 'landmark' },
			],
			position: () => ({ x: 0, z: 0 }),
			worldName: () => 'park',
			onWalkSettled: (e) => settled.push(e),
		});
		return { tools, settled, calls, finish: () => finish };
	}

	it('exposes three documented-shape function tools', () => {
		expect(WALK_TOOL_SCHEMAS.map((t) => t.name)).toEqual(['walk_to', 'list_places', 'stop_walking']);
		for (const t of WALK_TOOL_SCHEMAS) {
			expect(t.type).toBe('function');
			expect(t.parameters.type).toBe('object');
		}
	});

	it('walk_to answers "walking" at once and reports arrival only when the walk resolves', async () => {
		const h = harness();
		const out = await h.tools.run('walk_to', { place: 'shade tree' });
		expect(out).toEqual({ status: 'walking', place: 'the old shade tree', target: { x: -4.15, z: 4.17 }, distance_m: 6.2, eta_s: 6 });
		expect(h.settled).toEqual([]); // nothing claimed yet
		h.finish().res({ status: 'arrived', distance_m: 6.4 });
		await new Promise((r) => setTimeout(r, 0));
		expect(h.settled).toEqual([{ ok: true, place: 'the old shade tree', target: { x: -4.15, z: 4.167 }, distance_m: 6.4 }]);
		expect(walkSettledNote(h.settled[0])).toMatch(/arrived after 6.4 metres/);
	});

	it('reports unknown places, unreachable points, bad arguments and cancelled walks honestly', async () => {
		const h = harness();
		const unknown = await h.tools.run('walk_to', { place: 'the moon' });
		expect(unknown.status).toBe('unknown_place');
		expect(unknown.places).toEqual(['the far benches', 'the old shade tree']);
		expect((await h.tools.run('walk_to', { x: 99, z: 0 })).status).toBe('unreachable');
		expect((await h.tools.run('walk_to', {})).error).toMatch(/place name/);

		await h.tools.run('walk_to', { x: 1, z: 2 });
		h.finish().rej(Object.assign(new Error('x'), { code: 'cancelled', reason: 'input' }));
		await new Promise((r) => setTimeout(r, 0));
		expect(h.settled.at(-1)).toMatchObject({ ok: false, code: 'cancelled' });
		expect(walkSettledNote(h.settled.at(-1))).toMatch(/Do not say it arrived/);

		await h.tools.run('walk_to', { x: 1, z: 2 });
		h.finish().rej(Object.assign(new Error('x'), { code: 'cancelled', reason: 'replaced' }));
		await new Promise((r) => setTimeout(r, 0));
		expect(h.settled).toHaveLength(1); // a replaced walk says nothing
	});

	it('lists places by distance and stops', async () => {
		const h = harness();
		const out = await h.tools.run('list_places', {});
		expect(out.world).toBe('park');
		expect(out.places.map((p) => p.name)).toEqual(['the far benches', 'the old shade tree']);
		expect(await h.tools.run('stop_walking', {})).toEqual({ stopped: true });
		expect((await h.tools.run('fly', {})).error).toMatch(/Unknown tool/);
	});
});
