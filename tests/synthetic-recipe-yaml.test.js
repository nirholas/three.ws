import { describe, expect, it } from 'vitest';

import { canonicalRecipeJson, validateRecipe } from '../src/synthetic/recipe.js';
import { MAX_YAML_BYTES, parseRecipeYaml, recipeToYaml, suggestKey } from '../src/synthetic/recipe-yaml.js';
import {
	buildCurriculum,
	compareSpread,
	expandStage,
	parseCurriculumYaml,
	presetSpec,
	PRESETS,
	SEED_STRIDE,
} from '../src/synthetic/curriculum.js';

const RECIPE_YAML = `# forklift dataset
name: forklifts
seed: 42
classes:
  - name: forklift
    source: { type: catalog, id: vehicle_forklift_orange_a01 }
  - name: pallet
    source:
      type: forge
      prompt: a wooden shipping pallet
    weight: 2
scene: { type: warehouse }
randomize:
  fov_deg: [30, 70]
  scale: 1
images: 500
formats: [coco, yolo]
`;

describe('parseRecipeYaml', () => {
	it('parses YAML into exactly what validateRecipe returns for the same data', () => {
		const r = parseRecipeYaml(RECIPE_YAML);
		expect(r.ok).toBe(true);
		expect(r.errors).toEqual([]);
		expect(r.warnings).toEqual([]);
		const direct = validateRecipe({
			name: 'forklifts',
			seed: 42,
			classes: [
				{ name: 'forklift', source: { type: 'catalog', id: 'vehicle_forklift_orange_a01' } },
				{ name: 'pallet', source: { type: 'forge', prompt: 'a wooden shipping pallet' }, weight: 2 },
			],
			scene: { type: 'warehouse' },
			randomize: { fov_deg: [30, 70], scale: 1 },
			images: 500,
			formats: ['coco', 'yolo'],
		});
		expect(r.recipe).toEqual(direct.recipe);
		expect(r.recipe.randomize.scale).toEqual([1, 1]);
	});

	it('passes catalogIds through, so an unknown catalog class is rejected with its line', () => {
		const r = parseRecipeYaml(RECIPE_YAML, { catalogIds: ['pallet_a01'] });
		expect(r.ok).toBe(false);
		expect(r.errors[0]).toMatch(/^line 6: classes\[0\]\.source\.id "vehicle_forklift_orange_a01" is not in the asset catalog/);
	});

	it('puts the YAML line on out-of-range values', () => {
		const r = parseRecipeYaml(RECIPE_YAML.replace('fov_deg: [30, 70]', 'fov_deg: [5, 200]').replace('images: 500', 'images: 999999'));
		expect(r.ok).toBe(false);
		expect(r.errors).toContain('line 14: randomize.fov_deg must stay within 10 to 120 (got 5 to 200).');
		expect(r.errors.some((e) => e.startsWith('line 16: images must be'))).toBe(true);
	});

	it('warns about keys the validator would silently ignore, with a suggestion', () => {
		const r = parseRecipeYaml(`${RECIPE_YAML}randomise:\n  hdri: false\nsensor:\n  noise: 0.1\n`);
		expect(r.ok).toBe(true);
		expect(r.warnings).toEqual([
			'line 18: randomise is not a recipe field and is ignored (did you mean randomize?).',
			'line 21: sensor.noise is not a recipe field and is ignored (did you mean noise_sigma?).',
		]);
		const cls = parseRecipeYaml(RECIPE_YAML.replace('    weight: 2', '    wieght: 2'));
		expect(cls.warnings[0]).toMatch(/^line 11: classes\[1\]\.wieght is not a recipe field.*did you mean weight\?/);
	});

	it('reports syntax errors with lines and rejects non-mapping documents', () => {
		const bad = parseRecipeYaml('name: x\nclasses: [1,\n');
		expect(bad.ok).toBe(false);
		expect(bad.errors[0]).toMatch(/^line \d+: /);
		expect(parseRecipeYaml('- a\n- b\n').errors[0]).toMatch(/must be a mapping/);
		expect(parseRecipeYaml('name: a\nname: b\n').ok).toBe(false);
		expect(parseRecipeYaml(42).ok).toBe(false);
	});

	it('refuses oversized input and alias expansion bombs', () => {
		expect(parseRecipeYaml(`name: ${'x'.repeat(MAX_YAML_BYTES)}`).errors[0]).toMatch(/the limit is/);
		const levels = ['a: &a [x, x, x, x, x, x, x, x]'];
		for (let i = 1; i < 8; i++) {
			const prev = String.fromCharCode(96 + i);
			const cur = String.fromCharCode(97 + i);
			levels.push(`${cur}: &${cur} [${Array(8).fill(`*${prev}`).join(', ')}]`);
		}
		const bomb = parseRecipeYaml(levels.join('\n'));
		expect(bomb.ok).toBe(false);
		expect(bomb.errors[0]).toMatch(/alias/i);
	});

	it('reads YAML 1.2 scalars: yes stays a string, so hdri: yes is an error, not true', () => {
		const r = parseRecipeYaml(RECIPE_YAML.replace('  scale: 1', '  scale: 1\n  hdri: yes'));
		expect(r.ok).toBe(false);
		expect(r.errors[0]).toMatch(/line 16: randomize\.hdri must be true or false/);
	});
});

