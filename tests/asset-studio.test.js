// Asset Studio: the pure generators behind /asset-studio. Geometry is built in
// node with three.js (no canvas), so these pin determinism, LOD reduction,
// the wind attribute contract and the species catalog against its schemas.

import { describe, it, expect, vi } from 'vitest';
import { createRng, hashSeed } from '../src/asset-studio/rng.js';
import { leafOutline, outlineBounds, LEAF_PROFILES } from '../src/asset-studio/leaf-shapes.js';
import { buildTree, growSkeleton, crownEnvelope } from '../src/asset-studio/grow-tree.js';
import { buildGrass, buildFlower, buildFern, buildMushroom, buildCactus, buildSucculent, buildRock } from '../src/asset-studio/grow-herb.js';
import { SPECIES, SCHEMAS, CATEGORIES, getParam, setParam } from '../src/asset-studio/species.js';
import { createTileNoise } from '../src/asset-studio/noise.js';

const byId = (id) => SPECIES.find((s) => s.id === id);

describe('rng', () => {
	it('is deterministic per seed and differs across seeds', () => {
		const a = createRng('oak:1');
		const b = createRng('oak:1');
		const c = createRng('oak:2');
		const seqA = [a.next(), a.next(), a.next()];
		expect([b.next(), b.next(), b.next()]).toEqual(seqA);
		expect(c.next()).not.toBe(seqA[0]);
	});
	it('hashes strings and passes numbers through as uint32', () => {
		expect(hashSeed(42)).toBe(42);
		expect(hashSeed('a')).toBe(hashSeed('a'));
		expect(hashSeed('a')).not.toBe(hashSeed('b'));
	});
});

describe('tile noise', () => {
	it('wraps exactly at its period, so bark tiles without a seam', () => {
		const t = createTileNoise('bark');
		for (const [x, y] of [
			[0.3, 0.7],
			[2.9, 1.1],
		]) {
			expect(t(x + 8, y, 8, 4)).toBeCloseTo(t(x, y, 8, 4), 10);
			expect(t(x, y + 4, 8, 4)).toBeCloseTo(t(x, y, 8, 4), 10);
		}
	});
});

describe('leaf outlines', () => {
	it('every profile stays inside the unit leaf frame', () => {
		for (const { id } of LEAF_PROFILES) {
			const b = outlineBounds(leafOutline(id, 48));
			expect(b.minY, id).toBeGreaterThanOrEqual(-0.01);
			expect(b.maxY, id).toBeLessThanOrEqual(1.01);
			expect(b.minX, id).toBeGreaterThanOrEqual(-0.6);
			expect(b.maxX, id).toBeLessThanOrEqual(0.6);
			expect(b.maxX - b.minX, id).toBeGreaterThan(0.02);
		}
	});
});

describe('crown envelope', () => {
	it('stays within (0, 1] for every shape', () => {
		for (const shape of ['spherical', 'conical', 'hemispherical', 'cylindrical', 'tapered', 'flame', 'inverse', 'umbrella']) {
			for (let h = 0; h <= 1; h += 0.05) {
				const v = crownEnvelope(shape, h);
				expect(v, `${shape}@${h}`).toBeGreaterThan(0);
				expect(v, `${shape}@${h}`).toBeLessThanOrEqual(1.0001);
			}
		}
	});
});

