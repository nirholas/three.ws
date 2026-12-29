#!/usr/bin/env node
/**
 * Build @three-ws/assistant.
 *
 * Two artifacts:
 *   dist/assistant.mjs:        ESM entry for npm / bundler consumers.
 *                               `import ThreeAssistant from '@three-ws/assistant'`.
 *   dist/assistant.global.js:  self-contained IIFE for a one-tag CDN
 *                               `<script src=".../assistant/v1.js" async>`.
 *                               Binds to its own origin, sets window.ThreeAssistant,
 *                               and auto-mounts from the tag's data-* attributes.
 *
 * The loader has zero runtime dependencies (the 3D avatar, chat, and TTS all
 * run in the hosted iframe), so nothing is left external.
 */

import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, 'dist');
mkdirSync(outDir, { recursive: true });

const common = {
	bundle: true,
	sourcemap: true,
	target: ['es2020'],
	logLevel: 'info',
};

// 1) ESM entry for npm / bundlers.
await build({
	...common,
	entryPoints: [resolve(here, 'src/index.js')],
	format: 'esm',
	outfile: resolve(outDir, 'assistant.mjs'),
});

// 2) Self-contained IIFE for a classic one-tag <script> embed.
await build({
	...common,
	entryPoints: [resolve(here, 'src/global.js')],
	format: 'iife',
	minify: true,
	outfile: resolve(outDir, 'assistant.global.js'),
	banner: { js: '/* @three-ws/assistant, https://three.ws/assistant */' },
});

console.log('[assistant] built dist/assistant.mjs, dist/assistant.global.js');
