// Input paths: absolute, or relative to the server's working directory. `~` is
// not expanded, so the example calls in docs/blender-mcp.md must not use it.
//
// Run: node --test packages/blender-mcp/test/paths.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resolveInput } from '../src/lib/paths.js';

test('resolveInput takes absolute and working-directory paths and does not expand ~', async (t) => {
	const home = await mkdtemp(path.join(os.tmpdir(), 'blender-mcp-paths-'));
	const previous = { cwd: process.cwd(), home: process.env.HOME };
	t.after(async () => {
		process.chdir(previous.cwd);
		if (previous.home === undefined) delete process.env.HOME;
		else process.env.HOME = previous.home;
		await rm(home, { recursive: true, force: true });
	});
	process.env.HOME = home;
	process.chdir(home);
	const file = path.join(process.cwd(), 'character.fbx');
	await writeFile(file, 'fbx');

	assert.equal(await resolveInput(file), file);
	assert.equal(await resolveInput('character.fbx'), file);
	await assert.rejects(resolveInput('~/character.fbx'), { code: 'input_not_found' });
});

test('example calls in the guide use paths the server can resolve', async () => {
	const guide = await readFile(new URL('../../../docs/blender-mcp.md', import.meta.url), 'utf8');
	const paths = [...guide.matchAll(/"(?:input|output|image)":\s*"([^"]+)"/g)].map((m) => m[1]);
	assert.ok(paths.length > 0);
	assert.deepEqual(paths.filter((p) => p.startsWith('~')), []);
});
