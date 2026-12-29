#!/usr/bin/env node
// Build @three-ws/avatar from the <agent-3d> source in packages/agent-3d.
//
// The component is bundled with its own Vite config into a single, minified
// ES module (Three.js inlined, custom-element registration on import) that
// suits both browser <script type="module"> use and bundlers. It becomes
// dist/index.mjs, next to the dependency-free runtime modules and an empty
// stylesheet placeholder (kept for forward-compatibility with the
// "@three-ws/avatar/style.css" subpath import).
//
// `npm run build` installs the component's dependencies first, then runs this.

import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const agentDir = resolve(here, '..', 'packages', 'agent-3d');

if (!existsSync(resolve(agentDir, 'package.json'))) {
	console.error(
		'[avatar-sdk] packages/agent-3d is missing. It holds the source of the <agent-3d> bundle and must sit next to avatar-sdk, as in the repository.',
	);
	process.exit(1);
}

// The component is built with the Vite version it declares, from its own folder.
let vitePath;
try {
	vitePath = createRequire(resolve(agentDir, 'package.json')).resolve('vite');
} catch {
	console.error(
		'[avatar-sdk] the dependencies of packages/agent-3d are not installed. Use `npm run build`, which installs them first.',
	);
	process.exit(1);
}
const { build } = await import(pathToFileURL(vitePath));

// The component imports three dependency-free AR modules from the sibling
// packages/ar-studio folder. Without that folder, take them from the published
// package of the same source.
const arStudioDir = dirname(createRequire(import.meta.url).resolve('3d-ar-studio/package.json'));
const arStudioModules = {
	name: 'avatar-sdk-ar-studio-modules',
	enforce: 'pre',
	resolveId(source, importer) {
		const file = source.match(/^\.{1,2}\/.*\/ar-studio\/(src\/studio\/[\w-]+\.js)$/)?.[1];
		if (!file || existsSync(resolve(dirname(importer), source))) return null;
		return resolve(arStudioDir, file);
	},
};

const outDir = resolve(here, 'dist');
rmSync(outDir, { recursive: true, force: true });

// Always the single-file variant, whatever the environment says.
delete process.env.LIB_SPLIT;
const [{ output }] = await build({
	root: agentDir,
	configFile: resolve(agentDir, 'vite.config.js'),
	plugins: [arStudioModules],
	build: { write: false },
	logLevel: 'warn',
});

// Vite writes the component's web workers as separate files under /assets/. The
// package ships one module, so carry each worker inside it as a blob instead.
const bundle = output.find((file) => file.type === 'chunk');
const assets = output.filter((file) => file !== bundle);
let code = bundle.code;
assets.forEach(({ fileName, source }, i) => {
	const reference = `new URL("/${fileName}",""+import.meta.url)`;
	if (!code.includes(reference)) return;
	code = code.replaceAll(reference, `__avatarSdkWorker${i}()`);
	code += `function __avatarSdkWorker${i}(){return __avatarSdkWorker${i}.url??=URL.createObjectURL(new Blob([${JSON.stringify(String(source))}],{type:"text/javascript"}))}\n`;
});
const leftover = assets.find(({ fileName }) => code.includes(fileName));
if (leftover) {
	console.error(`[avatar-sdk] the bundle still refers to ${leftover.fileName}, which is not published.`);
	process.exit(1);
}
// three's default decoder URLs are only resolved at runtime, but webpack takes
// a constant `new URL("…", import.meta.url)` for a file it has to find in the
// package. Written as an expression, bundlers leave it alone.
code = code.replace(/(new URL\(["'`]\.\.\/\.\.\/three\/[\w./-]+["'`],)(import\.meta\.url\))/g, '$1""+$2');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'index.mjs'), code);

// Runtime modules published as their own subpaths. Both are dependency-free
// (no Three.js, no DOM), which is the whole reason they can ship this way: a
// consumer driving its own renderer wants the gesture vocabulary and the
// routine sequencer without pulling in a second WebGL context. `choreography`
// imports `animation-slots` by relative path, so they travel together.
const runtimeDir = resolve(outDir, 'runtime');
mkdirSync(runtimeDir, { recursive: true });
for (const name of ['animation-slots.js', 'choreography.js']) {
	copyFileSync(resolve(agentDir, 'src', 'runtime', name), resolve(runtimeDir, name));
}

// Stylesheet stub. The custom element injects its own styles, so this is empty
// — but consumers that bundle ".css" side-effect imports get a no-op instead
// of a missing-file error.
writeFileSync(
	resolve(outDir, 'style.css'),
	'/* @three-ws/avatar — styles are injected by the custom element at runtime. */\n',
);

console.log('[avatar-sdk] built dist/index.mjs from packages/agent-3d');
