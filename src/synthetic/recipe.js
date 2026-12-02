// Synthetic dataset recipe: one versioned JSON document that says which object
// classes to render, in which scene, with which randomization, and what labels
// and formats to write. Pure module with no imports, shared by the browser
// preview page, the API, the MCP tool and (as a mirror of the same limits) the
// batch worker. validateRecipe never throws: it returns { ok, recipe, errors }
// where recipe is the normalized document (defaults filled, ranges ordered).

export const RECIPE_VERSION = 1;

export const SCENES = ['tabletop', 'warehouse', 'indoor', 'aerial', 'studio'];
export const CHANNELS = ['rgb', 'depth', 'normals', 'instance', 'semantic'];
export const FORMATS = ['coco', 'yolo', 'kitti'];
export const SOURCE_TYPES = ['catalog', 'forge', 'glb'];

export const LIMITS = Object.freeze({
	maxClasses: 32,
	maxImages: 20000,
	previewMaxImages: 24,
	minResolution: 64,
	maxResolution: 2048,
	objectsPerImage: [1, 40],
	distractors: [0, 40],
	scale: [0.1, 10],
	fov: [10, 120],
	elevation: [-10, 90],
	distance: [0.2, 200],
	lightIntensity: [0.05, 20],
	colorTemp: [1500, 12000],
	tilt: [0, 90],
	noiseSigma: [0, 0.2],
	occlusion: [0, 0.9],
	hueShift: [-180, 180],
	saturation: [0, 2],
	brightness: [0.2, 2],
	textureNoise: [0, 1],
	tint: [0, 1],
	maxDistractorAssets: 16,
	photorealMaxImages: 2000,
});

const CATALOG_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const CLASS_NAME_RE = /^[a-z][a-z0-9_]{0,47}$/;

export const DEFAULTS = Object.freeze({
	scene: { type: 'tabletop' },
	objects_per_image: [2, 6],
	randomize: {
		yaw_deg: [0, 360],
		tilt_deg: [0, 10],
		scale: [0.9, 1.1],
		light_intensity: [0.6, 1.6],
		color_temp_k: [3500, 7500],
		hdri: true,
		distractors: [0, 4],
		max_occlusion: 0.6,
		fov_deg: [40, 60],
		distance: [1.5, 4],
		elevation_deg: [15, 60],
		hue_shift_deg: [0, 0],
		saturation: [1, 1],
		brightness: [1, 1],
		texture_noise: [0, 0],
		tint: [0, 0],
	},
	distractor_assets: [],
	sensor: { channels: ['rgb', 'depth', 'normals', 'instance', 'semantic'], noise_sigma: 0 },
	images: 100,
	resolution: [640, 480],
	formats: ['coco', 'yolo', 'kitti'],
	photoreal: false,
});

function isObj(v) {
	return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function int(v) {
	return Number.isInteger(v);
}

/** Read a [lo, hi] range, accepting a bare number as a fixed value. */
function range(raw, [min, max], path, errors, fallback, { integer = false } = {}) {
	if (raw === undefined) return [...fallback];
	const pair = typeof raw === 'number' ? [raw, raw] : raw;
	if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((n) => typeof n === 'number' && Number.isFinite(n))) {
		errors.push(`${path} must be a number or a [min, max] pair of numbers.`);
		return [...fallback];
	}
	if (integer && !pair.every(int)) {
		errors.push(`${path} must hold whole numbers.`);
		return [...fallback];
	}
	const [lo, hi] = pair[0] <= pair[1] ? pair : [pair[1], pair[0]];
	if (lo < min || hi > max) {
		errors.push(`${path} must stay within ${min} to ${max} (got ${lo} to ${hi}).`);
		return [...fallback];
	}
	return [lo, hi];
}

