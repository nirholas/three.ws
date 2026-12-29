import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ENV, Heightfield, IMPOSTOR_FRAMES, Scatter, TerrainMesh, bakeImpostor, buildParts, buildTransientParts, crossedQuadsGroup, disposeTransient, isGroundCover, measureParts, renderThumbnail, trimCache } from '../src/index.js';
import { InstanceStore, STRIDE } from '../src/scatter.js';
import { byId, fakeRenderer, installCanvas, meanColor } from './helpers.js';

after(installCanvas());

const ray = (from, to) => new THREE.Ray(new THREE.Vector3(...from), new THREE.Vector3(...to).normalize());
const entry = (id, extra = {}) => ({ id, name: id, params: byId(id).params, seed: 's', ...extra });

// ── Terrain ──────────────────────────────────────────────────────────────────

test('a ray from above lands on the terrain, and the heightmap spans 16 bits', () => {
	const f = new Heightfield(40, 32);
	f.generate({ seed: 't', amplitude: 5, scale: 20 });
	const hit = f.raycast(ray([3, 50, -4], [0, -1, 0]));
	assert.ok(Math.abs(hit.y - f.heightAt(3, -4)) < 1e-3);
	const slanted = f.raycast(ray([-60, 40, 10], [1, -0.7, -0.1]));
	assert.ok(Math.abs(slanted.y - f.heightAt(slanted.x, slanted.z)) < 1e-3);
	const { bytes, min, max } = f.toRaw16();
	assert.equal(bytes.length, 33 * 33 * 2);
	const view = new DataView(bytes.buffer);
	const values = Array.from(f.heights, (_, i) => view.getUint16(i * 2, true));
	assert.equal(Math.min(...values), 0);
	assert.equal(Math.max(...values), 65535);
	assert.ok(max > min);
});

test('a ray that enters below the surface, misses or points away hits nothing', () => {
	const f = new Heightfield(40, 32);
	for (const [from, to] of [
		[[-100, -5, 0], [1, 0, 0]],
		[[0, 5, 0], [0, 1, 0]],
		[[-100, 5, 90], [1, -0.05, 0]],
		[[100, 5, 0], [1, -0.05, 0]],
	]) assert.equal(f.raycast(ray(from, to)), null);
	assert.equal(f.raycast(ray([0, 100, 0], [0, -1, 0]), 50), null, 'beyond maxDist');
});

test('sculpting raises the centre more than the rim; a brush without a radius does nothing', () => {
	const f = new Heightfield(40, 32);
	f.sculpt('raise', 0, 0, 6, 1);
	assert.ok(f.heightAt(0, 0) > f.heightAt(5, 0));
	assert.equal(f.heightAt(10, 10), 0);
	const before = f.heights.slice();
	for (const radius of [0, -1, NaN]) assert.equal(f.sculpt('raise', 0, 0, radius, 1), null);
	assert.deepEqual(f.heights, before);
});

test('a heightfield refuses sizes and heights that do not fit', () => {
	for (const args of [[0], [-1], [NaN], [Infinity], [10, 0], [10, 1.5], [10, 1e6], [10, 2, new Float32Array(4)]]) assert.throws(() => new Heightfield(...args), RangeError);
	assert.equal(new Heightfield(10, 1, new Float32Array([1, 2, 3, 4])).heightAt(-5, -5), 1);
});

test('any number is its own terrain seed, and slopes keep their angle at the edge', () => {
	const hills = [0, 1, 0.5, '0.25'].map((seed) => {
		const f = new Heightfield(40, 8);
		f.generate({ seed });
		return f.heights.join();
	});
	assert.equal(new Set(hills).size, 4);
	const f = new Heightfield(10, 10);
	f.heights.forEach((_, i) => (f.heights[i] = i % f.n));
	for (const x of [-5, -4.7, 0, 4.5, 5]) for (const z of [-5, 0, 5]) assert.ok(Math.abs(f.slopeAt(x, z) - 45) < 1e-3, `${f.slopeAt(x, z)} degrees at ${x}, ${z}`);
	assert.equal(f.slopeAt(100, 100), 0, 'level outside the field');
});

