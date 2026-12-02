import { readFileSync } from 'node:fs';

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
	it('defaults material jitter to off and checks its ranges', () => {
		const off = validateRecipe(base()).recipe.randomize;
		expect(off.hue_shift_deg).toEqual([0, 0]);
		expect(off.saturation).toEqual([1, 1]);
		expect(off.brightness).toEqual([1, 1]);
		expect(off.texture_noise).toEqual([0, 0]);
		expect(off.tint).toEqual([0, 0]);
		const on = validateRecipe({ ...base(), randomize: { hue_shift_deg: [-90, 90], saturation: [0.5, 1.5], brightness: 0.8, texture_noise: [0, 0.5], tint: [0, 0.7] } });
		expect(on.ok).toBe(true);
		expect(on.recipe.randomize.brightness).toEqual([0.8, 0.8]);
		const bad = validateRecipe({ ...base(), randomize: { hue_shift_deg: [-200, 0], saturation: [0, 3], brightness: [0, 1], texture_noise: [0, 2], tint: [-0.1, 0.5] } });
		expect(bad.ok).toBe(false);
		for (const k of ['hue_shift_deg', 'saturation', 'brightness', 'texture_noise', 'tint']) expect(bad.errors.join(' ')).toContain(`randomize.${k}`);
	});

	it('accepts distractor assets with names apart from the classes', () => {
		const empty = validateRecipe(base()).recipe;
		expect(empty.distractor_assets).toEqual([]);
		const r = validateRecipe({
			...base(),
			distractor_assets: [
				{ name: 'barrel', source: { type: 'catalog', id: 'Barrel_01' } },
				{ name: 'cone', source: { type: 'glb', url: 'https://example.com/cone.glb' } },
			],
		});
		expect(r.ok).toBe(true);
		expect(r.recipe.distractor_assets.map((d) => d.name)).toEqual(['barrel', 'cone']);
		expect(r.recipe.distractor_assets[0].source).toEqual({ type: 'catalog', id: 'Barrel_01' });
	});

	it('rejects distractor assets that collide, overflow or are malformed', () => {
		const clash = validateRecipe({ ...base(), distractor_assets: [{ name: 'pallet', source: { type: 'catalog', id: 'Barrel_01' } }] });
		expect(clash.errors.join(' ')).toMatch(/distractor_assets\[0\]\.name "pallet" is already/);
		const dup = validateRecipe({
			...base(),
			distractor_assets: [
				{ name: 'barrel', source: { type: 'catalog', id: 'Barrel_01' } },
				{ name: 'barrel', source: { type: 'catalog', id: 'Barrel_02' } },
			],
		});
		expect(dup.errors.join(' ')).toMatch(/distractor_assets\[1\]\.name "barrel"/);
		const many = Array.from({ length: LIMITS.maxDistractorAssets + 1 }, (_, i) => ({ name: `d${i}`, source: { type: 'catalog', id: 'Barrel_01' } }));
		expect(validateRecipe({ ...base(), distractor_assets: many }).errors.join(' ')).toMatch(/at most 16/);
		expect(validateRecipe({ ...base(), distractor_assets: 'barrel' }).ok).toBe(false);
		expect(validateRecipe({ ...base(), distractor_assets: [{ name: 'Bad Name', source: { type: 'catalog', id: 'x' } }] }).ok).toBe(false);
		const unknown = validateRecipe({ ...base(), distractor_assets: [{ name: 'cone', source: { type: 'catalog', id: 'nope' } }] }, { catalogIds: new Set(['vehicle_forklift_orange_a01']) });
		expect(unknown.errors.join(' ')).toMatch(/distractor_assets\[0\]\.source/);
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

describe('worker mirror', () => {
	// workers/synthetic-data/recipe_mirror.py re-checks every recipe before a
	// render; a limit that differs between the two lanes turns into a 422 for a
	// recipe the API accepted, or a render the API should have refused.
	const py = readFileSync(new URL('../workers/synthetic-data/recipe_mirror.py', import.meta.url), 'utf8');
	const block = py.slice(py.indexOf('LIMITS = {'), py.indexOf('}', py.indexOf('LIMITS = {')));
	const pyLimit = (key) => {
		const m = block.match(new RegExp(`"${key}": \\(?([-\\d., ]+)\\)?,`));
		if (!m) throw new Error(`recipe_mirror.py has no LIMITS["${key}"]`);
		const nums = m[1].split(',').map((n) => Number(n.trim()));
		return nums.length === 1 ? nums[0] : nums;
	};
	const pairs = {
		maxClasses: 'max_classes',
		maxImages: 'max_images',
		objectsPerImage: 'objects_per_image',
		distractors: 'distractors',
		scale: 'scale',
		fov: 'fov',
		elevation: 'elevation',
		distance: 'distance',
		lightIntensity: 'light_intensity',
		colorTemp: 'color_temp',
		tilt: 'tilt',
		noiseSigma: 'noise_sigma',
		occlusion: 'occlusion',
		hueShift: 'hue_shift',
		saturation: 'saturation',
		brightness: 'brightness',
		textureNoise: 'texture_noise',
		tint: 'tint',
		maxDistractorAssets: 'max_distractor_assets',
		photorealMaxImages: 'photoreal_max_images',
	};

	it.each(Object.entries(pairs))('LIMITS.%s matches the Python mirror', (js, pyKey) => {
		expect(pyLimit(pyKey)).toEqual(LIMITS[js]);
	});

	it('mirrors the resolution bounds', () => {
		expect(pyLimit('resolution')).toEqual([LIMITS.minResolution, LIMITS.maxResolution]);
	});
});
