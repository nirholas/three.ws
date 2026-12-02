#!/usr/bin/env node
/**
 * Low-code synthetic dataset recipes and staged curricula from the command line.
 *
 *   node scripts/synthetic-recipe.mjs presets
 *       List the ready-made curricula.
 *   node scripts/synthetic-recipe.mjs check <recipe.yaml|recipe.json> [--assets]
 *       Validate a recipe; errors and unknown-key warnings carry YAML line numbers.
 *       Prints the normalized recipe's quote. --assets also resolves every catalog
 *       class against the live asset catalog.
 *   node scripts/synthetic-recipe.mjs to-yaml <recipe.json>
 *       Print a JSON recipe as commented YAML.
 *   node scripts/synthetic-recipe.mjs curriculum <preset id|curriculum.yaml> [--images N] [--seed N] [--shards N] [--out DIR] [--assets]
 *       Build every stage of a curriculum. With --out, writes per stage
 *       stage-N.yaml and stage-N.recipe.json (or stage-N.shard-K.recipe.json with
 *       --shards), and with --assets an assets.json mapping each class and
 *       distractor model to its GLB
 *       URL: the two inputs of workers/synthetic-data/tools/local_run.py and of the
 *       worker's POST /jobs.
 *   node scripts/synthetic-recipe.mjs compare <before/report.json> <after/report.json>
 *       Line up the diversity sections of two finished datasets: per class, hue,
 *       saturation and brightness spread and how often clutter occludes objects.
 *
 * Exit code 1 when anything fails validation.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

import { quoteRecipe, validateRecipe } from '../src/synthetic/recipe.js';
import { parseRecipeYaml, recipeToYaml } from '../src/synthetic/recipe-yaml.js';
import { compareDiversity, formatComparison } from '../src/synthetic/diversity.js';
import { buildCurriculum, expandStage, FOCUS, parseCurriculumYaml, presetSpec, PRESETS } from '../src/synthetic/curriculum.js';

const CATALOG_API = (process.env.THREE_WS_ORIGIN || 'https://three.ws').replace(/\/+$/, '') + '/api/catalog';

function parseArgs(argv) {
	const positional = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) {
			positional.push(a);
			continue;
		}
		const [k, inline] = a.slice(2).split('=', 2);
		if (inline !== undefined) flags[k] = inline;
		else if (argv[i + 1] && !argv[i + 1].startsWith('--') && ['images', 'seed', 'shards', 'out'].includes(k)) flags[k] = argv[++i];
		else flags[k] = true;
	}
	return { positional, flags };
}

function wholeNumber(flags, key) {
	if (flags[key] === undefined) return undefined;
	const n = Number(flags[key]);
	if (!Number.isInteger(n) || n < 0) {
		console.error(`--${key} must be a whole number.`);
		process.exit(1);
	}
	return n;
}

function report(label, { errors = [], warnings = [] }) {
	for (const w of warnings) console.warn(`  warning: ${w}`);
	for (const e of errors) console.error(`  error: ${e}`);
	if (errors.length) console.error(`${label}: ${errors.length} error${errors.length === 1 ? '' : 's'}.`);
}

/** Resolve every class and distractor model to its GLB URL through the live catalog API. */
async function resolveAssets(recipes) {
	const assets = {};
	const problems = [];
	const seen = new Map();
	for (const recipe of recipes) {
		for (const c of [...recipe.classes, ...(recipe.distractor_assets || [])]) {
			if (assets[c.name] || seen.has(c.name)) continue;
			seen.set(c.name, true);
			if (c.source.type === 'glb') {
				assets[c.name] = c.source.url;
			} else if (c.source.type === 'catalog') {
				let res;
				try {
					res = await fetch(`${CATALOG_API}?id=${encodeURIComponent(`object:${c.source.id}`)}`);
				} catch (err) {
					problems.push(`${c.name}: the catalog at ${CATALOG_API} did not answer (${err.cause?.code || err.message}).`);
					continue;
				}
				const body = await res.json().catch(() => null);
				if (res.ok && body?.item?.url) assets[c.name] = body.item.url;
				else problems.push(`${c.name}: catalog id "${c.source.id}" not found (HTTP ${res.status}).`);
			} else {
				problems.push(`${c.name}: Forge model ("${c.source.prompt}"). Generate the GLB first (the generate-3d-model skill or POST /api/forge), then put its URL in assets.json under "${c.name}".`);
			}
		}
	}
	return { assets, problems };
}

function readText(path) {
	try {
		return readFileSync(resolve(path), 'utf8');
	} catch (err) {
		console.error(`Cannot read ${path}: ${err.code || err.message}`);
		process.exit(1);
	}
}

function printQuote(recipe) {
	const q = quoteRecipe(recipe);
	return `${q.images} images, ${q.total_usdc} ${q.currency} on ${q.rail}${q.minimum_applied ? ' (minimum)' : ''}`;
}

