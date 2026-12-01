import { describe, expect, it } from 'vitest';

import {
	LIMITS,
	PRICING,
	quoteAutoLabel,
	quoteRecipe,
	recipeHash,
	validateRecipe,
} from '../src/synthetic/recipe.js';

const base = () => ({
	classes: [
		{ name: 'forklift', source: { type: 'catalog', id: 'vehicle_forklift_orange_a01' } },
		{ name: 'pallet', source: { type: 'forge', prompt: 'a wooden shipping pallet' } },
	],
});

describe('validateRecipe', () => {
	it('fills defaults and numbers classes from 1', () => {
		const r = validateRecipe(base());
		expect(r.ok).toBe(true);
		expect(r.recipe.classes.map((c) => c.id)).toEqual([1, 2]);
		expect(r.recipe.images).toBe(100);
		expect(r.recipe.formats).toEqual(['coco', 'yolo', 'kitti']);
		expect(r.recipe.sensor.channels).toContain('rgb');
	});

	it('orders reversed ranges and accepts a bare number as a fixed value', () => {
		const r = validateRecipe({ ...base(), randomize: { scale: [1.5, 0.5], fov_deg: 50 } });
		expect(r.recipe.randomize.scale).toEqual([0.5, 1.5]);
		expect(r.recipe.randomize.fov_deg).toEqual([50, 50]);
	});

	it('rejects out-of-range randomization', () => {
		const r = validateRecipe({ ...base(), randomize: { scale: [0.01, 50], fov_deg: [5, 200], max_occlusion: 1.5 } });
		expect(r.ok).toBe(false);
		expect(r.errors.join(' ')).toMatch(/randomize\.scale must stay within/);
		expect(r.errors.join(' ')).toMatch(/randomize\.fov_deg must stay within/);
		expect(r.errors.join(' ')).toMatch(/max_occlusion/);
	});

	it('rejects unknown classes when the catalog is supplied', () => {
		const r = validateRecipe(base(), { catalogIds: ['pallet_a01'] });
		expect(r.ok).toBe(false);
		expect(r.errors[0]).toMatch(/not in the asset catalog/);
		expect(validateRecipe(base(), { catalogIds: ['vehicle_forklift_orange_a01'] }).ok).toBe(true);
	});

	it('rejects malformed classes, sources and duplicates', () => {
		expect(validateRecipe({ classes: [] }).ok).toBe(false);
		expect(validateRecipe({ classes: [{ name: 'Bad Name', source: { type: 'forge', prompt: 'a cube' } }] }).ok).toBe(false);
		expect(validateRecipe({ classes: [{ name: 'a', source: { type: 'glb', url: 'http://x.test/a.glb' } }] }).ok).toBe(false);
		expect(validateRecipe({ classes: [{ name: 'a', source: { type: 'mesh' } }] }).ok).toBe(false);
		const dup = base();
		dup.classes[1].name = 'forklift';
		expect(validateRecipe(dup).errors.join(' ')).toMatch(/used twice/);
		expect(validateRecipe({ classes: Array.from({ length: LIMITS.maxClasses + 1 }, (_, i) => ({ name: `c${i}`, source: { type: 'forge', prompt: 'a cube' } })) }).ok).toBe(false);
	});

	it('rejects bad counts, resolution, formats and non-objects', () => {
		expect(validateRecipe({ ...base(), images: 0 }).ok).toBe(false);
		expect(validateRecipe({ ...base(), images: LIMITS.maxImages + 1 }).ok).toBe(false);
		expect(validateRecipe({ ...base(), resolution: [32, 480] }).ok).toBe(false);
		expect(validateRecipe({ ...base(), formats: ['voc'] }).ok).toBe(false);
		expect(validateRecipe({ ...base(), seed: -1 }).ok).toBe(false);
		expect(validateRecipe({ ...base(), scene: { type: 'moon' } }).ok).toBe(false);
		expect(validateRecipe('x').ok).toBe(false);
		expect(validateRecipe(null).ok).toBe(false);
	});

	it('caps photoreal jobs and forces a depth channel for conditioning', () => {
		expect(validateRecipe({ ...base(), photoreal: true, images: 5000 }).ok).toBe(false);
		const r = validateRecipe({ ...base(), photoreal: true, images: 10, sensor: { channels: ['instance'] } });
		expect(r.recipe.sensor.channels).toEqual(expect.arrayContaining(['rgb', 'depth', 'instance']));
	});
});

describe('recipeHash and quotes', () => {
	it('hashes identically regardless of key order', async () => {
		const a = validateRecipe(base()).recipe;
		const flip = (v) =>
			Array.isArray(v)
				? v.map(flip)
				: v && typeof v === 'object'
					? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, flip(v[k])]))
					: v;
		const b = flip(a);
		expect(await recipeHash(a)).toBe(await recipeHash(b));
		const c = validateRecipe({ ...base(), seed: 9 }).recipe;
		expect(await recipeHash(c)).not.toBe(await recipeHash(a));
	});

	it('quotes pro rata with a floor', () => {
		const r = (o) => validateRecipe({ ...base(), ...o }).recipe;
		expect(quoteRecipe(r({ images: 1000 })).total_usdc).toBe(PRICING.per_1000_images_usdc);
		expect(quoteRecipe(r({ images: 10 })).total_usdc).toBe(PRICING.minimum_usdc);
		expect(quoteRecipe(r({ images: 10 })).minimum_applied).toBe(true);
		const pr = quoteRecipe(r({ images: 1000, photoreal: true }));
		expect(pr.total_usdc).toBe(PRICING.per_1000_images_usdc + PRICING.photoreal_per_1000_images_usdc);
		expect(quoteAutoLabel(2000).total_usdc).toBe(2 * PRICING.auto_label_per_1000_images_usdc);
	});
});
