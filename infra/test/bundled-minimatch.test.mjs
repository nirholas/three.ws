// Guards patches/aws-cdk-lib++minimatch+11.0.9.patch.
//
// aws-cdk-lib bundles minimatch 11.0.9 inside its own tarball, so an npm
// override cannot replace it, and no aws-cdk-lib release bundles a fixed copy
// yet. 11.0.9 has GHSA-3924-r96c-gp9w: a `__proto__` key in one caller's
// options poisons the shared matcher cache, and every later option-less caller
// matching the same pattern inherits that caller's options (for example
// case-insensitive matching). The patch applies the minimatch 11.0.10 fix.
// If the patch is dropped, these tests fail.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

// Resolve minimatch exactly as aws-cdk-lib does, so the test covers the bundled
// copy rather than any hoisted one.
const fromCdk = createRequire(createRequire(import.meta.url).resolve('aws-cdk-lib/package.json'));
const pkgDir = dirname(fromCdk.resolve('minimatch/package.json'));

const builds = [
	['commonjs build', async () => fromCdk('minimatch').minimatch],
	['esm build', async () => (await import(pathToFileURL(join(pkgDir, 'dist/esm/index.js')).href)).minimatch],
];

for (const [label, load] of builds) {
	describe(`aws-cdk-lib's bundled minimatch, ${label}`, () => {
		test('a __proto__ options key does not leak into a later option-less match', async () => {
			const minimatch = await load();
			const smuggled = JSON.parse('{"__proto__":{"nocase":true}}');
			minimatch('FOO-PROTO.TXT', 'foo-proto.txt', smuggled);
			assert.equal(minimatch('FOO-PROTO.TXT', 'foo-proto.txt'), false);
		});

		test('real options still apply, and only to the caller that passed them', async () => {
			const minimatch = await load();
			assert.equal(minimatch('FOO-OWN.TXT', 'foo-own.txt', { nocase: true }), true);
			assert.equal(minimatch('FOO-OWN.TXT', 'foo-own.txt'), false);
		});

		test('options inherited through a prototype are still honoured', async () => {
			const minimatch = await load();
			assert.equal(minimatch('FOO-INH.TXT', 'foo-inh.txt', Object.create({ nocase: true })), true);
			assert.equal(minimatch('FOO-INH.TXT', 'foo-inh.txt'), false);
		});

		test('ordinary globs match as before', async () => {
			const minimatch = await load();
			assert.equal(minimatch('src/a/b.ts', 'src/**/*.ts'), true);
			assert.equal(minimatch('src/a/b.js', 'src/**/*.ts'), false);
			assert.equal(minimatch('.env', '*'), false);
			assert.equal(minimatch('.env', '*', { dot: true }), true);
		});
	});
}