describe('trees', () => {
	const oak = byId('oak').params;

	it('grows the same tree from the same seed', () => {
		const a = buildTree(oak, 'seed-1');
		const b = buildTree(oak, 'seed-1');
		expect(Array.from(a.bark.attributes.position.array.slice(0, 300))).toEqual(Array.from(b.bark.attributes.position.array.slice(0, 300)));
		expect(a.leaves.attributes.position.count).toBe(b.leaves.attributes.position.count);
	});

	it('reaches roughly its configured height', () => {
		const g = buildTree(oak, 'h');
		g.bark.computeBoundingBox();
		expect(g.bark.boundingBox.max.y).toBeGreaterThan(oak.height * 0.6);
		expect(g.bark.boundingBox.max.y).toBeLessThan(oak.height * 1.6);
	});

	it('the low LOD keeps the same main branches but costs far less', () => {
		const full = growSkeleton(oak, 'lod', 1);
		const low = growSkeleton(oak, 'lod', 0.5);
		const mains = (s) => s.filter((b) => b.level === 1).map((b) => b.pts[0].toArray().map((v) => v.toFixed(4)).join(','));
		expect(mains(low)).toEqual(mains(full));
		const a = buildTree(oak, 'lod', { detail: 1 });
		const b = buildTree(oak, 'lod', { detail: 0.5 });
		const tris = (g) => (g.bark.index.count + g.leaves.index.count) / 3;
		expect(tris(b)).toBeLessThan(tris(a) * 0.6);
	});

	it('carries the aWind contract: sway grows with height, leaves flutter, wood does not', () => {
		const g = buildTree(oak, 'w');
		const pos = g.bark.attributes.position;
		const wind = g.bark.attributes.aWind;
		let low = 0;
		let high = 0;
		for (let i = 0; i < pos.count; i++) {
			if (pos.getY(i) < 1) low = Math.max(low, wind.getX(i));
			if (pos.getY(i) > oak.height * 0.7) high = Math.max(high, wind.getX(i));
			expect(wind.getW(i)).toBe(0);
		}
		expect(high).toBeGreaterThan(low);
		const lw = g.leaves.attributes.aWind;
		for (let i = 0; i < lw.count; i += 7) expect(lw.getW(i)).toBe(1);
	});

	it('drops deciduous leaves in winter and keeps conifer needles', () => {
		expect(buildTree(oak, 'x', { season: 'winter' }).leaves).toBeNull();
		expect(buildTree(byId('spruce').params, 'x', { season: 'winter' }).leaves).not.toBeNull();
	});

	it('grows bushes from several stems and palms with fronds', () => {
		const bush = buildTree(byId('boxwood').params, 'b');
		expect(bush.branchCount).toBeGreaterThan(byId('boxwood').params.stems);
		const palm = buildTree(byId('coconut').params, 'p');
		expect(palm.fronds.attributes.position.count).toBeGreaterThan(0);
		expect(palm.leaves).toBeNull();
	});
});

describe('ground plants and props', () => {
	it('builds every herb kind with indexed geometry and aWind', () => {
		const builds = [
			buildGrass(byId('wheat').params, 's').blades,
			buildGrass(byId('wheat').params, 's').heads,
			buildFlower(byId('poppy').params, 's').petals,
			buildFlower(byId('lavender').params, 's').petals,
			buildFern(byId('bracken').params, 's').fronds,
			buildMushroom(byId('fly-agaric').params, 's').caps,
			buildCactus(byId('saguaro').params, 's').body,
			buildCactus(byId('prickly-pear').params, 's').body,
			buildCactus(byId('barrel').params, 's').body,
			buildSucculent(byId('agave').params, 's').leaves,
			buildRock(byId('boulder').params, 's').rock,
		];
		for (const g of builds) {
			expect(g).toBeTruthy();
			expect(g.attributes.position.count).toBeGreaterThan(3);
			expect(g.attributes.aWind.itemSize).toBe(4);
			const arr = g.attributes.position.array;
			for (let i = 0; i < arr.length; i++) expect(Number.isFinite(arr[i])).toBe(true);
		}
	});

	it('rocks build without three.js warnings (the icosahedron is already non-indexed)', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			buildRock(byId('boulder').params, 'quiet');
			expect(warn).not.toHaveBeenCalled();
		} finally {
			warn.mockRestore();
		}
	});

	it('grass blades sit on the ground and colour from root to tip', () => {
		const g = buildGrass(byId('meadow-grass').params, 'g').blades;
		g.computeBoundingBox();
		expect(g.boundingBox.min.y).toBeGreaterThanOrEqual(-0.001);
		expect(g.attributes.color).toBeTruthy();
	});
});

describe('species catalog', () => {
	it('has unique ids, a known category, and a value for every control its schema shows', () => {
		const ids = new Set();
		const cats = new Set(CATEGORIES.map((c) => c.id));
		for (const sp of SPECIES) {
			expect(ids.has(sp.id), sp.id).toBe(false);
			ids.add(sp.id);
			expect(cats.has(sp.category), sp.id).toBe(true);
			const schema = SCHEMAS[sp.params.kind];
			expect(schema, sp.id).toBeTruthy();
			for (const ctrl of schema) {
				const v = getParam(sp.params, ctrl.key);
				expect(v, `${sp.id}.${ctrl.key}`).not.toBeUndefined();
			}
		}
		expect(SPECIES.length).toBeGreaterThanOrEqual(50);
	});

	it('setParam writes dotted keys without mutating the source', () => {
		const p = byId('oak').params;
		const next = setParam(p, 'branches.1', 9);
		expect(next.branches[1]).toBe(9);
		expect(p.branches[1]).not.toBe(9);
	});
});

