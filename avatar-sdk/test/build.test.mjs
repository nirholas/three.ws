// @three-ws/avatar: what `npm run build` puts in dist/.
// =====================================================
// Checks the real build output, so run `npm run build` first. Every file
// package.json points at must exist, the bundle must register the component
// when it is imported, and it must not need files that are not published.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import webpack from 'webpack';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

test('every exported file exists after a build', () => {
	const targets = Object.values(pkg.exports).flatMap((entry) =>
		typeof entry === 'string' ? [entry] : Object.values(entry),
	);
	for (const target of targets) {
		assert.ok(existsSync(new URL(target, root)), `${target} is missing, run \`npm run build\` first`);
	}
});

test('importing the bundle registers <agent-3d>', async () => {
	const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://site.example/' });
	for (const key of Object.getOwnPropertyNames(window)) {
		if (!(key in globalThis)) globalThis[key] = window[key];
	}
	globalThis.window = window;

	const { Agent3DElement, defineElement } = await import('../dist/index.mjs');
	assert.equal(window.customElements.get('agent-3d'), Agent3DElement);
	assert.equal(typeof defineElement, 'function');
});

test('the bundle carries its web workers instead of loading extra files', () => {
	const code = readFileSync(new URL('dist/index.mjs', root), 'utf8');
	assert.doesNotMatch(code, /["'`]\/?assets\/[\w.-]+\.js["'`]/);
});

test('webpack bundles the package without missing files', async () => {
	const compiler = webpack({
		mode: 'development',
		devtool: false,
		context: fileURLToPath(root),
		entry: {
			element: `data:text/javascript,import '${pkg.name}'`,
			react: `data:text/javascript,import '${pkg.name}/react'`,
		},
		externals: { react: 'React' },
	});
	// The errors are all that matters here, so nothing is written to disk.
	compiler.hooks.shouldEmit.tap('test', () => false);
	const stats = await new Promise((resolve, reject) => {
		compiler.run((err, result) => (err ? reject(err) : resolve(result)));
	});
	assert.deepEqual(stats.compilation.errors.map((err) => err.message), []);
});

test('the runtime modules load on their own', async () => {
	const { PRESET_ROUTINES } = await import('../dist/runtime/choreography.js');
	const { SLOTS } = await import('../dist/runtime/animation-slots.js');
	assert.ok(PRESET_ROUTINES);
	assert.ok(SLOTS.includes('wave'));
});