function readSource(raw, path, errors, knownCatalog) {
	if (!isObj(raw) || !SOURCE_TYPES.includes(raw.type)) {
		errors.push(`${path}.type must be one of ${SOURCE_TYPES.join(', ')}.`);
		return null;
	}
	if (raw.type === 'catalog') {
		if (typeof raw.id !== 'string' || !CATALOG_ID_RE.test(raw.id)) {
			errors.push(`${path}.id must be a catalog id such as "vehicle_forklift_orange_a01".`);
			return null;
		}
		if (knownCatalog && !knownCatalog.has(raw.id)) {
			errors.push(`${path}.id "${raw.id}" is not in the asset catalog.`);
			return null;
		}
		return { type: 'catalog', id: raw.id };
	}
	if (raw.type === 'forge') {
		const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
		if (prompt.length < 3 || prompt.length > 600) {
			errors.push(`${path}.prompt must be 3 to 600 characters.`);
			return null;
		}
		return { type: 'forge', prompt };
	}
	let url;
	try {
		url = new URL(String(raw.url));
	} catch {
		url = null;
	}
	if (!url || url.protocol !== 'https:') {
		errors.push(`${path}.url must be a public https URL of a .glb.`);
		return null;
	}
	return { type: 'glb', url: url.href };
}

/**
 * Validate and normalize a recipe.
 * @param {unknown} input
 * @param {{ catalogIds?: Iterable<string> }} [opts] known catalog ids; when given an unknown catalog class is rejected
 * @returns {{ ok: boolean, recipe: object|null, errors: string[] }}
 */
