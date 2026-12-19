// Every module under api/ must parse as an ES module.
//
// A handler that fails to parse is not caught by the build (Vite never bundles
// api/), and server/index.mjs imports handlers lazily on their first request, so
// the server starts and only that route breaks. On 2026-12-15 a second
// `import { clientCountry }` landed in api/widgets/[id]/[action].js; every widget
// chat, duplicate and stats call answered 500 ("Identifier 'clientCountry' has
// already been declared") for four days, through two deploys, because no test
// imported that file. Parsing every file closes that gap for duplicate
// declarations and any other early syntax error, without running module code.

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

const ROOT = resolve(import.meta.dirname, '..');
const API = join(ROOT, 'api');

function jsFiles(dir) {
	const out = [];
	for (const ent of readdirSync(dir, { withFileTypes: true })) {
		if (ent.name === 'node_modules') continue;
		const p = join(dir, ent.name);
		if (ent.isDirectory()) out.push(...jsFiles(p));
		else if (/\.(m?js)$/.test(ent.name)) out.push(p);
	}
	return out;
}

describe('api modules', () => {
	it('every file under api/ parses as an ES module', () => {
		const files = jsFiles(API);
		expect(files.length).toBeGreaterThan(100);
		const broken = [];
		for (const file of files) {
			try {
				parse(readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
			} catch (err) {
				broken.push(`${relative(ROOT, file)}: ${err.message}`);
			}
		}
		expect(broken).toEqual([]);
	});
});