describe('recipeToYaml', () => {
	it('round-trips a normalized recipe exactly, with section comments and flow ranges', () => {
		const { recipe } = parseRecipeYaml(RECIPE_YAML);
		const text = recipeToYaml(recipe);
		expect(text).toMatch(/^# three\.ws synthetic dataset recipe/);
		expect(text).toContain('# Each range is [min, max]');
		expect(text).toContain('fov_deg: [ 30, 70 ]');
		expect(text).not.toMatch(/\bid: 1\b/);
		const back = parseRecipeYaml(text);
		expect(back.ok).toBe(true);
		expect(back.warnings).toEqual([]);
		expect(canonicalRecipeJson(back.recipe)).toBe(canonicalRecipeJson(recipe));
	});

	it('round-trips every preset stage', () => {
		for (const id of Object.keys(PRESETS)) {
			for (const stage of buildCurriculum(presetSpec(id)).curriculum.stages) {
				const back = parseRecipeYaml(recipeToYaml(stage.recipe, { header: `${id} ${stage.index}` }));
				expect(back.recipe).toEqual(stage.recipe);
			}
		}
	});
});

describe('suggestKey', () => {
	it('suggests near misses and stays quiet for unrelated words', () => {
		expect(suggestKey('randomise', ['randomize', 'sensor'])).toBe('randomize');
		expect(suggestKey('fov', ['fov_deg', 'distance'])).toBe('fov_deg');
		expect(suggestKey('banana', ['fov_deg', 'distance', 'scale'])).toBe(null);
	});
});

describe('buildCurriculum', () => {
	it('builds every preset into valid recipes that only ever widen', () => {
		for (const id of Object.keys(PRESETS)) {
			const built = buildCurriculum(presetSpec(id));
			expect(built.errors).toEqual([]);
			const { stages } = built.curriculum;
			expect(stages.map((s) => s.focus)).toEqual(['pose_camera', 'lighting', 'clutter']);
			stages.forEach((s, i) => {
				expect(validateRecipe(s.recipe).ok).toBe(true);
				expect(s.recipe.seed).toBe(PRESETS[id].seed + i * SEED_STRIDE);
				expect(s.widened.length).toBeGreaterThan(0);
				if (i) expect(compareSpread(stages[i - 1].recipe, s.recipe).narrowed).toEqual([]);
			});
		}
	});

	it('runs the pose and camera, then lighting, then clutter iteration on the warehouse preset', () => {
		const [pose, light, clutter] = buildCurriculum(presetSpec('warehouse_pallet_jack')).curriculum.stages;
		expect(pose.widened).toEqual(expect.arrayContaining(['randomize.fov_deg', 'randomize.distance', 'randomize.elevation_deg']));
		expect(pose.recipe.randomize.light_intensity).toEqual([1, 1]);
		expect(pose.recipe.randomize.distractors).toEqual([0, 0]);
		expect(light.widened).toEqual(expect.arrayContaining(['randomize.light_intensity', 'randomize.color_temp_k', 'randomize.hdri']));
		expect(light.recipe.randomize.fov_deg).toEqual(pose.recipe.randomize.fov_deg);
		expect(light.recipe.randomize.distractors).toEqual([0, 0]);
		expect(clutter.widened).toEqual(expect.arrayContaining(['randomize.distractors', 'randomize.max_occlusion', 'sensor.noise_sigma', 'objects_per_image']));
		expect(clutter.recipe.randomize.color_temp_k).toEqual(light.recipe.randomize.color_temp_k);
	});

	it('randomizes color in stage 1 and texture in stage 2, and carries the catalog distractors throughout', () => {
		const [pose, light, clutter] = buildCurriculum(presetSpec('warehouse_pallet_jack')).curriculum.stages;
		expect(pose.widened).toEqual(expect.arrayContaining(['randomize.hue_shift_deg', 'randomize.saturation', 'randomize.brightness', 'randomize.tint']));
		expect(pose.recipe.randomize.tint).toEqual([0, 0.8]);
		expect(pose.recipe.randomize.texture_noise).toEqual([0, 0]);
		expect(light.widened).toContain('randomize.texture_noise');
		expect(light.recipe.randomize.hue_shift_deg).toEqual([-180, 180]);
		expect(clutter.recipe.distractor_assets.map((d) => d.source.id)).toEqual(['WetFloorSign_01', 'Barrel_01', 'propane_tank']);
		expect(pose.recipe.distractor_assets).toEqual(clutter.recipe.distractor_assets);
	});

	it('flags a narrowed material range like any other', () => {
		const spec = presetSpec('warehouse_pallet_jack');
		spec.stages[1].widen.saturation = [0.8, 1.1];
		const built = buildCurriculum(spec);
		expect(built.ok).toBe(false);
		expect(built.errors.join(' ')).toMatch(/narrows randomize\.saturation/);
	});

	it('rejects a stage that narrows a range or widens nothing', () => {
		const spec = presetSpec('warehouse_pallet_jack');
		spec.stages[2].widen.distractors = [3, 16];
		const narrowed = buildCurriculum(spec);
		expect(narrowed.ok).toBe(false);
		expect(narrowed.errors[0]).toMatch(/^stages\[2\] narrows randomize\.distractors relative to the previous stage/);

		const idle = presetSpec('conveyor_inspection');
		idle.stages.push({ name: 'Again', widen: { yaw_deg: [0, 360] } });
		expect(buildCurriculum(idle).errors[0]).toMatch(/^stages\[3\] widens nothing/);
	});

	it('reports a stage whose merged recipe is invalid, and malformed specs', () => {
		const spec = presetSpec('conveyor_inspection');
		spec.stages[1].widen.light_intensity = [0.5, 99];
		expect(buildCurriculum(spec).errors[0]).toMatch(/^stages\[1\]: randomize\.light_intensity must stay within/);
		expect(buildCurriculum(null).ok).toBe(false);
		expect(buildCurriculum({ name: 'x', base: { classes: [] }, stages: [] }).errors).toEqual(expect.arrayContaining(['stages must list at least one stage.']));
		const withRandomize = presetSpec('conveyor_inspection');
		withRandomize.base.randomize = {};
		expect(buildCurriculum(withRandomize).errors[0]).toMatch(/base\.randomize is not allowed/);
	});

	it('applies images_per_stage and seed overrides, and per-stage images', () => {
		const spec = presetSpec('conveyor_inspection');
		spec.stages[0].images = 300;
		const { stages } = buildCurriculum(spec, { images_per_stage: 800, seed: 100 }).curriculum;
		expect(stages.map((s) => s.recipe.images)).toEqual([300, 800, 800]);
		expect(stages.map((s) => s.recipe.seed)).toEqual([100, 100 + SEED_STRIDE, 100 + 2 * SEED_STRIDE]);
	});
});

describe('expandStage', () => {
	it('splits images evenly over shards with consecutive seeds, each one valid on its own', () => {
		const stage = buildCurriculum(presetSpec('conveyor_inspection'), { images_per_stage: 1001 }).curriculum.stages[0].recipe;
		const { ok, shards } = expandStage(stage, 4);
		expect(ok).toBe(true);
		expect(shards.map((s) => s.images)).toEqual([251, 250, 250, 250]);
		expect(shards.map((s) => s.seed)).toEqual([stage.seed, stage.seed + 1, stage.seed + 2, stage.seed + 3]);
		expect(shards.every((s) => validateRecipe(s).ok)).toBe(true);
		expect(shards[1].randomize).toEqual(stage.randomize);
		expect(shards[3].name).toMatch(/shard 4 of 4\)$/);
	});

	it('rejects impossible shard counts', () => {
		const stage = buildCurriculum(presetSpec('conveyor_inspection'), { images_per_stage: 3 }).curriculum.stages[0].recipe;
		expect(expandStage(stage, 4).ok).toBe(false);
		expect(expandStage(stage, 0).ok).toBe(false);
	});
});