async function cmdCheck(path, flags) {
	if (!path) return usage();
	const text = readText(path);
	let result;
	if (extname(path).toLowerCase() === '.json') {
		let data;
		try {
			data = JSON.parse(text);
		} catch (err) {
			report(path, { errors: [`not valid JSON: ${err.message}`] });
			return 1;
		}
		result = { ...validateRecipe(data), warnings: [] };
	} else {
		result = parseRecipeYaml(text);
	}
	report(path, result);
	if (!result.ok) return 1;
	console.log(`${path}: valid. ${result.recipe.classes.length} classes, scene ${result.recipe.scene.type}, ${printQuote(result.recipe)}.`);
	if (flags.assets) {
		const { assets, problems } = await resolveAssets([result.recipe]);
		for (const [name, url] of Object.entries(assets)) console.log(`  ${name}: ${url}`);
		for (const p of problems) console.error(`  unresolved: ${p}`);
	}
	return 0;
}

function cmdToYaml(path) {
	if (!path) return usage();
	let data;
	try {
		data = JSON.parse(readText(path));
	} catch (err) {
		console.error(`${path} is not valid JSON: ${err.message}`);
		return 1;
	}
	const v = validateRecipe(data);
	report(path, v);
	if (!v.ok) return 1;
	process.stdout.write(recipeToYaml(v.recipe));
	return 0;
}

async function cmdCurriculum(source, flags) {
	if (!source) return usage();
	const opts = { images_per_stage: wholeNumber(flags, 'images'), seed: wholeNumber(flags, 'seed') };
	const shards = wholeNumber(flags, 'shards') ?? 1;
	let built;
	if (Object.hasOwn(PRESETS, source)) built = buildCurriculum(presetSpec(source), opts);
	else built = parseCurriculumYaml(readText(source), opts);
	report(source, built);
	if (!built.ok) return 1;

	const { curriculum } = built;
	console.log(`${curriculum.name}: ${curriculum.stages.length} stages, seed ${curriculum.seed}`);
	const allRecipes = [];
	const files = [];
	for (const stage of curriculum.stages) {
		const widened = stage.widened.map((k) => k.replace(/^(randomize|sensor)\./, '')).join(', ');
		console.log(`  ${stage.index}. ${stage.name} [${stage.focus}] widens ${widened}; ${printQuote(stage.recipe)}`);
		const split = expandStage(stage.recipe, shards);
		report(`stage ${stage.index}`, split);
		if (!split.ok) return 1;
		allRecipes.push(...split.shards);
		if (shards === 1) files.push([`stage-${stage.index}.recipe.json`, stage.recipe]);
		else split.shards.forEach((r, k) => files.push([`stage-${stage.index}.shard-${k + 1}.recipe.json`, r]));
		files.push([`stage-${stage.index}.yaml`, recipeToYaml(stage.recipe, { header: `${curriculum.name}, stage ${stage.index} of ${curriculum.stages.length}: ${stage.name}.\n${FOCUS[stage.focus]}.\nValidate with: node scripts/synthetic-recipe.mjs check <file>` })]);
	}
	const total = curriculum.stages.reduce((n, s) => n + s.recipe.images, 0);
	console.log(`  total ${total} images`);

	let assetsOk = true;
	if (flags.assets) {
		const { assets, problems } = await resolveAssets(allRecipes);
		for (const [name, url] of Object.entries(assets)) console.log(`  asset ${name}: ${url}`);
		for (const p of problems) console.error(`  unresolved: ${p}`);
		files.push(['assets.json', assets]);
		assetsOk = !problems.some((p) => !p.includes('Forge model'));
	}
	if (flags.out) {
		const dir = resolve(String(flags.out));
		mkdirSync(dir, { recursive: true });
		for (const [name, body] of files) writeFileSync(join(dir, name), typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);
		console.log(`  wrote ${files.length} files to ${dir}`);
	}
	return assetsOk ? 0 : 1;
}

function cmdPresets() {
	for (const [id, spec] of Object.entries(PRESETS)) {
		const built = buildCurriculum(presetSpec(id));
		const stages = built.ok ? built.curriculum.stages.map((s) => s.name).join(' > ') : built.errors.join('; ');
		console.log(`${id}: ${spec.name}. ${stages}`);
	}
	return 0;
}

function cmdCompare(before, after) {
	if (!before || !after) return usage();
	const parse = (path) => {
		try {
			return JSON.parse(readText(path));
		} catch (err) {
			console.error(`${path} is not JSON: ${err.message}`);
			process.exit(1);
		}
	};
	const result = compareDiversity(parse(before), parse(after));
	for (const line of formatComparison(result)) (result.ok ? console.log : console.error)(line);
	return result.ok ? 0 : 1;
}

function usage() {
	console.error('Usage: node scripts/synthetic-recipe.mjs presets | check <file> [--assets] | to-yaml <file.json> | curriculum <preset|file.yaml> [--images N] [--seed N] [--shards N] [--out DIR] [--assets] | compare <before/report.json> <after/report.json>');
	return 1;
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const [cmd, arg, arg2] = positional;
const commands = {
	presets: () => cmdPresets(),
	check: () => cmdCheck(arg, flags),
	'to-yaml': () => cmdToYaml(arg),
	curriculum: () => cmdCurriculum(arg, flags),
	compare: () => cmdCompare(arg, arg2),
};
process.exitCode = await (commands[cmd] || usage)();