export function validateRecipe(input, opts = {}) {
	const errors = [];
	if (!isObj(input)) return { ok: false, recipe: null, errors: ['The recipe must be a JSON object.'] };
	const known = opts.catalogIds ? new Set(opts.catalogIds) : null;

	if (input.version !== undefined && input.version !== RECIPE_VERSION) {
		errors.push(`version must be ${RECIPE_VERSION}.`);
	}
	const name = input.name === undefined ? '' : String(input.name).trim().slice(0, 80);

	const seed = input.seed === undefined ? 0 : input.seed;
	if (!int(seed) || seed < 0 || seed > 2 ** 31 - 1) errors.push('seed must be a whole number from 0 to 2147483647.');

	const classes = [];
	if (!Array.isArray(input.classes) || input.classes.length === 0) {
		errors.push('classes must list at least one class.');
	} else if (input.classes.length > LIMITS.maxClasses) {
		errors.push(`classes holds at most ${LIMITS.maxClasses} entries.`);
	} else {
		const seen = new Set();
		input.classes.forEach((c, i) => {
			const path = `classes[${i}]`;
			if (!isObj(c)) return errors.push(`${path} must be an object.`);
			if (typeof c.name !== 'string' || !CLASS_NAME_RE.test(c.name)) {
				return errors.push(`${path}.name must be lowercase letters, digits and underscores, starting with a letter.`);
			}
			if (seen.has(c.name)) return errors.push(`${path}.name "${c.name}" is used twice.`);
			seen.add(c.name);
			const source = readSource(c.source, `${path}.source`, errors, known);
			let weight = 1;
			if (c.weight !== undefined) {
				if (typeof c.weight !== 'number' || !(c.weight > 0) || c.weight > 100) {
					errors.push(`${path}.weight must be a number above 0 and at most 100.`);
				} else weight = c.weight;
			}
			if (source) classes.push({ id: classes.length + 1, name: c.name, source, weight });
		});
	}

	const sceneIn = input.scene === undefined ? DEFAULTS.scene : input.scene;
	let scene = { ...DEFAULTS.scene };
	if (!isObj(sceneIn) || !SCENES.includes(sceneIn.type)) {
		errors.push(`scene.type must be one of ${SCENES.join(', ')}.`);
	} else {
		scene = { type: sceneIn.type };
	}

	const objectsPerImage = range(input.objects_per_image, LIMITS.objectsPerImage, 'objects_per_image', errors, DEFAULTS.objects_per_image, { integer: true });

	const rIn = input.randomize === undefined ? {} : input.randomize;
	let randomize = { ...DEFAULTS.randomize };
	if (!isObj(rIn)) {
		errors.push('randomize must be an object.');
	} else {
		const d = DEFAULTS.randomize;
		randomize = {
			yaw_deg: range(rIn.yaw_deg, [0, 360], 'randomize.yaw_deg', errors, d.yaw_deg),
			tilt_deg: range(rIn.tilt_deg, LIMITS.tilt, 'randomize.tilt_deg', errors, d.tilt_deg),
			scale: range(rIn.scale, LIMITS.scale, 'randomize.scale', errors, d.scale),
			light_intensity: range(rIn.light_intensity, LIMITS.lightIntensity, 'randomize.light_intensity', errors, d.light_intensity),
			color_temp_k: range(rIn.color_temp_k, LIMITS.colorTemp, 'randomize.color_temp_k', errors, d.color_temp_k),
			hdri: d.hdri,
			distractors: range(rIn.distractors, LIMITS.distractors, 'randomize.distractors', errors, d.distractors, { integer: true }),
			max_occlusion: d.max_occlusion,
			fov_deg: range(rIn.fov_deg, LIMITS.fov, 'randomize.fov_deg', errors, d.fov_deg),
			distance: range(rIn.distance, LIMITS.distance, 'randomize.distance', errors, d.distance),
			elevation_deg: range(rIn.elevation_deg, LIMITS.elevation, 'randomize.elevation_deg', errors, d.elevation_deg),
			hue_shift_deg: range(rIn.hue_shift_deg, LIMITS.hueShift, 'randomize.hue_shift_deg', errors, d.hue_shift_deg),
			saturation: range(rIn.saturation, LIMITS.saturation, 'randomize.saturation', errors, d.saturation),
			brightness: range(rIn.brightness, LIMITS.brightness, 'randomize.brightness', errors, d.brightness),
			texture_noise: range(rIn.texture_noise, LIMITS.textureNoise, 'randomize.texture_noise', errors, d.texture_noise),
			tint: range(rIn.tint, LIMITS.tint, 'randomize.tint', errors, d.tint),
		};
		if (rIn.hdri !== undefined) {
			if (typeof rIn.hdri !== 'boolean') errors.push('randomize.hdri must be true or false.');
			else randomize.hdri = rIn.hdri;
		}
		if (rIn.max_occlusion !== undefined) {
			const o = rIn.max_occlusion;
			if (typeof o !== 'number' || o < LIMITS.occlusion[0] || o > LIMITS.occlusion[1]) {
				errors.push(`randomize.max_occlusion must be ${LIMITS.occlusion[0]} to ${LIMITS.occlusion[1]}.`);
			} else randomize.max_occlusion = o;
		}
	}

	// Unlabeled models dropped into the scene as clutter (segmentation id 0), drawn
	// in place of the procedural cubes and spheres when listed. Names key the
	// worker's asset map next to the class names, so they must not collide.
	const distractorAssets = [];
	if (input.distractor_assets !== undefined) {
		const list = input.distractor_assets;
		if (!Array.isArray(list)) {
			errors.push('distractor_assets must be a list of { name, source } entries.');
		} else if (list.length > LIMITS.maxDistractorAssets) {
			errors.push(`distractor_assets holds at most ${LIMITS.maxDistractorAssets} entries.`);
		} else {
			const taken = new Set(classes.map((c) => c.name));
			list.forEach((dIn, i) => {
				const path = `distractor_assets[${i}]`;
				if (!isObj(dIn)) return errors.push(`${path} must be an object.`);
				if (typeof dIn.name !== 'string' || !CLASS_NAME_RE.test(dIn.name)) {
					return errors.push(`${path}.name must be lowercase letters, digits and underscores, starting with a letter.`);
				}
				if (taken.has(dIn.name)) return errors.push(`${path}.name "${dIn.name}" is already a class or distractor name.`);
				taken.add(dIn.name);
				const source = readSource(dIn.source, `${path}.source`, errors, known);
				if (source) distractorAssets.push({ name: dIn.name, source });
			});
		}
	}

	const sIn = input.sensor === undefined ? {} : input.sensor;
	let sensor = { ...DEFAULTS.sensor, channels: [...DEFAULTS.sensor.channels] };
	if (!isObj(sIn)) {
		errors.push('sensor must be an object.');
	} else {
		if (sIn.channels !== undefined) {
			if (!Array.isArray(sIn.channels) || sIn.channels.length === 0 || !sIn.channels.every((c) => CHANNELS.includes(c))) {
				errors.push(`sensor.channels must be a non-empty list drawn from ${CHANNELS.join(', ')}.`);
			} else {
				const set = new Set(sIn.channels);
				set.add('rgb');
				sensor.channels = CHANNELS.filter((c) => set.has(c));
			}
		}
		if (sIn.noise_sigma !== undefined) {
			const s = sIn.noise_sigma;
			if (typeof s !== 'number' || s < LIMITS.noiseSigma[0] || s > LIMITS.noiseSigma[1]) {
				errors.push(`sensor.noise_sigma must be ${LIMITS.noiseSigma[0]} to ${LIMITS.noiseSigma[1]}.`);
			} else sensor.noise_sigma = s;
		}
	}

	let images = DEFAULTS.images;
	if (input.images !== undefined) {
		if (!int(input.images) || input.images < 1 || input.images > LIMITS.maxImages) {
			errors.push(`images must be a whole number from 1 to ${LIMITS.maxImages}.`);
		} else images = input.images;
	}

	let resolution = [...DEFAULTS.resolution];
	if (input.resolution !== undefined) {
		const r = input.resolution;
		const ok =
			Array.isArray(r) &&
			r.length === 2 &&
			r.every((n) => int(n) && n >= LIMITS.minResolution && n <= LIMITS.maxResolution);
		if (!ok) errors.push(`resolution must be [width, height], whole numbers from ${LIMITS.minResolution} to ${LIMITS.maxResolution}.`);
		else resolution = [...r];
	}

	let formats = [...DEFAULTS.formats];
	if (input.formats !== undefined) {
		if (!Array.isArray(input.formats) || input.formats.length === 0 || !input.formats.every((f) => FORMATS.includes(f))) {
			errors.push(`formats must be a non-empty list drawn from ${FORMATS.join(', ')}.`);
		} else formats = FORMATS.filter((f) => input.formats.includes(f));
	}

	let photoreal = false;
	if (input.photoreal !== undefined) {
		if (typeof input.photoreal !== 'boolean') errors.push('photoreal must be true or false.');
		else photoreal = input.photoreal;
	}
	if (photoreal && images <= LIMITS.maxImages && images > LIMITS.photorealMaxImages) {
		errors.push(`photoreal jobs hold at most ${LIMITS.photorealMaxImages} images.`);
	}
	if (photoreal && !sensor.channels.includes('depth')) sensor.channels = CHANNELS.filter((c) => c === 'depth' || sensor.channels.includes(c));

	if (errors.length) return { ok: false, recipe: null, errors };
	return {
		ok: true,
		errors: [],
		recipe: {
			version: RECIPE_VERSION,
			name,
			seed,
			classes,
			scene,
			objects_per_image: objectsPerImage,
			randomize,
			distractor_assets: distractorAssets,
			sensor,
			images,
			resolution,
			formats,
			photoreal,
		},
	};
}