describe('parseCurriculumYaml', () => {
	const CURRICULUM_YAML = `name: Bin picking
seed: 5
images_per_stage: 400
base:
  classes:
    - name: spray_can
      source: { type: catalog, id: lubricant_spray }
  scene: { type: tabletop }
start:
  fov_deg: 50
  distractors: 0
stages:
  - name: Camera
    focus: pose_camera
    widen:
      fov_deg: [35, 70]
  - name: Clutter
    focus: clutter
    widen:
      distractors: [0, 8]
`;

	it('builds a YAML curriculum', () => {
		const r = parseCurriculumYaml(CURRICULUM_YAML);
		expect(r.errors).toEqual([]);
		expect(r.warnings).toEqual([]);
		expect(r.curriculum.stages.map((s) => [s.name, s.recipe.images, s.recipe.seed])).toEqual([
			['Camera', 400, 5],
			['Clutter', 400, 5 + SEED_STRIDE],
		]);
	});

	it('points stage errors at the line of the offending value and warns on unknown keys', () => {
		const r = parseCurriculumYaml(CURRICULUM_YAML.replace('distractors: [0, 8]', 'distractors: [0, 80]').replace('  - name: Clutter', '  - name: Clutter\n    widdn: {}'));
		expect(r.ok).toBe(false);
		expect(r.errors[0]).toMatch(/^line 21: stages\[1\]: randomize\.distractors must stay within 0 to 40/);
		expect(r.warnings).toEqual(['line 18: stages[1].widdn is not a curriculum field and is ignored.']);
		const narrow = parseCurriculumYaml(CURRICULUM_YAML.replace('fov_deg: [35, 70]', 'fov_deg: [55, 70]'));
		expect(narrow.errors[0]).toMatch(/^line 16: stages\[0\] narrows randomize\.fov_deg relative to start/);
	});
});

describe('distractor assets in YAML', () => {
	it('parses them, warns on a misspelled entry key and round-trips', () => {
		const text = [
			'classes:',
			'  - name: pallet_jack',
			'    source: { type: forge, prompt: a manual pallet jack }',
			'distractor_assets:',
			'  - name: barrel',
			'    source: { type: catalog, id: Barrel_01 }',
			'  - name: wet_floor_sign',
			'    sorce: { type: catalog, id: WetFloorSign_01 }',
			'randomize:',
			'  hue_shift_deg: [-180, 180]',
		].join('\n');
		const r = parseRecipeYaml(text);
		expect(r.ok).toBe(false);
		expect(r.warnings).toEqual([expect.stringMatching(/^line 8: distractor_assets\[1\]\.sorce is not a recipe field.*did you mean source/)]);
		const fixed = parseRecipeYaml(text.replace('sorce', 'source'));
		expect(fixed.ok).toBe(true);
		expect(fixed.recipe.randomize.hue_shift_deg).toEqual([-180, 180]);
		const back = parseRecipeYaml(recipeToYaml(fixed.recipe));
		expect(back.warnings).toEqual([]);
		expect(canonicalRecipeJson(back.recipe)).toBe(canonicalRecipeJson(fixed.recipe));
	});
});
