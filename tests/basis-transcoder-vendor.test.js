// KTX2 (KHR_texture_basisu) textures are decoded by the Basis Universal
// transcoder. <model-viewer> 4.4.0 defaults to a 2021 build on gstatic.com whose
// emscripten glue calls `new Function(...)`, and the site CSP (script-src without
// 'unsafe-eval') blocks that inside the decoder worker. The result was a viewer
// that never fired `load` or `error` for any KTX2 model: the skeleton sat there
// forever. The transcoder is served from our own origin and every first-party
// viewer points model-viewer at it.
//
// The build three.js ships still compiles its embind invokers from strings
// (`newFunc(Function, ...)`), which no text search for `new Function(` catches,
// so the vendored copy is the three.js build with those two sites rewritten as
// closures, and the test below runs it the way the CSP does: in a V8 context
// that refuses to turn strings into code.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { compareVendoredTranscoder, patchNoEval, TARGET_DIR, FILES } from '../scripts/vendor-basis-transcoder.mjs';

// Load the vendored transcoder in a context where `Function('...')` and `eval`
// throw EvalError, exactly like a page or worker under script-src without
// 'unsafe-eval' (WebAssembly compilation stays allowed: 'wasm-unsafe-eval').
async function loadUnderNoEval() {
	const js = readFileSync(resolve(TARGET_DIR, 'basis_transcoder.js'), 'utf8');
	const wasmBinary = readFileSync(resolve(TARGET_DIR, 'basis_transcoder.wasm'));
	const sandbox = { console, setTimeout, clearTimeout, TextDecoder, URL };
	const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: true } });
	vm.runInContext(js, context, { filename: 'basis_transcoder.js' });
	expect(() => vm.runInContext('Function("return 1")()', context), 'the sandbox must refuse string code').toThrow();
	const basis = await vm.runInContext('BASIS', context)({ wasmBinary: new Uint8Array(wasmBinary) });
	return basis;
}

const root = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('vendored Basis Universal transcoder', () => {
	it('is the installed three.js build plus the no-eval rewrite, byte for byte', () => {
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
		expect(src).not.toMatch(/newFunc\(\s*Function\b/);
	});

	it('initialises and calls its bindings in a context that refuses string code', async () => {
		const basis = await loadUnderNoEval();
		// A free function, a class constructor, class methods and the destructor
		// all go through the embind invokers the CSP used to kill.
		expect(() => basis.initializeBasis()).not.toThrow();
		const RGBA32 = 13; // basist::transcoder_texture_format::cTFRGBA32, what KTX2Loader falls back to
		for (const fixture of ['2d_etc1s.ktx2', '2d_uastc.ktx2']) {
			const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures/ktx2', fixture)));
			const file = new basis.KTX2File(bytes);
			expect(file.isValid(), fixture).toBe(true);
			const width = file.getWidth();
			const height = file.getHeight();
			expect(width * height, fixture).toBeGreaterThan(0);
			expect(file.startTranscoding(), fixture).toBeTruthy();
			const size = file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32);
			expect(size, fixture).toBe(width * height * 4);
			const dst = new Uint8Array(size);
			expect(file.transcodeImage(dst, 0, 0, 0, RGBA32, 0, -1, -1), fixture).toBeTruthy();
			expect(dst.some((b) => b !== 0), `${fixture} transcoded to an all-zero image`).toBe(true);
			file.close();
			file.delete();
		}
		expect(() => basis.KTX2File(new Uint8Array(4), 1)).toThrow();
	});

	it('refuses to vendor a three build whose glue no longer matches the rewrite', () => {
		expect(() => patchNoEval('var BASIS = 1;')).toThrow(/craftInvokerFunction site/);
	});

	it('is the transcoder every first-party model-viewer loader registers', () => {
		for (const file of ['public/model-viewer-meshopt.js', 'src/shared/model-viewer-loader.js']) {
			const src = root(file);
			expect(src, `${file} does not point model-viewer at the vendored transcoder`).toContain('/vendor/basis/');
			expect(src, `${file} does not set ktx2TranscoderLocation`).toContain('ktx2TranscoderLocation');
		}
	});
});