/** The recipe with only the fields that change the pixels and labels, as stable JSON. */
export function canonicalRecipeJson(recipe) {
	const sort = (v) => {
		if (Array.isArray(v)) return v.map(sort);
		if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
		return v;
	};
	return JSON.stringify(sort(recipe));
}

/** Hex SHA-256 of the canonical recipe (WebCrypto: browser, Node 20+, Workers). */
export async function recipeHash(recipe) {
	const bytes = new TextEncoder().encode(canonicalRecipeJson(recipe));
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Published prices in USDC. Rendering is billed per 1,000 images, pro rata,
// with a floor so a one-image job never rounds to zero.
export const PRICING = Object.freeze({
	per_1000_images_usdc: 20,
	photoreal_per_1000_images_usdc: 100,
	auto_label_per_1000_images_usdc: 5,
	minimum_usdc: 0.5,
	free_preview_images: LIMITS.previewMaxImages,
});

const roundCents = (n) => Math.round(n * 100) / 100;

/** The quote for a normalized recipe. The browser preview is free and never quoted. */
export function quoteRecipe(recipe) {
	const k = recipe.images / 1000;
	const base = k * PRICING.per_1000_images_usdc;
	const photoreal = recipe.photoreal ? k * PRICING.photoreal_per_1000_images_usdc : 0;
	const total = Math.max(PRICING.minimum_usdc, roundCents(base + photoreal));
	return {
		images: recipe.images,
		base_usdc: roundCents(base),
		photoreal_usdc: roundCents(photoreal),
		total_usdc: total,
		minimum_applied: total === PRICING.minimum_usdc && base + photoreal < PRICING.minimum_usdc,
		currency: 'USDC',
		rail: 'solana',
	};
}

export function quoteAutoLabel(imageCount) {
	const raw = (imageCount / 1000) * PRICING.auto_label_per_1000_images_usdc;
	return {
		images: imageCount,
		total_usdc: Math.max(PRICING.minimum_usdc, roundCents(raw)),
		currency: 'USDC',
		rail: 'solana',
	};
}
