// Guards the <agent-3d> startup path (docs/site-performance.md, rule 13).
//
// three.ws pages load the code-split build of the element, so anything src/lib.js
// reaches through static imports is downloaded before an avatar can appear, and
// anything behind import() is fetched only when a feature uses it. These
// libraries were measured as dead weight on that path on 2026-12-01 (about
// 3 MB of the old 4.8 MB bundle between them) and are now loaded on demand.
// A new static import of one of them silently puts it back on every page.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = resolve(ROOT, 'src/lib.js');

const LAZY_ONLY = [
	{ name: 'ethers', test: (s) => s === 'ethers' || s.startsWith('ethers/') },
	{ name: '@solana/*', test: (s) => s.startsWith('@solana/') },
	{ name: '@gltf-transform/*', test: (s) => s.startsWith('@gltf-transform/') },
	{ name: '@chenglou/pretext', test: (s) => s.startsWith('@chenglou/pretext') },
	{ name: 'three/webgpu', test: (s) => s === 'three/webgpu' || s === 'three/tsl' },
];

// Static `import ... from`, `export ... from` and bare `import '...'`. A
// dynamic import() is deliberately not matched.
const STATIC_RE = /^[ \t]*(?:import|export)\s+(?:[^;'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm;

function stripComments(code) {
	return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function resolveLocal(fromFile, spec) {
	const base = resolve(dirname(fromFile), spec.split('?')[0]);
	for (const candidate of [base, `${base}.js`, `${base}.mjs`, resolve(base, 'index.js')]) {
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return null;
}

function staticGraph(entry) {
	const files = new Set();
	const bare = new Map();
	const queue = [entry];
	while (queue.length) {
		const file = queue.pop();
		if (files.has(file)) continue;
		files.add(file);
		if (!/\.(m?js)$/.test(file)) continue;
		const code = stripComments(readFileSync(file, 'utf8'));
		for (const m of code.matchAll(STATIC_RE)) {
			const spec = m[1];
			if (/^(https?:|data:)/.test(spec)) continue;
			if (spec.startsWith('.') || spec.startsWith('/')) {
				const target = resolveLocal(file, spec);
				if (target) queue.push(target);
			} else if (!bare.has(spec)) {
				bare.set(spec, file);
			}
		}
	}
	return { files, bare };
}

describe('<agent-3d> startup graph', () => {
	const { files, bare } = staticGraph(ENTRY);

	it('walks the real element graph', () => {
		expect(files.has(resolve(ROOT, 'src/element.js'))).toBe(true);
		expect(files.has(resolve(ROOT, 'src/viewer.js'))).toBe(true);
		expect(bare.has('three')).toBe(true);
	});

	it.each(LAZY_ONLY)('reaches $name only through import()', ({ test }) => {
		const offenders = [...bare].filter(([spec]) => test(spec)).map(([spec, file]) => `${spec} <- ${file.slice(ROOT.length + 1)}`);
		expect(offenders).toEqual([]);
	});
});
