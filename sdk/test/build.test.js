/**
 * The package builds on its own: runs the real build.mjs, then loads every
 * entry point package.json declares through both `import` and `require`.
 */

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

before(() => {
	execFileSync(process.execPath, [fileURLToPath(new URL('build.mjs', root))], { stdio: 'pipe' });
});

test('every exported file exists after a build', () => {
	const targets = Object.values(pkg.exports).flatMap((entry) =>
		typeof entry === 'string' ? [entry] : Object.values(entry),
	);
	for (const target of targets) {
		assert.ok(existsSync(new URL(target, root)), `${target} is missing`);
	}
});

test('require() and import give the same exports', async () => {
	const require = createRequire(import.meta.url);
	for (const entry of Object.values(pkg.exports)) {
		if (typeof entry === 'string') continue;
		const esm = await import(new URL(entry.import, root));
		const cjs = require(fileURLToPath(new URL(entry.require, root)));
		assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort(), entry.require);
	}
});
