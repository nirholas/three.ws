// Low-code dataset recipes: the same recipe document as recipe.js, written as
// YAML so a person can edit it in any text editor without touching code. YAML
// is parsed into plain data and handed to validateRecipe unchanged, so the
// YAML lane can never accept something the JSON lane rejects. On top of the
// validator this module adds what a hand-edited file needs: line numbers on
// every error, and a warning (with a spelling suggestion) for any key the
// validator would silently ignore, such as `randomise:` or `fov:`.

import { Document, LineCounter, isMap, isSeq, parseDocument } from 'yaml';

import { validateRecipe } from './recipe.js';

/** Largest YAML source accepted, in bytes. Recipes are a few hundred bytes. */
export const MAX_YAML_BYTES = 64 * 1024;

// Aliases are legal YAML, but expanding them is how a tiny file becomes a huge
// object. Recipes never need more than a handful.
const MAX_ALIASES = 50;

/** Every key the recipe schema reads, by where it may appear. */
export const RECIPE_KEYS = Object.freeze({
	root: ['version', 'name', 'seed', 'classes', 'scene', 'objects_per_image', 'randomize', 'distractor_assets', 'sensor', 'images', 'resolution', 'formats', 'photoreal'],
	class: ['name', 'source', 'weight'],
	distractor: ['name', 'source'],
	source: ['type', 'id', 'prompt', 'url'],
	scene: ['type'],
	randomize: ['yaw_deg', 'tilt_deg', 'scale', 'light_intensity', 'color_temp_k', 'hdri', 'distractors', 'max_occlusion', 'fov_deg', 'distance', 'elevation_deg', 'hue_shift_deg', 'saturation', 'brightness', 'texture_noise', 'tint'],
	sensor: ['channels', 'noise_sigma'],
});

/** Levenshtein distance, early-exiting once it passes `cap`. */
function editDistance(a, b, cap) {
	if (Math.abs(a.length - b.length) > cap) return cap + 1;
	let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		let best = i;
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
			if (cur[j] < best) best = cur[j];
		}
		if (best > cap) return cap + 1;
		prev = cur;
	}
	return prev[b.length];
}

/** The closest known key to a misspelt one, or null when nothing is close. */
export function suggestKey(key, known) {
	const k = String(key).toLowerCase();
	let best = null;
	let bestD = Infinity;
	for (const cand of known) {
		const d = cand.startsWith(k) || k.startsWith(cand) ? 1 : editDistance(k, cand, 3);
		if (d < bestD) {
			best = cand;
			bestD = d;
		}
	}
	return bestD <= Math.max(2, Math.floor(k.length / 3)) ? best : null;
}

/** Turn a validator path such as `classes[0].source.id` into ['classes', 0, 'source', 'id']. */
function pathParts(path) {
	const parts = [];
	for (const seg of path.split('.')) {
		const m = seg.match(/^([a-z_]+)((?:\[\d+\])*)$/);
		if (!m) return null;
		parts.push(m[1]);
		for (const idx of m[2].matchAll(/\[(\d+)\]/g)) parts.push(Number(idx[1]));
	}
	return parts;
}

/** 1-based line of the deepest node that exists along `parts`. */
function lineOf(doc, counter, parts) {
	for (let n = parts.length; n > 0; n--) {
		const node = doc.getIn(parts.slice(0, n), true);
		if (node && Array.isArray(node.range)) return counter.linePos(node.range[0]).line;
		// A key can exist with a null value; point at the key itself.
		const parent = n > 1 ? doc.getIn(parts.slice(0, n - 1), true) : doc.contents;
		if (isMap(parent)) {
			const pair = parent.items.find((p) => p.key && p.key.value === parts[n - 1]);
			if (pair?.key?.range) return counter.linePos(pair.key.range[0]).line;
		}
	}
	return null;
}

/**
 * Prefix a message that starts with a field path (`randomize.fov_deg must ...`)
 * with the line that field sits on in the parsed YAML, when it can be found.
 */
export function locate(doc, counter, message) {
	const head = message.match(/^([a-z_]+(?:\[\d+\])*(?:\.[a-z_]+(?:\[\d+\])*)*) /);
	const parts = head && pathParts(head[1]);
	const line = parts ? lineOf(doc, counter, parts) : null;
	return line ? `line ${line}: ${message}` : message;
}

/** Warnings for keys the schema does not read, walking the YAML map nodes. */
function unknownKeyWarnings(node, scope, counter, path, out) {
	if (!isMap(node)) return;
	const known = RECIPE_KEYS[scope];
	for (const pair of node.items) {
		const key = pair.key?.value;
		if (typeof key !== 'string') continue;
		const where = path ? `${path}.${key}` : key;
		if (!known.includes(key)) {
			const line = pair.key.range ? counter.linePos(pair.key.range[0]).line : null;
			const hint = suggestKey(key, known);
			out.push(`${line ? `line ${line}: ` : ''}${where} is not a recipe field and is ignored${hint ? ` (did you mean ${hint}?)` : ''}.`);
			continue;
		}
		const value = pair.value;
		if (scope === 'root' && (key === 'classes' || key === 'distractor_assets') && isSeq(value)) {
			const itemScope = key === 'classes' ? 'class' : 'distractor';
			value.items.forEach((item, i) => {
				unknownKeyWarnings(item, itemScope, counter, `${key}[${i}]`, out);
				if (isMap(item)) unknownKeyWarnings(item.get('source', true), 'source', counter, `${key}[${i}].source`, out);
			});
		} else if (scope === 'root' && RECIPE_KEYS[key]) {
			unknownKeyWarnings(value, key, counter, where, out);
		}
	}
}

