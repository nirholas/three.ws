// Staged domain-randomization curricula. A detector trained on a narrow
// distribution first, then on progressively wider ones, is the iteration loop
// that closes the sim-to-real gap: start with pose and camera variety under
// fixed light, then open up the lighting, then add clutter and occlusion. Each
// stage here is a complete recipe for recipe.js, and every stage must widen
// (never narrow) the randomization of the stage before it, so a model trained
// stage by stage only ever sees its old distribution plus more.
//
// Pure module: browser, API, MCP tool and the CLI share it.

import { canonicalRecipeJson, validateRecipe } from './recipe.js';
import { locate, parseYamlSource } from './recipe-yaml.js';

/** Seeds of consecutive stages sit this far apart, so stages and their shards never share frames. */
export const SEED_STRIDE = 1000;
export const MAX_STAGES = 8;
export const MAX_SHARDS = SEED_STRIDE;

export const FOCUS = Object.freeze({
	pose_camera: 'Object pose, scale and camera placement and lens',
	lighting: 'Light intensity, color temperature and environment lighting',
	clutter: 'Distractor objects, occlusion and sensor noise',
	appearance: 'Object hue, saturation, brightness and surface texture',
	custom: 'Any randomization the stage widens',
});

const RANGE_KEYS = [
	'yaw_deg',
	'tilt_deg',
	'scale',
	'light_intensity',
	'color_temp_k',
	'distractors',
	'fov_deg',
	'distance',
	'elevation_deg',
	'hue_shift_deg',
	'saturation',
	'brightness',
	'texture_noise',
	'tint',
];

