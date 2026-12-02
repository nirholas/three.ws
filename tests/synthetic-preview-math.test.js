import { describe, expect, it } from 'vitest';

import { validateRecipe } from '../src/synthetic/recipe.js';
import { clipBox, kelvinToRgb, rng, sampleScene } from '../src/synthetic/preview-math.js';

const recipe = validateRecipe({
	classes: [
		{ name: 'a', source: { type: 'catalog', id: 'plastic_crate_01' } },
		{ name: 'b', source: { type: 'catalog', id: 'Barrel_01' } },
	],
	objects_per_image: [3, 8],
	randomize: { scale: [0.8, 1.2], yaw_deg: [0, 360], hue_shift_deg: [-30, 30] },
	images: 10,
}).recipe;
const sizes = { radii: [0.3, 0.4] };

describe('sampleScene', () => {
	it('lays out the same scene for the same seed and a different one for another seed', () => {
		const a = sampleScene(recipe, 7, sizes);
		expect(sampleScene(recipe, 7, sizes)).toEqual(a);
		expect(sampleScene(recipe, 8, sizes)).not.toEqual(a);
	});

	it('keeps every sampled value inside the recipe ranges', () => {
		for (let seed = 0; seed < 50; seed += 1) {
			const { objects, camera, light } = sampleScene(recipe, seed, sizes);
			expect(objects.length).toBeGreaterThanOrEqual(3);
			expect(objects.length).toBeLessThanOrEqual(8);
			for (const o of objects) {
				expect(o.scale).toBeGreaterThanOrEqual(0.8);
				expect(o.scale).toBeLessThanOrEqual(1.2);
				expect(Math.abs(o.hue)).toBeLessThanOrEqual(30);
				expect(o.cls).toBeLessThan(2);
			}
			expect(camera.fov).toBeGreaterThanOrEqual(recipe.randomize.fov_deg[0]);
			expect(light.kelvin).toBeLessThanOrEqual(recipe.randomize.color_temp_k[1]);
		}
	});

	it('does not stack objects on top of each other', () => {
		const { objects } = sampleScene(recipe, 3, sizes);
		for (let i = 0; i < objects.length; i += 1) {
			for (let j = i + 1; j < objects.length; j += 1) {
				const d = Math.hypot(objects[i].x - objects[j].x, objects[i].z - objects[j].z);
				const need = (sizes.radii[objects[i].cls] * objects[i].scale + sizes.radii[objects[j].cls] * objects[j].scale) * 0.9;
				expect(d).toBeGreaterThanOrEqual(need - 1e-9);
			}
		}
	});
});

describe('helpers', () => {
	it('rng is deterministic and in [0, 1)', () => {
		const a = rng(1);
		const b = rng(1);
		for (let i = 0; i < 100; i += 1) {
			const v = a();
			expect(v).toBe(b());
			expect(v).toBeGreaterThanOrEqual(0);
			expect(v).toBeLessThan(1);
		}
	});

	it('warm light is redder than cool light', () => {
		const warm = kelvinToRgb(2700);
		const cool = kelvinToRgb(9000);
		expect(warm[0]).toBeGreaterThan(warm[2]);
		expect(cool[2]).toBeGreaterThan(cool[0]);
	});

	it('clips a box to the frame and reports how much was cut off', () => {
		expect(clipBox({ x0: -10, y0: 10, x1: 10, y1: 30 }, 100, 100)).toEqual({ x0: 0, y0: 10, x1: 10, y1: 30, truncated: 0.5 });
		expect(clipBox({ x0: 200, y0: 0, x1: 220, y1: 10 }, 100, 100)).toBeNull();
	});
});