/**
 * Parse YAML text into a plain object, reporting syntax errors with lines.
 * @returns {{ ok: boolean, data: unknown, doc: import('yaml').Document|null, counter: LineCounter|null, errors: string[] }}
 */
export function parseYamlSource(text) {
	if (typeof text !== 'string') return { ok: false, data: null, doc: null, counter: null, errors: ['The recipe must be YAML text.'] };
	const bytes = new TextEncoder().encode(text).length;
	if (bytes > MAX_YAML_BYTES) {
		return { ok: false, data: null, doc: null, counter: null, errors: [`The YAML is ${bytes} bytes; the limit is ${MAX_YAML_BYTES}.`] };
	}
	const counter = new LineCounter();
	const doc = parseDocument(text, { lineCounter: counter, prettyErrors: false, uniqueKeys: true });
	if (doc.errors.length) {
		const errors = doc.errors.map((e) => {
			const line = e.linePos?.[0]?.line ?? (Array.isArray(e.pos) ? counter.linePos(e.pos[0]).line : null);
			const msg = String(e.message).split('\n')[0];
			return line ? `line ${line}: ${msg}` : msg;
		});
		return { ok: false, data: null, doc, counter, errors };
	}
	let data;
	try {
		data = doc.toJS({ maxAliasCount: MAX_ALIASES });
	} catch (err) {
		return { ok: false, data: null, doc, counter, errors: [String(err.message || err).split('\n')[0]] };
	}
	if (data === null || typeof data !== 'object' || Array.isArray(data)) {
		return { ok: false, data: null, doc, counter, errors: ['The YAML must be a mapping of recipe fields (name:, classes:, randomize: and so on).'] };
	}
	return { ok: true, data, doc, counter, errors: [] };
}

/**
 * Parse and validate a YAML recipe.
 * @param {string} text YAML source
 * @param {{ catalogIds?: Iterable<string> }} [opts] passed straight to validateRecipe
 * @returns {{ ok: boolean, recipe: object|null, errors: string[], warnings: string[] }}
 */
export function parseRecipeYaml(text, opts = {}) {
	const parsed = parseYamlSource(text);
	if (!parsed.ok) return { ok: false, recipe: null, errors: parsed.errors, warnings: [] };
	const warnings = [];
	unknownKeyWarnings(parsed.doc.contents, 'root', parsed.counter, '', warnings);
	const result = validateRecipe(parsed.data, opts);
	return {
		ok: result.ok,
		recipe: result.recipe,
		errors: result.errors.map((m) => locate(parsed.doc, parsed.counter, m)),
		warnings,
	};
}

const SECTION_NOTES = {
	classes: ' What to label. source.type is catalog (id), forge (prompt) or glb (https url).',
	objects_per_image: ' Labeled objects per frame, [min, max].',
	randomize: ' Each range is [min, max] and is sampled per frame; a single number fixes it.',
	distractor_assets: ' Unlabeled models placed as clutter instead of procedural shapes. source as for classes.',
	sensor: ' Render passes written per frame; rgb is always on.',
	formats: ' Label formats written into the dataset zip.',
};

const isPair = (v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number');
const isScalarList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number');

/**
 * Write a recipe as commented, human-editable YAML. The output parses back to
 * the same normalized recipe through parseRecipeYaml.
 * @param {object} recipe normally a validated recipe; class ids are dropped because the validator assigns them
 * @param {{ header?: string }} [opts]
 */
export function recipeToYaml(recipe, opts = {}) {
	const plain = {
		...recipe,
		classes: Array.isArray(recipe.classes) ? recipe.classes.map(({ id: _id, ...c }) => c) : recipe.classes,
	};
	const doc = new Document(plain);
	const flowify = (node) => {
		if (isSeq(node)) {
			const values = node.toJSON();
			if (isPair(values) || isScalarList(values)) node.flow = true;
			else node.items.forEach(flowify);
		} else if (isMap(node)) {
			node.items.forEach((p) => flowify(p.value));
		}
	};
	flowify(doc.contents);
	for (const pair of doc.contents.items) {
		const note = SECTION_NOTES[pair.key.value];
		if (note) pair.key.commentBefore = note;
	}
	const header = opts.header ?? 'three.ws synthetic dataset recipe. Validate with: node scripts/synthetic-recipe.mjs check <file>';
	doc.commentBefore = header
		.split('\n')
		.map((l) => ` ${l}`)
		.join('\n');
	return doc.toString({ lineWidth: 0 });
}
