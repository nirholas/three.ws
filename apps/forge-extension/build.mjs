#!/usr/bin/env node
// Builds an unpacked extension folder. Chrome does not allow code loaded from
// the web, so three.js is bundled into popup.js; everything else is copied.

import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, 'src');
const out = resolve(here, 'dist');
const bundled = new Set(['popup.js', 'model-view.js', 'icon.svg'].map((name) => resolve(src, name)));

rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true, filter: (file) => !bundled.has(file) });
cpSync(resolve(here, 'THIRD-PARTY-NOTICES.txt'), resolve(out, 'THIRD-PARTY-NOTICES.txt'));

await build({
	entryPoints: [resolve(src, 'popup.js')],
	outfile: resolve(out, 'popup.js'),
	bundle: true,
	minify: true,
	format: 'esm',
	target: 'chrome116',
	legalComments: 'eof',
	logLevel: 'warning',
});

console.log(`Built ${out}`);
