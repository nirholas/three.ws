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
 * is a current build, so it is served from our own origin and the shared
 * loaders (public/model-viewer-meshopt.js, src/shared/model-viewer-loader.js)
 * point model-viewer at it. Same pattern as scripts/vendor-meshopt-decoder.mjs.
 *
 * That build still has string code in it: emscripten's embind compiles every
 * bound function's invoker with `newFunc(Function, [...params, body])`, which
 * is `Function(...)` under another name, and the CSP kills the worker on the
 * very first binding it registers. Emscripten's own answer is the
 * DYNAMIC_EXECUTION=0 build, whose invokers are plain closures. `patchNoEval`
 * rewrites the two string-compiled sites (craftInvokerFunction and
 * __emval_get_method_caller) into those closures, so what is served is the
 * three.js build plus that rewrite and nothing else. Each site must match
 * exactly once: a three upgrade that changes the glue fails loudly here
 * instead of shipping a transcoder that dies under the CSP again.
 *
 *   node scripts/vendor-basis-transcoder.mjs           # copy what differs
 *   node scripts/vendor-basis-transcoder.mjs --check   # exit 1 if anything differs
 *
 * `--check` is what tests/basis-transcoder-vendor.test.js asserts, so a three
 * upgrade that leaves the vendored copy behind fails `npm test`, and the same
 * test runs the result in a V8 context that refuses string code.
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

// The closure invoker emscripten emits for DYNAMIC_EXECUTION=0, written against
// the names this glue already has in scope (throwBindingError, runDestructors).
// Same contract as the string-compiled one createJsInvoker builds: check the
// argument count, wire `this` and each argument, call into wasm, run the
// destructors, unwire the return value.
const NO_EVAL_INVOKER =
	'function noEvalInvoker(humanName,argTypes,isClassMethodFunc,needsDestructorStack,returns,cppInvokerFunc,cppTargetFunc){' +
	'var expected=argTypes.length-2;' +
	'return function(...args){' +
	'if(args.length!==expected){throwBindingError(`function ${humanName} called with ${args.length} arguments, expected ${expected}`)}' +
	'var destructors=needsDestructorStack?[]:null;var wired=[cppTargetFunc];var thisWired;' +
	'if(isClassMethodFunc){thisWired=argTypes[1]["toWireType"](destructors,this);wired.push(thisWired)}' +
	'for(var i=0;i<expected;++i){wired.push(argTypes[i+2]["toWireType"](destructors,args[i]))}' +
	'var rv=cppInvokerFunc(...wired);' +
	'if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){if(argTypes[i].destructorFunction!==null){argTypes[i].destructorFunction(i===1?thisWired:wired[isClassMethodFunc?i:i-1])}}}' +
	'if(returns){return argTypes[0]["fromWireType"](rv)}' +
	'}}';

const PATCHES = Object.freeze([
	{
		name: 'craftInvokerFunction',
		find: 'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);',
		replace: 'var invokerFn=noEvalInvoker(humanName,argTypes,isClassMethodFunc,needsDestructorStack,returns,cppInvokerFunc,cppTargetFunc);',
	},
	{
		name: 'noEvalInvoker definition',
		find: 'function craftInvokerFunction(',
		replace: `${NO_EVAL_INVOKER}function craftInvokerFunction(`,
	},
	{
		// emval method callers: read each argument from the wasm stack, then call
		// the method (kind 0, `this` = obj), the constructor (kind 1) or the
		// function (kind 2, first argument as `this`), exactly as the generated
		// `func.call(...)` / `new func(...)` body did.
		name: '__emval_get_method_caller',
		find: 'params.push(functionBody);var invokerFunction=newFunc(Function,params)(...args);',
		replace:
			'var invokerFunction=function(obj,func,destructorsRef,argsPtr){var offset=0;var callArgs=kind===0?[obj]:[];' +
			'for(var i=0;i<argCount;++i){callArgs.push(types[i].readValueFromPointer(argsPtr+offset));offset+=types[i]["argPackAdvance"]}' +
			'var rv=kind===1?Reflect.construct(func,callArgs):func.call(...callArgs);' +
			'if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}};',
	},
]);

/**
 * Rewrite the transcoder glue so nothing in it compiles strings into code.
 * @param {string} source three's basis_transcoder.js
 * @returns {string}
 */
export function patchNoEval(source) {
	let out = source;
	for (const { name, find, replace } of PATCHES) {
		const at = out.indexOf(find);
		if (at === -1 || out.indexOf(find, at + 1) !== -1) {
			throw new Error(`[vendor-basis] the ${name} site in three's basis_transcoder.js changed; update PATCHES in scripts/vendor-basis-transcoder.mjs`);
		}
		out = out.slice(0, at) + replace + out.slice(at + find.length);
	}
	if (/newFunc\(\s*Function\b|new Function\s*\(/.test(out)) {
		throw new Error('[vendor-basis] string code generation is still present after patching');
	}
	return out;
}

/** What gets served for a file: the transcoder JS is patched, the wasm is verbatim. */
const vendoredBytes = (name, source) => (name === 'basis_transcoder.js' ? Buffer.from(patchNoEval(source.toString('utf8'))) : source);
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p) : null);

/** @returns {{ inSync: boolean, files: Record<string, { inSync: boolean, source: Buffer|null, target: Buffer|null }> }} */
export function compareVendoredTranscoder() {
	const files = {};
	for (const name of FILES) {
		const upstream = read(path.join(SOURCE_DIR, name));
		const source = upstream && vendoredBytes(name, upstream);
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
