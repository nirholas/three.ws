#!/usr/bin/env node
/**
 * Vendor the Basis Universal (KTX2) transcoder into public/vendor/basis/.
 *
 * <model-viewer> 4.4.0 loads KTX2 textures through three's KTX2Loader, which
 * fetches `basis_transcoder.js` + `basis_transcoder.wasm` from
 * `ModelViewerElement.ktx2TranscoderLocation` and runs them in a blob worker.
 * The default location is a 2021 gstatic build whose emscripten glue calls
 * `new Function(...)`. Our CSP has no 'unsafe-eval' (only 'wasm-unsafe-eval'),
 * so that worker died on an EvalError and the viewer never fired `load` or
 * `error`: any KTX2 model sat on the loading skeleton forever.
 *
 * The transcoder three.js ships (node_modules/three/examples/jsm/libs/basis/)
 * is a current build with no eval, so it is served from our own origin and the
 * shared loaders (public/model-viewer-meshopt.js, src/shared/model-viewer-loader.js)
 * point model-viewer at it. Same pattern as scripts/vendor-meshopt-decoder.mjs.
 *
 *   node scripts/vendor-basis-transcoder.mjs           # copy what differs
 *   node scripts/vendor-basis-transcoder.mjs --check   # exit 1 if anything differs
 *
 * `--check` is what tests/basis-transcoder-vendor.test.js asserts, so a three
 * upgrade that leaves the vendored copy behind fails `npm test`.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
export const SOURCE_DIR = path.join(ROOT, 'node_modules/three/examples/jsm/libs/basis');
export const TARGET_DIR = path.join(ROOT, 'public/vendor/basis');
export const FILES = Object.freeze(['basis_transcoder.js', 'basis_transcoder.wasm']);

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p) : null);

/** @returns {{ inSync: boolean, files: Record<string, { inSync: boolean, source: Buffer|null, target: Buffer|null }> }} */
export function compareVendoredTranscoder() {
	const files = {};
	for (const name of FILES) {
		const source = read(path.join(SOURCE_DIR, name));
		const target = read(path.join(TARGET_DIR, name));
		files[name] = { inSync: Boolean(source && target && sha(source) === sha(target)), source, target };
	}
	return { inSync: FILES.every((n) => files[n].inSync), files };
}

function main() {
	const check = process.argv.includes('--check');
	const { inSync, files } = compareVendoredTranscoder();
	const rel = (p) => path.relative(ROOT, p);
	for (const name of FILES) {
		if (!files[name].source) {
			console.error(`[vendor-basis] source missing: ${rel(path.join(SOURCE_DIR, name))} (run npm install)`);
			process.exit(1);
		}
	}
	if (inSync) {
		console.log(`[vendor-basis] up to date: ${rel(TARGET_DIR)}/`);
		return;
	}
	if (check) {
		const stale = FILES.filter((n) => !files[n].inSync).join(', ');
		console.error(`[vendor-basis] ${rel(TARGET_DIR)}/ is stale (${stale}). Run \`npm run vendor:basis\` and commit the result.`);
		process.exit(1);
	}
	fs.mkdirSync(TARGET_DIR, { recursive: true });
	for (const name of FILES) {
		if (files[name].inSync) continue;
		fs.writeFileSync(path.join(TARGET_DIR, name), files[name].source);
		console.log(`[vendor-basis] wrote ${rel(path.join(TARGET_DIR, name))} (${files[name].source.length} bytes)`);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