test('the terrain mesh follows the field, row 0 at -Z', () => {
	const f = new Heightfield(10, 2);
	f.heights[1] = 4;
	const { mesh } = new TerrainMesh(f);
	const p = mesh.geometry.attributes.position;
	assert.deepEqual([p.getX(1), p.getY(1), p.getZ(1)].map((v) => Math.round(v * 1e6) / 1e6), [0, 4, -5]);
});

// ── Parts ────────────────────────────────────────────────────────────────────

test('transient parts share nothing with the cache; unknown kinds are refused', () => {
	const e = entry('pebble');
	const [a, b] = [buildTransientParts(e), buildTransientParts(e)];
	assert.notEqual(a[0].material, b[0].material);
	let freed = 0;
	a[0].material.map.addEventListener('dispose', () => freed++);
	disposeTransient(a);
	assert.equal(freed, 1);
	assert.throws(() => buildParts({ params: { kind: 'castle' }, seed: 's' }), /Unknown kind/);
});

test('materials are made only for parts that exist, and freed when asked', () => {
	trimCache(new Set(), 0);
	const parts = buildParts(entry('meadow-grass'));
	assert.deepEqual(parts.map((p) => p.name), ['blades']);
	let freed = 0;
	const [leafy, bare] = [buildParts(entry('hazel')), buildParts(entry('hazel'), { season: 'winter' })];
	const leaf = leafy.find((p) => p.name === 'leaves').material;
	const bark = leafy.find((p) => p.name === 'bark').material;
	assert.equal(bare.find((p) => p.name === 'bark').material, bark);
	for (const m of [leaf, bark]) m.addEventListener('dispose', () => freed++);
	leaf.map.addEventListener('dispose', () => freed++);
	trimCache(new Set([bark]), 0);
	assert.equal(freed, 2, 'the leaf material and its texture, not the bark in use');
	// Grass without heads must not have added a head material to the cache.
	trimCache(new Set(), 0);
	buildParts(entry('meadow-grass'));
	let made = 0;
	trimCache({ has: () => (made++, true) }, 0);
	assert.equal(made, 1);
});

test('only plants that drop their leaves turn in autumn', () => {
	const leaf = (id, season) => meanColor(buildParts(entry(id), { season }).find((p) => p.name === 'leaves' || p.name === 'fronds').material.map);
	for (const id of ['spruce', 'boxwood', 'coconut']) {
		const [r, g] = leaf(id, 'autumn');
		assert.ok(g > r, `${id} is green: ${r}, ${g}`);
		assert.deepEqual(leaf(id, 'autumn'), leaf(id, 'summer'));
	}
	for (const id of ['oak', 'larch']) {
		const [r, g] = leaf(id, 'autumn');
		assert.ok(r > g * 1.2, `${id} has turned: ${r}, ${g}`);
	}
});

test('two pictures give two leaf materials, the same picture one', () => {
	const picture = () => {
		const c = document.createElement('canvas');
		c.width = c.height = 8;
		c.getContext('2d').fillRect(0, 0, 8, 8);
		return c;
	};
	const [a, b] = [picture(), picture()];
	const leaf = (image) => buildParts(entry('hazel'), { image }).find((p) => p.name === 'leaves').material;
	assert.equal(leaf(a), leaf(a));
	assert.notEqual(leaf(a), leaf(b));
	assert.notEqual(leaf(a), leaf(null));
});

// ── Impostors ────────────────────────────────────────────────────────────────

test('a bake turns wind, snow, light through leaves and tone mapping off and puts everything back, also after an error', () => {
	const parts = buildParts(entry('boxwood'));
	const m = measureParts(parts);
	const seen = [];
	const renderer = fakeRenderer({ onRender: () => seen.push([ENV.uSnow.value, ENV.uWindStrength.value, ENV.uTranslucency.value, renderer.toneMapping]) });
	const wind = ENV.uWindStrength.value;
	const translucency = ENV.uTranslucency.value;
	assert.ok(translucency > 0);
	ENV.uSnow.value = 0.8;
	const check = () => {
		assert.equal(ENV.uSnow.value, 0.8);
		assert.equal(ENV.uWindStrength.value, wind);
		assert.equal(ENV.uTranslucency.value, translucency);
		assert.equal(renderer.toneMapping, THREE.ACESFilmicToneMapping);
		assert.equal(renderer.state.target, null);
		assert.equal(renderer.state.alpha, 0.5);
		assert.equal(renderer.state.color.getHex(), 0x123456);
	};
	try {
		const bake = bakeImpostor(renderer, parts, m, { size: 32 });
		assert.deepEqual(seen, Array(IMPOSTOR_FRAMES).fill([0, 0, 0, THREE.NoToneMapping]));
		assert.equal(bake.texture.image.width, 32 * IMPOSTOR_FRAMES);
		check();
		renderer.render = () => {
			throw new Error('lost context');
		};
		assert.throws(() => bakeImpostor(renderer, parts, m, { size: 32 }), /lost context/);
		check();
	} finally {
		ENV.uSnow.value = 0;
	}
	assert.throws(() => bakeImpostor(fakeRenderer({ maxTextureSize: 1024 }), parts, m, { size: 256 }), /allows 1024/);
	assert.throws(() => bakeImpostor(fakeRenderer(), parts, m, { frames: 0 }), RangeError);
});

