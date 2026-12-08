// A sub-project that ships its own ESLint flat config lints from its own tree
// with plugins installed only there. ESLint 10 looks configs up per directory,
// so if the root config does not ignore such a directory, `npm run lint` loads
// the nested config, fails to resolve its plugins, and crashes before linting
// anything. This pins that every tracked nested config is ignored at the root.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const nestedConfigs = execFileSync('git', ['ls-files', '-z', '--', ':(glob)**/eslint.config.*'], {
	cwd: root,
	encoding: 'utf8',
})
	.split('\0')
	.filter((p) => p && p.includes('/') && /\/eslint\.config\.(js|mjs|cjs|ts|mts|cts)$/.test(p));

describe('root ESLint config', () => {
	it('finds the nested sub-project configs it has to account for', () => {
		expect(nestedConfigs.length).toBeGreaterThan(0);
	});

	it('ignores every sub-project that ships its own flat config', async () => {
		// Pinning the root config file turns off the per-directory lookup, so
		// this asks only whether the root config ignores the directory, which
		// is what stops `eslint .` from descending into it.
		const eslint = new ESLint({
			cwd: root,
			overrideConfigFile: join(root, 'eslint.config.js'),
		});
		const linted = [];
		for (const config of nestedConfigs) {
			const probe = join(dirname(config), 'probe.js');
			if (!(await eslint.isPathIgnored(join(root, probe)))) linted.push(dirname(config));
		}
		expect(linted).toEqual([]);
	});
});

describe('root ESLint config and local build output', () => {
	// Both paths are gitignored and regenerated on every build: .cache holds
	// the Python venvs the avatar pipelines install (torch ships .mjs files),
	// and packages/vscode-3d/media/viewer.js is the extension's esbuild bundle.
	// `eslint .` walks the disk, not the git index, so on any machine that has
	// built either one the lint fails on code nobody here wrote.
	it.each([
		'.cache/mhr/venv/lib/site-packages/torch/utils/model_dump/preact.mjs',
		'packages/vscode-3d/media/viewer.js',
	])('ignores %s', async (path) => {
		const eslint = new ESLint({
			cwd: root,
			overrideConfigFile: join(root, 'eslint.config.js'),
		});
		expect(await eslint.isPathIgnored(join(root, path))).toBe(true);
	});
});
