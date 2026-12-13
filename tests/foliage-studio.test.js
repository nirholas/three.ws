// Foliage Studio: the pure generators behind /foliage. Geometry is built in
// node with three.js (no canvas), so these pin determinism, LOD reduction,
// the wind attribute contract and the species catalog against its schemas.

import { describe, it, expect } from 'vitest';
import { createRng, hashSeed } from '../src/foliage-studio/rng.js';
import { leafOutline, outlineBounds, LEAF_PROFILES } from '../src/foliage-studio/leaf-shapes.js';
import { buildTree, growSkeleton, crownEnvelope } from '../src/foliage-studio/grow-tree.js';
import { buildGrass, buildFlower, buildFern, buildMushroom, buildCactus, buildSucculent, buildRock } from '../src/foliage-studio/grow-herb.js';
import { SPECIES, SCHEMAS, CATEGORIES, getParam, setParam } from '../src/foliage-studio/species.js';
import { createTileNoise } from '../src/foliage-studio/noise.js';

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