test('half-covered edge texels get the full colour, in billboards and thumbnails', async () => {
	const parts = buildParts(entry('boxwood'));
	const m = measureParts(parts);
	// What antialiasing leaves of the second colour on a transparent black ground.
	const [edge, solid] = [[20, 40, 10, 128], [40, 80, 20, 255]].map((pixel) => fakeRenderer({ pixel }));
	const near = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 1), `${a} is not ${b}`);
	const texel = (renderer) => [...bakeImpostor(renderer, parts, m, { size: 16 }).pixels.subarray(0, 4)];
	near(texel(edge).slice(0, 3), texel(solid).slice(0, 3));
	assert.equal(texel(edge)[3], 128);
	const thumbnail = async (renderer) => {
		const url = renderThumbnail(renderer, parts, m, 16);
		assert.match(url, /^data:image\/png;base64,/);
		const ctx = createCanvas(16, 16).getContext('2d');
		ctx.drawImage(await loadImage(url), 0, 0);
		return [...ctx.getImageData(8, 8, 1, 1).data];
	};
	const full = await thumbnail(solid);
	assert.ok(full[1] > full[0] && full[0] > full[2] && full[3] === 255, String(full));
	near((await thumbnail(edge)).slice(0, 3), full.slice(0, 3));
});

test('crossed quads show whole frames, each facing the way it was baked from', () => {
	const parts = buildParts(entry('boxwood'));
	for (const frames of [4, 6, 8]) {
		const bake = bakeImpostor(fakeRenderer(), parts, measureParts(parts), { size: 16, frames });
		for (const quad of crossedQuadsGroup(bake, 'x').children) {
			const u = quad.geometry.attributes.uv;
			const frame = Math.min(u.getX(0), u.getX(1)) * frames;
			assert.ok(Math.abs(frame - Math.round(frame)) < 1e-6, `${frames} frames: quad starts inside frame ${frame}`);
			quad.updateMatrixWorld();
			const facing = new THREE.Vector3(0, 0, 1).transformDirection(quad.matrixWorld);
			const a = (Math.round(frame) / frames) * Math.PI * 2;
			assert.ok(facing.distanceTo(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))) < 1e-6);
		}
	}
	const flat = bakeImpostor(fakeRenderer(), parts, measureParts(parts), { size: 16, frames: 2 });
	assert.throws(() => crossedQuadsGroup(flat, 'x'), RangeError, 'both would be in one plane');
});

// ── Scatter ──────────────────────────────────────────────────────────────────

function world(ids, options = {}) {
	const field = new Heightfield(200, 64);
	const scatter = new Scatter({ renderer: fakeRenderer(), field, ...options });
	for (const id of ids) scatter.ensurePlant(entry(id));
	return { field, scatter };
}

/** [x, z, reach, id] of every instance. */
function instances(scatter) {
	return [...scatter.plants.values()].flatMap((rt) => Array.from({ length: rt.store.count }, (_, i) => rt.store.data.subarray(i * STRIDE, (i + 1) * STRIDE)).map((d) => [d[0], d[2], rt.m.radius * d[4], rt.id]));
}

