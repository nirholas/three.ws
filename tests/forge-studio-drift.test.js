// Forge Studio (/forge-studio) once carried its own copy of almost every /forge
// module under src/forge-studio/. The copies drifted: fixes landed on one page
// and not the other, so the same refusal, limit or failure read differently
// depending on which page you were on. The copies with no Studio behavior left
// were deleted and Studio now loads the main module; what remains is listed
// below with the reason it exists.
//
// This test fails when src/forge-studio/X.js and src/X.js both exist and differ,
// unless the pair is listed here. A listed pair that no longer exists fails too,
// so the list stays true. A file listed as a shim must stay a pure import of
// its namesake: no functions, no classes, no behavior of its own.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const STUDIO_DIR = resolve(ROOT, 'src/forge-studio');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

// Pairs that differ on purpose, one line each on why.
const INTENTIONAL = {
	'forge.js':
		'Studio composer: one page for text, photos, sketch, remix and avatar modes; reads refusals through src/forge-submit-refusal.js like /forge.',
	'create-prompt.js':
		'Avatar mode of Studio: cp-* ids under #studio-avatar and nothing runs until the tab opens; failure copy is src/shared/avatar-prompt-errors.js.',
	'forge-dropzone.js': 'Shim: Studio takes four reference views to /forge\'s six; behavior is src/shared/forge-dropzone.js.',
	'forge-optimize.js': 'Shim: loads src/forge-optimize.js so Studio and /forge share one Optimize panel.',
	'forge-pay.js': 'Shim: re-exports src/forge-pay.js so the $THREE sheet is one module.',
	'forge-stylize.js': 'Shim: loads src/forge-stylize.js so Studio and /forge share one Stylize panel.',
};

// Shims and the module they must import.
const SHIMS = {
	'forge-dropzone.js': '../shared/forge-dropzone.js',
	'forge-optimize.js': '../forge-optimize.js',
	'forge-pay.js': '../forge-pay.js',
	'forge-stylize.js': '../forge-stylize.js',
};

const studioFiles = readdirSync(STUDIO_DIR).filter((f) => f.endsWith('.js'));
const pairs = studioFiles.filter((f) => existsSync(resolve(ROOT, 'src', f)));

describe('Forge Studio copies of /forge modules', () => {
	for (const file of pairs) {
		it(`src/forge-studio/${file} matches src/${file} or is listed with a reason`, () => {
			const same = read(`src/forge-studio/${file}`) === read(`src/${file}`);
			if (same) return;
			expect(
				INTENTIONAL[file],
				`src/forge-studio/${file} differs from src/${file}. Port the fix to both, delete the Studio copy and load src/${file}, or list the pair in INTENTIONAL with a one-line reason.`,
			).toBeTruthy();
		});
	}

	it('lists only pairs that still exist', () => {
		for (const file of Object.keys(INTENTIONAL)) {
			expect(pairs, `INTENTIONAL lists ${file}, but src/forge-studio/${file} and src/${file} are not both present`).toContain(file);
		}
	});

	it('gives every listed pair a one-line reason', () => {
		for (const [file, reason] of Object.entries(INTENTIONAL)) {
			expect(reason.trim().length, file).toBeGreaterThan(20);
			expect(reason, file).not.toContain('\n');
		}
	});

	for (const [file, target] of Object.entries(SHIMS)) {
		it(`src/forge-studio/${file} stays a pure import of ${target}`, () => {
			const code = read(`src/forge-studio/${file}`)
				.split('\n')
				.filter((line) => !/^\s*\/\//.test(line) && line.trim())
				.join('\n');
			expect(code).toContain(`'${target}'`);
			expect(code).not.toMatch(/\bfunction\b|\bclass\b|=>|\bconst\b|\blet\b|\bvar\b/);
		});
	}
});
