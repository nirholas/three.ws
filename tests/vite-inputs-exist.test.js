// Every HTML page vite.config.js names as a build input must exist in the
// tree. A missing one works on the author's machine (the file is there, just
// uncommitted) and breaks `vite build` on every clean clone, which is how
// commit 2a307af0 broke the build with pages/wonder.html.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = readFileSync(resolve(root, 'vite.config.js'), 'utf8');
const inputs = [...new Set([...config.matchAll(/resolve\(__dirname, '([^']+\.html)'\)/g)].map((m) => m[1]))];

describe('vite.config.js HTML inputs', () => {
	it('finds the page inputs', () => {
		expect(inputs.length).toBeGreaterThan(100);
	});

	it('names only pages that exist', () => {
		expect(inputs.filter((p) => !existsSync(resolve(root, p)))).toEqual([]);
	});
});
