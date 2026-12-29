// @three-ws/agent-ui: the package builds on its own.
// ===================================================
// Runs the real build.mjs, then checks that every file package.json points at
// exists and that the bundle exposes the same API as the source entry. Neither
// entry touches the DOM at import time, so plain `node --test` can load both.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

before(() => {
	execFileSync(process.execPath, [fileURLToPath(new URL('build.mjs', root))], { stdio: 'pipe' });
});

test('every exported file exists after a build', () => {
	const targets = Object.values(pkg.exports)
		.flatMap((entry) => (typeof entry === 'string' ? [entry] : Object.values(entry)))
		.filter((target) => !target.includes('*'));
	for (const target of targets) {
		assert.ok(existsSync(new URL(target, root)), `${target} is missing`);
	}
});

test('the bundle has the same exports as the source entry', async () => {
	const src = await import('../src/index.js');
	const bundle = await import('../dist/index.mjs');
	assert.deepEqual(Object.keys(bundle).sort(), Object.keys(src).sort());
	assert.equal(typeof bundle.createAgentUI, 'function');
});

test('the three peer range starts at a release that has everything the source uses', () => {
	const src = new URL('src/', root);
	const used = readdirSync(src).flatMap((file) =>
		[...readFileSync(new URL(file, src), 'utf8').matchAll(/\bTHREE\.(\w+)/g)].map((m) => m[1]),
	);
	assert.ok(used.includes('Timer'));
	for (const name of used) assert.ok(name in THREE, `three does not export ${name}`);

	// three first exported Timer from its main entry in r179.
	const minimum = Number(pkg.peerDependencies.three.match(/^>=0\.(\d+)\.0$/)?.[1]);
	assert.ok(minimum >= 179, `three ${pkg.peerDependencies.three} allows releases without Timer`);
});
