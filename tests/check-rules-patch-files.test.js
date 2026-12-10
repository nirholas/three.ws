// A package-manager patch (pnpm patchedDependencies, patch-package, a git
// format-patch kept beside a deploy) carries upstream source as context and
// removed lines. Those bytes are the upstream author's, and git sees every one
// of them as an added line of the .patch file, so check-rules used to report a
// vendor's commented-out line as ours. Only the lines the patch itself adds are
// authored here; this pins that check-rules scans exactly those.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPTS = path.resolve(import.meta.dirname, '..', 'scripts');

let repo;
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const run = (...args) => spawnSync(process.execPath, ['scripts/check-rules.mjs', ...args], { cwd: repo, encoding: 'utf8' });
const write = (rel, body) => {
	mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
	writeFileSync(path.join(repo, rel), body);
};

// Upstream context holds a commented-out statement; the patch adds a clean line.
const UPSTREAM_CONTEXT = [
	'diff --git a/lib/parse.js b/lib/parse.js',
	'index 1111111..2222222 100644',
	'--- a/lib/parse.js',
	'+++ b/lib/parse.js',
	'@@ -10,4 +10,5 @@ export function parse(input) {',
	'     // if(isOptional)',
	'-    return run(input);',
	'+    if (input.length > cap)',
	'+        return INVALID;',
	'     return run(input);',
	'',
].join('\n');

beforeEach(() => {
	repo = mkdtempSync(path.join(tmpdir(), 'check-rules-patch-'));
	git('init', '-q');
	git('config', 'user.email', 'test@example.invalid');
	git('config', 'user.name', 'test');
	mkdirSync(path.join(repo, 'scripts', 'lib'), { recursive: true });
	copyFileSync(path.join(SCRIPTS, 'check-rules.mjs'), path.join(repo, 'scripts', 'check-rules.mjs'));
	copyFileSync(path.join(SCRIPTS, 'lib', 'pq-scan.mjs'), path.join(repo, 'scripts', 'lib', 'pq-scan.mjs'));
	write('README.md', 'seed\n');
	git('add', '.');
	git('commit', '-q', '-m', 'test: seed repository');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('check-rules on patch files', () => {
	it('ignores upstream context and removed lines in a new patch', () => {
		write('patches/lib@1.0.0.patch', UPSTREAM_CONTEXT);
		const r = run();
		expect(r.stderr).not.toMatch(/commented-out-code/);
		expect(r.status).toBe(0);
	});

	it('ignores upstream context in a tracked patch that changes', () => {
		write('patches/lib@1.0.0.patch', UPSTREAM_CONTEXT);
		git('add', '.');
		git('commit', '-q', '-m', 'test: add the patch');
		write('patches/lib@1.0.0.patch', UPSTREAM_CONTEXT.replace('     // if(isOptional)', '     // if(isOptional)\n     // return run(fallback);'));
		const r = run();
		expect(r.stderr).not.toMatch(/commented-out-code/);
		expect(r.status).toBe(0);
	});

	it('still holds the lines a patch adds to the house rules', () => {
		write('patches/lib@1.0.0.patch', UPSTREAM_CONTEXT.replace('+        return INVALID;', '+        // return fallback(input);\n+        return INVALID; // \u2014 capped'));
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/patches\/lib@1\.0\.0\.patch:\d+\s+\[commented-out-code\]/);
		expect(r.stderr).toMatch(/\[em-dash\]/);
	});

	it('scans a non-patch file in full as before', () => {
		write('src/a.js', '// if(isOptional)\nexport const a = 1;\n');
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/src\/a\.js:1\s+\[commented-out-code\]/);
	});
});
