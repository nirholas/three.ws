import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SPECIES, SCHEMAS, CATEGORIES, KINDS, BUILDING_PRESETS, BUILDING_SCHEMA, LEAF_PROFILES, STRENGTHS, applySchema, cloneParams, createNoise3, createRng, createTileNoise, getParam, hashSeed, mutateParams, setParam, tileFbm, variationsOf } from '../src/index.js';
import { leafOutline, outlineBounds } from '../src/leaf-shapes.js';
import { safeName } from '../src/name.js';
import { byId } from './helpers.js';

// Reference values that must stay stable.
const GOLDEN = [0.04862403869628906, -0.47011910396436524, 0.18522464916085904];

const presets = [...SPECIES.map((s) => [s.id, s.params, SCHEMAS[s.params.kind]]), ...BUILDING_PRESETS.map((b) => [b.id, b.params, BUILDING_SCHEMA])];

test('a seed always gives the same numbers, another seed others', () => {
	const take = (seed) => {
		const rng = createRng(seed);
		return [rng.next(), rng.next(), rng.next()];
	};
	assert.deepEqual(take('oak:1'), take('oak:1'));
	assert.notDeepEqual(take('oak:1'), take('oak:2'));
	assert.equal(hashSeed(42), 42);
	assert.notEqual(hashSeed('a'), hashSeed('b'));
});

test('3D noise keeps its values from release to release', () => {
	const n = createNoise3('golden');
	const got = [n(0.5, 0.25, 0.75), n(-3.2, 1.7, 9.1), n(12.34, -5.6, 0.01)];
	GOLDEN.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 1e-12, `${got[i]} is not ${v}`));
	assert.equal(n(3, 4, 5), 0, 'zero on the lattice');
});

test('tile noise repeats at its period, also when a caller passes a fraction', () => {
	const t = createTileNoise('bark');
	for (const [x, y] of [
		[0.3, 0.7],
		[2.9, 1.1],
	]) {
		assert.ok(Math.abs(t(x + 8, y, 8, 4) - t(x, y, 8, 4)) < 1e-10);
		assert.ok(Math.abs(t(x, y + 4, 8, 4) - t(x, y, 8, 4)) < 1e-10);
	}
	for (const [u, v] of [
		[0.13, 0.4],
		[0.77, 0.92],
	]) {
		assert.ok(Math.abs(tileFbm(t, u + 1, v, 3.5, 2.4) - tileFbm(t, u, v, 3.5, 2.4)) < 1e-9);
		assert.ok(Math.abs(tileFbm(t, u, v + 1, 3.5, 2.4) - tileFbm(t, u, v, 3.5, 2.4)) < 1e-9);
	}
});

test('every leaf profile stays inside the unit leaf frame', () => {
	for (const { id } of LEAF_PROFILES) {
		const b = outlineBounds(leafOutline(id, 48));
		assert.ok(b.minY >= -0.01 && b.maxY <= 1.01 && b.minX >= -0.6 && b.maxX <= 0.6, id);
		assert.ok(b.maxX - b.minX > 0.02, id);
	}
});

test('the catalog has unique ids, known categories and a schema for each kind', () => {
	assert.equal(new Set(SPECIES.map((s) => s.id)).size, SPECIES.length);
	const categories = new Set(CATEGORIES.map((c) => c.id));
	for (const s of SPECIES) {
		assert.ok(categories.has(s.category), s.id);
		assert.ok(KINDS.includes(s.params.kind), s.id);
	}
	assert.deepEqual(Object.keys(SCHEMAS).sort(), [...KINDS].sort());
});

test('every preset passes through its own schema unchanged', () => {
	for (const [id, params, schema] of presets) {
		for (const { key } of schema) assert.notEqual(getParam(params, key), undefined, `${id}.${key}`);
		assert.deepEqual(applySchema(params, params, schema), params, id);
	}
});

test('applySchema keeps hostile values out', () => {
	const oak = byId('oak').params;
	const hostile = {
		kind: 'rock',
		height: 1e9,
		trunkRadius: NaN,
		branches: [1e9, '5', { length: 3 }],
		leafProfile: '__proto__',
		leafColor: 'url(https://example.com)',
		deciduous: 'yes',
		extra: 1,
	};
	const out = applySchema(oak, hostile, SCHEMAS.tree);
	const max = (key) => SCHEMAS.tree.find((c) => c.key === key).max;
	assert.equal(out.kind, 'tree');
	assert.equal(out.height, max('height'));
	assert.equal(out.trunkRadius, oak.trunkRadius);
	assert.deepEqual(out.branches, [max('branches.0'), oak.branches[1], oak.branches[2]]);
	assert.equal(out.leafProfile, oak.leafProfile);
	assert.equal(out.leafColor, oak.leafColor);
	assert.equal(out.deciduous, oak.deciduous);
	assert.equal(out.extra, undefined);
	for (const nothing of [null, undefined, 'x', 7, []]) assert.deepEqual(applySchema(oak, nothing, SCHEMAS.tree), oak);
});

test('setParam and cloneParams leave the source alone', () => {
	const p = byId('oak').params;
	const before = JSON.stringify(p);
	assert.equal(setParam(p, 'branches.1', 9).branches[1], 9);
	cloneParams(p).branches[0] = 99;
	assert.equal(JSON.stringify(p), before);
});

test('variations repeat for the same input, differ from each other and stay within the schema', () => {
	for (const [id, params, schema] of presets) {
		for (const { id: strength } of STRENGTHS) {
			const { params: child } = mutateParams(params, schema, 1, strength);
			assert.deepEqual(applySchema(child, child, schema), child, `${id} ${strength}`);
		}
	}
	const entry = { ...byId('oak'), seed: 'a' };
	const set = variationsOf(entry, SCHEMAS.tree, { count: 6 });
	assert.deepEqual(variationsOf(entry, SCHEMAS.tree, { count: 6 }), set);
	assert.equal(new Set(set.map((s) => JSON.stringify(s.entry.params))).size, 6);
	assert.equal(new Set(set.map((s) => s.entry.seed)).size, 6);
	assert.ok(set.every((s) => s.changed > 0 && Number.isInteger(s.entry.seed)));
	assert.notDeepEqual(variationsOf(entry, SCHEMAS.tree, { count: 6, round: 1 }), set);
});

test('a cactus without blooms does not grow some in a variation', () => {
	const params = byId('organ-pipe').params;
	for (let seed = 0; seed < 40; seed++) assert.equal(mutateParams(params, SCHEMAS.cactus, seed, 'wild').params.bloomColor, '');
});

test('file names keep letters and digits only', () => {
	assert.equal(safeName('../../etc/passwd'), 'etc_passwd');
	assert.equal(safeName('Chêne & <b>'), 'Che_ne_b');
	assert.equal(safeName(''), 'plant');
	assert.equal(safeName('x'.repeat(1e6)).length, 48);
});

test('the species entry point loads without three.js', () => {
	const file = fileURLToPath(new URL('../src/species.js', import.meta.url));
	const block = `import { registerHooks } from 'node:module'; registerHooks({ resolve(s, c, next) { if (s.startsWith('three')) throw new Error('three was imported'); return next(s, c); } }); const m = await import(process.argv[1]); console.log(m.SPECIES.length, m.applySchema({ height: 1 }, { height: 1e9 }, m.SCHEMAS.tree).height);`;
	const run = spawnSync(process.execPath, ['--input-type=module', '-e', block, file], { encoding: 'utf8' });
	assert.equal(run.stdout.trim(), `${SPECIES.length} ${SCHEMAS.tree.find((c) => c.key === 'height').max}`, run.stderr);
});