// ── Asset Studio workspaces beyond plants ────────────────────────────────────

import * as THREE from 'three';
import { MATERIAL_FAMILIES, generatePbr, seamlessFromPixels } from '../src/asset-studio/pbr.js';
import { buildBuilding, BUILDING_PRESETS } from '../src/asset-studio/building.js';
import { Heightfield } from '../src/asset-studio/terrain.js';
import { encodeProject, decodeProject } from '../src/asset-studio/store.js';
import { simplifyGeometry, toFloatAttributes, triangleCount } from '../src/asset-studio/modelops.js';
import { directionLabel } from '../src/asset-studio/ws-sprites.js';

/** Mean absolute difference between two pixel columns of a map. */
function columnDiff(bytes, size, xa, xb) {
	let sum = 0;
	for (let y = 0; y < size; y++) sum += Math.abs(bytes[(y * size + xa) * 4] - bytes[(y * size + xb) * 4]);
	return sum / size;
}

describe('PBR materials', () => {
	it('every family yields five full-size maps that tile without a seam', () => {
		const size = 64;
		for (const fam of MATERIAL_FAMILIES) {
			const maps = generatePbr(fam.id, fam.defaults, 'test', size);
			for (const k of ['albedo', 'normal', 'roughness', 'ao', 'height']) expect(maps[k].length, `${fam.id}.${k}`).toBe(size * size * 4);
			// Across the wrap (last column → first) the height changes no more
			// than between ordinary neighbours inside the tile.
			const wrap = columnDiff(maps.height, size, size - 1, 0);
			let inner = 0;
			for (let x = 1; x < size; x++) inner = Math.max(inner, columnDiff(maps.height, size, x - 1, x));
			expect(wrap, fam.id).toBeLessThanOrEqual(inner + 1);
		}
	});

	it('normal maps encode unit vectors pointing out of the surface', () => {
		const maps = generatePbr('bricks', {}, 'n', 64);
		for (let i = 0; i < maps.normal.length; i += 4 * 37) {
			const [x, y, z] = [0, 1, 2].map((k) => maps.normal[i + k] / 127.5 - 1);
			expect(Math.hypot(x, y, z)).toBeGreaterThan(0.95);
			expect(z).toBeGreaterThan(0);
		}
	});

	it('a photo becomes a tile whose opposite edges match', () => {
		const w = 96;
		const h = 80;
		const rgba = new Uint8ClampedArray(w * h * 4);
		// A hard left-to-right gradient: the worst case for a seam.
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set([(x / w) * 255, 80, 40, 255], (y * w + x) * 4);
		const maps = seamlessFromPixels(rgba, w, h, { size: 64, blend: 0.25 });
		expect(columnDiff(maps.albedo, 64, 63, 0)).toBeLessThan(12);
	});
});

describe('buildings', () => {
	it('every preset builds walls whose normals face away from the middle', () => {
		for (const preset of BUILDING_PRESETS) {
			const g = buildBuilding(preset.params, 's');
			expect(g.walls.attributes.position.count, preset.id).toBeGreaterThan(8);
			const pos = g.walls.attributes.position;
			const nrm = g.walls.attributes.normal;
			for (let i = 0; i < pos.count; i += 3) {
				if (Math.abs(nrm.getY(i)) > 0.5) continue;
				const out = pos.getX(i) * nrm.getX(i) + pos.getZ(i) * nrm.getZ(i);
				expect(out, `${preset.id} vertex ${i}`).toBeGreaterThan(-1e-6);
			}
		}
	});

	it('pitched roofs face up and windows get glass', () => {
		const g = buildBuilding(BUILDING_PRESETS.find((p) => p.id === 'townhouse').params, 'r');
		const n = g.roof.attributes.normal;
		let up = 0;
		for (let i = 0; i < n.count; i++) if (n.getY(i) > 0.2) up++;
		expect(up).toBeGreaterThan(n.count / 2);
		expect(g.windows).toBeGreaterThan(4);
		expect(g.glass.attributes.position.count).toBe(g.windows * 4);
	});
});