test('painting repeats for a seed and stays in the disk, off steep and high ground', () => {
	const paint = (seed) => {
		const { scatter } = world(['boxwood'], { seed });
		assert.ok(scatter.paint(10, 5, { plantIds: ['boxwood'], radius: 8 }) > 5);
		return instances(scatter);
	};
	assert.deepEqual(paint('a'), paint('a'));
	assert.notDeepEqual(paint('a'), paint('b'));
	assert.notDeepEqual(paint(0.1), paint(0.2));
	for (const [x, z] of paint('a')) assert.ok(Math.hypot(x - 10, z - 5) <= 8.0001);
	const { scatter, field } = world(['boxwood']);
	assert.equal(scatter.paint(0, 0, { plantIds: ['boxwood'], heightMin: 1 }), 0);
	assert.equal(scatter.paint(0, 0, { plantIds: ['unknown'] }), 0);
	field.heights.forEach((_, i) => (field.heights[i] = (i % field.n) * 10));
	assert.equal(scatter.paint(0, 0, { plantIds: ['boxwood'], heightMax: 1e4 }), 0);
});

test('small plants keep their distance from large ones already there', () => {
	const { scatter } = world(['oak', 'boxwood']);
	scatter.place(0, 0, 'oak');
	for (let i = 0; i < 30; i++) scatter.paint(0, 0, { plantIds: ['boxwood'], radius: 12, density: 1, flow: 1, spacing: 1 });
	const all = instances(scatter);
	const [ox, oz, reach] = all.find((i) => i[3] === 'oak');
	const small = all.filter((i) => i[3] === 'boxwood');
	assert.ok(small.length > 10);
	for (const [x, z, r] of small) assert.ok(Math.hypot(x - ox, z - oz) >= (reach + r) / 2 - 1e-3, `a boxwood ${Math.hypot(x - ox, z - oz)} m from an oak of ${reach} m`);
});

test('a huge brush finishes quickly and adds at most 400', () => {
	const { scatter } = world(['boxwood']);
	const start = performance.now();
	for (const radius of [1e9, Infinity, NaN, -5]) assert.ok(scatter.paint(0, 0, { plantIds: ['boxwood'], radius }) <= 400);
	assert.ok(performance.now() - start < 5000);
});

test('each level of detail gets the instances at its distance, and only those in view', () => {
	const { scatter } = world(['oak']);
	scatter.layers.push({ id: 1, name: 'hidden', visible: false });
	const rt = scatter.plants.get('oak');
	for (const z of [-20, -60, -95]) scatter.place(0, z, 'oak');
	scatter.place(0, 60, 'oak'); // behind the camera
	scatter.activeLayer = 1;
	scatter.place(0, -25, 'oak');
	// A camera inside a moved group: only its world position counts.
	const rig = new THREE.Group();
	rig.position.set(0, 2, 10);
	const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
	rig.add(camera);
	scatter.update(camera);
	assert.deepEqual([rt.buckets.near.count, rt.buckets.mid.count, rt.buckets.far.count], [1, 1, 1]);
	assert.equal(scatter.stats.drawn, 3);
	assert.equal(scatter.stats.instances, 5);
	assert.equal(rt.buckets.near.meshes[0].count, 1);
	const [x, y, z, yaw, scale] = rt.store.data;
	const want = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(scale, scale, scale)).setPosition(x, y, z);
	assert.equal(z, -20);
	want.elements.forEach((v, i) => assert.ok(Math.abs(v - rt.buckets.near.attr.array[i]) < 1e-6, `matrix element ${i}`));
});

