// `npm install && npm run build` in this folder has to work without any other
// folder of the repository, so no source file may import from outside it.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

describe('package imports', () => {
	it('stay inside packages/agent-3d', () => {
		const outside = [];
		for (const name of readdirSync(resolve(ROOT, 'src'), { recursive: true })) {
			if (!/\.m?js$/.test(name)) continue;
			const file = resolve(ROOT, 'src', name);
			for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
				if (!resolve(dirname(file), spec).startsWith(ROOT + sep)) outside.push(`src/${name}: ${spec}`);
			}
		}
		expect(outside).toEqual([]);
	});
});