function isObj(v) {
	return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const asPair = (v) => (typeof v === 'number' ? [v, v] : v);

/**
 * Keys of the normalized randomization (plus objects_per_image and sensor noise)
 * that got wider from `prev` to `next`, and the ones that got narrower.
 */
export function compareSpread(prev, next) {
	const widened = [];
	const narrowed = [];
	const pairs = [
		...RANGE_KEYS.map((k) => [`randomize.${k}`, prev.randomize[k], next.randomize[k]]),
		['objects_per_image', prev.objects_per_image, next.objects_per_image],
	];
	for (const [key, a, b] of pairs) {
		if (b[0] > a[0] || b[1] < a[1]) narrowed.push(key);
		else if (b[0] < a[0] || b[1] > a[1]) widened.push(key);
	}
	const scalars = [
		['randomize.max_occlusion', prev.randomize.max_occlusion, next.randomize.max_occlusion],
		['sensor.noise_sigma', prev.sensor.noise_sigma, next.sensor.noise_sigma],
		['randomize.hdri', Number(prev.randomize.hdri), Number(next.randomize.hdri)],
	];
	for (const [key, a, b] of scalars) {
		if (b < a) narrowed.push(key);
		else if (b > a) widened.push(key);
	}
	return { widened, narrowed };
}

/**
 * Validate a curriculum and build one normalized recipe per stage.
 *
 * Spec shape:
 *   { name, seed?, images_per_stage?, base: <recipe without randomize>,
 *     start: <randomize block>, stages: [{ name, focus?, widen: <randomize block>,
 *     objects_per_image?, noise_sigma?, images? }] }
 *
 * Stage n's randomization is start, overlaid with the widen blocks of stages
 * 1..n in order. A stage that narrows any range of the stage before it, or that
 * widens nothing, is rejected.
 *
 * @param {unknown} spec
 * @param {{ catalogIds?: Iterable<string>, images_per_stage?: number, seed?: number }} [opts]
 * @returns {{ ok: boolean, errors: string[], curriculum: null | { name: string, seed: number, stages: Array<{ index: number, name: string, focus: string, recipe: object, widened: string[] }> } }}
 */
export function buildCurriculum(spec, opts = {}) {
	const errors = [];
	const fail = () => ({ ok: false, errors, curriculum: null });
	if (!isObj(spec)) {
		errors.push('The curriculum must be an object with name, base, start and stages.');
		return fail();
	}
	const name = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim().slice(0, 60) : '';
	if (!name) errors.push('name is required.');
	if (!isObj(spec.base)) errors.push('base must be a recipe object (classes, scene, resolution and so on).');
	else if (spec.base.randomize !== undefined) errors.push('base.randomize is not allowed: put the starting ranges in start and the stage changes in stages[].widen.');
	if (spec.start !== undefined && !isObj(spec.start)) errors.push('start must be a randomize block.');
	if (!Array.isArray(spec.stages) || spec.stages.length === 0) errors.push('stages must list at least one stage.');
	else if (spec.stages.length > MAX_STAGES) errors.push(`stages holds at most ${MAX_STAGES} entries.`);

	const seed = opts.seed ?? spec.seed ?? 0;
	if (!Number.isInteger(seed) || seed < 0) errors.push('seed must be a whole number of 0 or more.');
	const imagesPerStage = opts.images_per_stage ?? spec.images_per_stage;
	if (errors.length) return fail();

	const stages = [];
	let randomize = { ...(spec.start || {}) };
	let objectsPerImage = spec.base.objects_per_image;
	let noise = spec.base.sensor?.noise_sigma;
	// The starting distribution is the yardstick stage 1 must widen.
	const baseline = validateRecipe({ ...spec.base, randomize }, { catalogIds: opts.catalogIds });
	if (!baseline.ok) {
		baseline.errors.forEach((e) => errors.push(e.startsWith('randomize.') ? `start: ${e}` : `base: ${e}`));
		return fail();
	}
	let prev = baseline.recipe;
	spec.stages.forEach((stage, i) => {
		const path = `stages[${i}]`;
		if (!isObj(stage)) return errors.push(`${path} must be an object.`);
		const stageName = typeof stage.name === 'string' && stage.name.trim() ? stage.name.trim().slice(0, 60) : '';
		if (!stageName) errors.push(`${path}.name is required.`);
		const focus = stage.focus === undefined ? 'custom' : stage.focus;
		if (!Object.hasOwn(FOCUS, focus)) errors.push(`${path}.focus must be one of ${Object.keys(FOCUS).join(', ')}.`);
		if (stage.widen !== undefined && !isObj(stage.widen)) return errors.push(`${path}.widen must be a randomize block.`);

		randomize = { ...randomize, ...(stage.widen || {}) };
		if (stage.objects_per_image !== undefined) objectsPerImage = stage.objects_per_image;
		if (stage.noise_sigma !== undefined) noise = stage.noise_sigma;

		const input = {
			...spec.base,
			name: `${name}: stage ${i + 1}, ${stageName}`.slice(0, 80),
			seed: seed + i * SEED_STRIDE,
			randomize,
			...(objectsPerImage !== undefined ? { objects_per_image: objectsPerImage } : {}),
			sensor: { ...(spec.base.sensor || {}), ...(noise !== undefined ? { noise_sigma: noise } : {}) },
			...(stage.images !== undefined ? { images: stage.images } : imagesPerStage !== undefined ? { images: imagesPerStage } : {}),
		};
		const v = validateRecipe(input, { catalogIds: opts.catalogIds });
		if (!v.ok) {
			v.errors.forEach((e) => errors.push(`${path}: ${e}`));
			return;
		}
		const cmp = compareSpread(prev, v.recipe);
		const before = i === 0 ? 'start' : 'the previous stage';
		if (cmp.narrowed.length) errors.push(`${path} narrows ${cmp.narrowed.join(', ')} relative to ${before}; every stage keeps the ranges before it and adds to them.`);
		if (!cmp.widened.length) errors.push(`${path} widens nothing relative to ${before}; widen a range or drop the stage.`);
		stages.push({ index: i + 1, name: stageName, focus, recipe: v.recipe, widened: cmp.widened });
		prev = v.recipe;
	});
	if (errors.length) return fail();
	return { ok: true, errors: [], curriculum: { name, seed, stages } };
}

/**
 * Split one stage recipe into `count` shard recipes for parallel batch jobs.
 * Images are spread as evenly as possible; each shard gets its own seed, and
 * every shard is re-validated so it can be submitted on its own.
 * @returns {{ ok: boolean, errors: string[], shards: object[] }}
 */
export function expandStage(recipe, count) {
	if (!Number.isInteger(count) || count < 1 || count > MAX_SHARDS) {
		return { ok: false, errors: [`count must be a whole number from 1 to ${MAX_SHARDS}.`], shards: [] };
	}
	if (count > recipe.images) {
		return { ok: false, errors: [`A ${recipe.images}-image stage splits into at most ${recipe.images} shards.`], shards: [] };
	}
	const per = Math.floor(recipe.images / count);
	const extra = recipe.images % count;
	const shards = [];
	const errors = [];
	for (let k = 0; k < count; k++) {
		const input = {
			...recipe,
			classes: recipe.classes.map(({ id: _id, ...c }) => c),
			name: `${recipe.name} (shard ${k + 1} of ${count})`.slice(0, 80),
			seed: recipe.seed + k,
			images: per + (k < extra ? 1 : 0),
		};
		const v = validateRecipe(input);
		if (!v.ok) v.errors.forEach((e) => errors.push(`shard ${k + 1}: ${e}`));
		else shards.push(v.recipe);
	}
	return errors.length ? { ok: false, errors, shards: [] } : { ok: true, errors: [], shards };
}

const CURRICULUM_KEYS = ['name', 'seed', 'images_per_stage', 'base', 'start', 'stages'];
const STAGE_KEYS = ['name', 'focus', 'widen', 'objects_per_image', 'noise_sigma', 'images'];

/**
 * Parse a curriculum written as YAML and build it. Errors carry line numbers;
 * unknown top-level and stage keys come back as warnings.
 * @returns {ReturnType<typeof buildCurriculum> & { warnings: string[] }}
 */
export function parseCurriculumYaml(text, opts = {}) {
	const parsed = parseYamlSource(text);
	if (!parsed.ok) return { ok: false, errors: parsed.errors, warnings: [], curriculum: null };
	const warnings = [];
	const lineAt = (node) => (node?.range ? `line ${parsed.counter.linePos(node.range[0]).line}: ` : '');
	const check = (map, known, where) => {
		if (!map || !Array.isArray(map.items)) return;
		for (const pair of map.items) {
			const key = pair.key?.value;
			if (typeof key === 'string' && !known.includes(key)) warnings.push(`${lineAt(pair.key)}${where}${key} is not a curriculum field and is ignored.`);
		}
	};
	check(parsed.doc.contents, CURRICULUM_KEYS, '');
	const stagesNode = parsed.doc.get('stages', true);
	stagesNode?.items?.forEach((item, i) => check(item, STAGE_KEYS, `stages[${i}].`));
	const built = buildCurriculum(parsed.data, opts);
	// Stage errors name a field of the stage's merged recipe; point at the YAML
	// line that set it (the stage's widen block, then the stage, then the stage
	// itself), so a person can jump straight to the value to change.
	const errors = built.errors.map((e) => {
		const m = e.match(/^(stages\[(\d+)\]|start|base):? (.*)$/);
		if (!m) return locate(parsed.doc, parsed.counter, e);
		const field = (m[3].match(/^(?:narrows )?([a-z_.]+)[\s,]/) || [])[1] || '';
		const leaf = field.replace(/^(randomize|sensor)\./, '');
		const scope = m[2] !== undefined ? ['stages', Number(m[2])] : [m[1]];
		const candidates = m[2] !== undefined ? [[...scope, 'widen', leaf], [...scope, leaf], scope] : [[...scope, ...field.split('.')], [...scope, leaf], scope];
		for (const path of candidates) {
			const node = parsed.doc.getIn(path, true);
			if (node?.range) return `${lineAt(node)}${e}`;
		}
		return e;
	});
	return { ...built, errors, warnings };
}

/** True when two stage recipes would render identical frames (same canonical recipe). */
export function sameRender(a, b) {
	return canonicalRecipeJson(a) === canonicalRecipeJson(b);
}

// Ready-made curricula. Labeled classes come from the live asset catalog
// (GET /api/catalog) or, where the catalog has no model of the object, from a
// Forge prompt so the class is generated on demand.

const WAREHOUSE = Object.freeze({
	name: 'Warehouse pallet jack detector',
	seed: 7,
	images_per_stage: 2000,
	base: {
		classes: [
			{
				name: 'pallet_jack',
				source: { type: 'forge', prompt: 'a manual hydraulic pallet jack with two steel forks, a tiller handle and yellow painted steel body' },
				weight: 3,
			},
			{ name: 'cardboard_box', source: { type: 'catalog', id: 'cardboard_box_01' }, weight: 1 },
		],
		scene: { type: 'warehouse' },
		// Real floor clutter, unlabeled. Unused until the distractor stage opens
		// distractors above 0.
		distractor_assets: [
			{ name: 'wet_floor_sign', source: { type: 'catalog', id: 'WetFloorSign_01' } },
			{ name: 'barrel', source: { type: 'catalog', id: 'Barrel_01' } },
			{ name: 'propane_tank', source: { type: 'catalog', id: 'propane_tank' } },
		],
		objects_per_image: [1, 2],
		resolution: [1280, 720],
		sensor: { channels: ['rgb', 'depth', 'instance', 'semantic'] },
		formats: ['coco', 'yolo'],
	},
	start: {
		yaw_deg: [0, 360],
		tilt_deg: 0,
		scale: 1,
		light_intensity: 1,
		color_temp_k: 5000,
		hdri: false,
		distractors: 0,
		max_occlusion: 0.2,
		fov_deg: 50,
		distance: [4, 6],
		elevation_deg: [15, 25],
	},
	stages: [
		{
			name: 'Pose, camera and color',
			focus: 'pose_camera',
			widen: {
				tilt_deg: [0, 4],
				scale: [0.9, 1.1],
				fov_deg: [35, 75],
				distance: [2.5, 12],
				elevation_deg: [5, 55],
				hue_shift_deg: [-180, 180],
				saturation: [0.6, 1.3],
				brightness: [0.7, 1.3],
				tint: [0, 0.8],
			},
		},
		{
			name: 'Lighting and textures',
			focus: 'lighting',
			widen: { light_intensity: [0.25, 3], color_temp_k: [2700, 8000], hdri: true, texture_noise: [0, 0.6] },
		},
		{
			name: 'Distractors and occlusion',
			focus: 'clutter',
			widen: { distractors: [0, 16], max_occlusion: 0.75 },
			objects_per_image: [1, 4],
			noise_sigma: 0.02,
		},
	],
});

const CONVEYOR = Object.freeze({
	name: 'Conveyor package inspection',
	seed: 11,
	images_per_stage: 2000,
	base: {
		classes: [
			{ name: 'cleaner_bottle', source: { type: 'catalog', id: 'multi_cleaner_bottle' }, weight: 2 },
			{ name: 'spray_can', source: { type: 'catalog', id: 'lubricant_spray' }, weight: 2 },
			{ name: 'gallon_jug', source: { type: 'catalog', id: 'plastic_bottle_gallon' }, weight: 1 },
		],
		scene: { type: 'studio' },
		objects_per_image: [3, 6],
		resolution: [1024, 1024],
		sensor: { channels: ['rgb', 'depth', 'instance', 'semantic'] },
		formats: ['coco', 'yolo'],
	},
	start: {
		yaw_deg: [0, 360],
		tilt_deg: 0,
		scale: 1,
		light_intensity: 1.2,
		color_temp_k: 5500,
		hdri: false,
		distractors: 0,
		max_occlusion: 0.1,
		fov_deg: 45,
		distance: [1.2, 1.4],
		elevation_deg: [80, 88],
	},
	stages: [
		{
			name: 'Pose and camera',
			focus: 'pose_camera',
			widen: { tilt_deg: [0, 25], scale: [0.95, 1.05], fov_deg: [35, 60], distance: [0.9, 1.8], elevation_deg: [60, 90] },
		},
		{
			name: 'Lighting and label variation',
			focus: 'lighting',
			widen: { light_intensity: [0.5, 2.5], color_temp_k: [4000, 6500], saturation: [0.8, 1.2], brightness: [0.8, 1.2], tint: [0, 0.4] },
		},
		{
			name: 'Clutter and occlusion',
			focus: 'clutter',
			widen: { distractors: [0, 6], max_occlusion: 0.5 },
			objects_per_image: [3, 10],
			noise_sigma: 0.03,
		},
	],
});

/** Preset curricula by id. Specs are frozen; build from a copy to customize. */
export const PRESETS = Object.freeze({
	warehouse_pallet_jack: WAREHOUSE,
	conveyor_inspection: CONVEYOR,
});

/** A deep copy of a preset spec, ready to edit, or null for an unknown id. */
export function presetSpec(id) {
	return Object.hasOwn(PRESETS, id) ? structuredClone(PRESETS[id]) : null;
}