test('an instance is not culled while any corner of it is in view', () => {
	const { scatter } = world(['oak']);
	scatter.place(0, 0, 'oak');
	const rt = scatter.plants.get('oak');
	const yaw = rt.store.data[3];
	const { min, max } = rt.m.box;
	// Look straight at the top corner of the rotated bounding box through a very narrow lens.
	const corner = new THREE.Vector3(max.x, max.y, min.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
	const camera = new THREE.PerspectiveCamera(0.5, 1, 0.01, 500);
	camera.position.copy(corner).multiplyScalar(1).add(new THREE.Vector3(corner.z, 0, -corner.x).setLength(15));
	camera.lookAt(corner);
	scatter.update(camera);
	assert.equal(scatter.stats.drawn, 1);
});

test('regrowing a plant frees its old impostor and geometry and keeps its instances', () => {
	const { scatter } = world(['boxwood']);
	scatter.paint(0, 0, { plantIds: ['boxwood'] });
	const rt = scatter.plants.get('boxwood');
	const count = rt.store.count;
	const freed = [];
	const watch = () => {
		rt.bake.texture.addEventListener('dispose', () => freed.push('bake'));
		rt.lod0[0].geometry.addEventListener('dispose', () => freed.push('geometry'));
	};
	watch();
	scatter.rebuildPlant(entry('boxwood', { seed: 'new' }));
	assert.deepEqual(freed.splice(0).sort(), ['bake', 'geometry']);
	watch();
	scatter.setSeason('autumn');
	assert.deepEqual(freed.splice(0).sort(), ['bake', 'geometry']);
	assert.equal(rt.store.count, count);
	watch();
	scatter.dispose();
	assert.deepEqual(freed.sort(), ['bake', 'geometry']);
	assert.equal(scatter.group.children.length, 0);
});

test('after an error while regrowing, the old plant stays and everything still works', () => {
	const { scatter } = world(['hazel', 'boxwood']);
	scatter.place(0, 0, 'hazel');
	const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
	camera.position.set(0, 2, 20);
	const [hazel, boxwood] = ['hazel', 'boxwood'].map((id) => scatter.plants.get(id));
	const old = hazel.lod0;
	const tooMany = entry('hazel', { params: { ...byId('hazel').params, branches: [1e6, 1e6, 1e6] } });
	assert.throws(() => scatter.rebuildPlant(tooMany), RangeError);
	assert.ok(hazel.lod0 === old);
	const { render } = scatter.renderer;
	scatter.renderer.render = () => {
		throw new Error('lost context');
	};
	assert.throws(() => scatter.setSeason('autumn'), /lost context/);
	assert.ok(hazel.lod0 === old);
	scatter.update(camera);
	assert.equal(scatter.stats.drawn, 1);
	scatter.renderer.render = render;
	const before = boxwood.lod0;
	scatter.setSeason('autumn');
	assert.ok(hazel.lod0 !== old && boxwood.lod0 !== before);
	scatter.update(camera);
	assert.equal(scatter.stats.drawn, 1);
});

test('a plant keeps its own picture when it is regrown', () => {
	const picture = (color) => {
		const c = document.createElement('canvas');
		c.width = c.height = 16;
		const ctx = c.getContext('2d');
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, 16, 16);
		return c;
	};
	const { scatter } = world([]);
	const rt = scatter.ensurePlant(entry('hazel'), { image: picture('#ff00ff') });
	const leaves = () => meanColor(rt.lod0.find((p) => p.name === 'leaves').material.map).map(Math.round).join();
	assert.equal(leaves(), '255,0,255');
	scatter.setSeason('spring');
	assert.equal(leaves(), '255,0,255');
	scatter.rebuildPlant(entry('hazel', { seed: 'new' }));
	assert.equal(leaves(), '255,0,255');
	scatter.setSeason('summer', () => ({ image: picture('#0000ff') }));
	assert.equal(leaves(), '0,0,255');
});

test('erase, layers, snapping and snapshots', () => {
	const { scatter, field } = world(['boxwood', 'pebble']);
	scatter.place(0, 0, 'boxwood');
	scatter.place(1, 0, 'pebble');
	scatter.place(50, 0, 'pebble');
	const snap = scatter.snapshot();
	assert.equal(scatter.erase(0, 0, 5, { plantIds: ['pebble'] }), 1);
	assert.equal(scatter.erase(0, 0, 5, { all: true }), 1);
	assert.equal(scatter.totalInstances(), 1);
	scatter.restore(snap);
	assert.equal(scatter.totalInstances(), 3);
	field.heights.fill(7);
	scatter.snapToTerrain(0, 0, 5);
	assert.equal(scatter.plants.get('boxwood').store.data[1], 7);
	scatter.clearLayer(0);
	assert.equal(scatter.totalInstances(), 0);
	assert.equal(scatter.place(1e4, 0, 'pebble'), false, 'outside the field');
});

test('an instance store grows from any size and removes by swapping', () => {
	const store = new InstanceStore(0);
	for (let i = 0; i < 100; i++) store.add(i, 0, 0, 0, 1, i % 3);
	assert.equal(store.count, 100);
	store.removeAt(0);
	assert.equal(store.data[0], 99);
	assert.equal(store.count, 99);
});

test('ground cover has no impostor', () => {
	const { scatter } = world(['poppy', 'oak']);
	assert.ok(isGroundCover('flower'));
	assert.equal(scatter.plants.get('poppy').bake, null);
	assert.ok(scatter.plants.get('oak').bake);
});