describe('terrain', () => {
	it('ray-marches onto the heightfield and exports a 16-bit heightmap', () => {
		const f = new Heightfield(40, 32);
		f.generate({ seed: 't', amplitude: 5, scale: 20 });
		const ray = new THREE.Ray(new THREE.Vector3(3, 50, -4), new THREE.Vector3(0, -1, 0));
		const hit = f.raycast(ray);
		expect(hit).not.toBeNull();
		expect(hit.y).toBeCloseTo(f.heightAt(3, -4), 3);
		const raw = f.toRaw16();
		expect(raw.bytes.length).toBe(33 * 33 * 2);
		const view = new DataView(raw.bytes.buffer);
		let hi = 0;
		for (let i = 0; i < 33 * 33; i++) hi = Math.max(hi, view.getUint16(i * 2, true));
		expect(hi).toBe(65535);
	});

	it('sculpting raises the centre more than the rim', () => {
		const f = new Heightfield(40, 32);
		f.sculpt('raise', 0, 0, 6, 1);
		expect(f.heightAt(0, 0)).toBeGreaterThan(f.heightAt(5, 0));
		expect(f.heightAt(10, 10)).toBe(0);
	});
});

describe('project files', () => {
	it('round-trip terrain heights, instances and the library', () => {
		const heights = new Float32Array([0, 1.5, -2.25, 3]);
		const data = new Float32Array([1, 2, 3, 0.5, 1.2]);
		const world = { id: 'current', terrain: { size: 10, resolution: 1, heights }, instances: { a: { count: 1, data, layer: new Uint8Array([2]) } } };
		const json = JSON.parse(JSON.stringify(encodeProject(world, [{ id: 'a', name: 'Oak', params: { kind: 'tree' } }])));
		const back = decodeProject(json);
		expect(Array.from(back.world.terrain.heights)).toEqual(Array.from(heights));
		expect(Array.from(back.world.instances.a.data)).toEqual(Array.from(data));
		expect(back.world.instances.a.layer[0]).toBe(2);
		expect(back.plants[0].name).toBe('Oak');
		expect(() => decodeProject({ format: 'something-else' })).toThrow(/not an Asset Studio project/);
	});
});

describe('model operations', () => {
	it('meshoptimizer LOD keeps the shape and cuts the triangles', async () => {
		const g = toFloatAttributes(new THREE.SphereGeometry(1, 64, 48));
		const low = await simplifyGeometry(g, 0.25);
		expect(triangleCount(low)).toBeLessThan(triangleCount(g) * 0.35);
		low.computeBoundingBox();
		expect(low.boundingBox.max.y).toBeGreaterThan(0.95);
	});

	it('quantized attributes become plain floats', () => {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([32767, 0, -32767]), 3, true));
		toFloatAttributes(g);
		expect(g.attributes.position.array).toBeInstanceOf(Float32Array);
		expect(g.attributes.position.getX(0)).toBeCloseTo(1, 4);
	});
});

describe('sprites', () => {
	it('names directions by where the asset faces on screen', () => {
		expect([0, 1, 2, 3].map((i) => directionLabel(i, 4))).toEqual(['S', 'W', 'N', 'E']);
		expect(directionLabel(1, 8)).toBe('SW');
		expect(directionLabel(15, 16)).toBe('SSE');
	});
});

import { uprightAngle } from '../src/asset-studio/ai.js';

describe('photo leaf orientation', () => {
	const shape = (w, h, inside) => {
		const a = new Float32Array(w * h);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = inside(x - w / 2, y - h / 2) ? 1 : 0;
		return a;
	};
	it('leaves a round leaf as photographed', () => {
		expect(uprightAngle(shape(64, 64, (x, y) => x * x + y * y < 600), 64, 64)).toBe(0);
	});
	it('stands a long leaf lying on its side upright', () => {
		const angle = uprightAngle(shape(80, 80, (x, y) => (x * x) / 900 + (y * y) / 60 < 1), 80, 80);
		expect(Math.abs(Math.abs(angle) - Math.PI / 2)).toBeLessThan(0.05);
	});
});
