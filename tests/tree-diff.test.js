// scripts/lib/tree-diff.mjs backs `npm run sync:repos:check`, which tells the
// owner which public mirrors are behind the monorepo before a push.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filesOf, treeDifference } from '../scripts/lib/tree-diff.mjs';

let root;
const tree = (name, files) => {
	const dir = join(root, name);
	for (const [rel, body] of Object.entries(files)) {
		mkdirSync(join(dir, rel, '..'), { recursive: true });
		writeFileSync(join(dir, rel), body);
	}
	return dir;
};

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'tree-diff-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('filesOf', () => {
	// Nested paths used to come back relative to their own folder, so
	// docs/.nojekyll read as .nojekyll and the check crashed with ENOENT (or
	// reported every mirror as drifted).
	it('lists nested files relative to the root, skipping .git', () => {
		const dir = tree('a', { 'README.md': 'x', 'docs/.nojekyll': '', 'src/lib/a.js': 'y', '.git/HEAD': 'z' });
		expect(filesOf(dir).sort()).toEqual(['README.md', 'docs/.nojekyll', 'src/lib/a.js']);
	});
});

describe('treeDifference', () => {
	const files = { 'README.md': '# a\n', 'docs/.nojekyll': '', 'src/index.js': 'export {};\n' };

	it('is null for identical nested trees', () => {
		expect(treeDifference(tree('s', files), tree('l', files))).toBeNull();
	});

	it('names the first changed, new or removed file', () => {
		const live = tree('l', files);
		expect(treeDifference(tree('s1', { ...files, 'src/index.js': 'export const a = 1;\n' }), live)).toBe('changed src/index.js');
		expect(treeDifference(tree('s2', { ...files, 'src/extra.js': '' }), live)).toBe('new src/extra.js');
		const { 'docs/.nojekyll': _, ...fewer } = files;
		expect(treeDifference(tree('s3', fewer), live)).toBe('removed docs/.nojekyll');
	});
});
