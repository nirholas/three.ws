// KTX2 (KHR_texture_basisu) textures are decoded by the Basis Universal
// transcoder. <model-viewer> 4.4.0 defaults to a 2021 build on gstatic.com whose
// emscripten glue calls `new Function(...)`, and the site CSP (script-src without
// 'unsafe-eval') blocks that inside the decoder worker. The result was a viewer
// that never fired `load` or `error` for any KTX2 model: the skeleton sat there
// forever. The transcoder three.js ships today has no eval in it, so it is served
// from our own origin and every first-party viewer points model-viewer at it.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareVendoredTranscoder, TARGET_DIR, FILES } from '../scripts/vendor-basis-transcoder.mjs';

const root = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('vendored Basis Universal transcoder', () => {
	it('matches the installed three.js build byte for byte', () => {
		const result = compareVendoredTranscoder();
		for (const file of FILES) {
			const r = result.files[file];
			expect(r.source, `three is not installed (${file})`).toBeTruthy();
			expect(r.target, `${TARGET_DIR}/${file} is missing; run npm run vendor:basis`).toBeTruthy();
		}
		expect(result.inSync, 'public/vendor/basis/ is stale; run npm run vendor:basis').toBe(true);
	});

	it('runs under a CSP without unsafe-eval', () => {
		const src = readFileSync(resolve(TARGET_DIR, 'basis_transcoder.js'), 'utf8');
		expect(src).not.toMatch(/new Function\s*\(/);
		expect(src).not.toMatch(/[^.\w$]eval\s*\(/);
	});

	it('is the transcoder every first-party model-viewer loader registers', () => {
		for (const file of ['public/model-viewer-meshopt.js', 'src/shared/model-viewer-loader.js']) {
			const src = root(file);
			expect(src, `${file} does not point model-viewer at the vendored transcoder`).toContain('/vendor/basis/');
			expect(src, `${file} does not set ktx2TranscoderLocation`).toContain('ktx2TranscoderLocation');
		}
	});
});
