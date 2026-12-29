import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// vite build               dist/agent-3d.js, one file to load with a script tag.
// LIB_SPLIT=1 vite build   dist-split/, an entry plus chunks that load when a
//                          feature needs them (smaller first download).
const LIB_SPLIT = process.env.LIB_SPLIT === '1';

// Older in-app browsers have no Object.hasOwn.
const LEGACY_RUNTIME_POLYFILL =
	'if(!Object.hasOwn){Object.defineProperty(Object,"hasOwn",{value:function(o,k){' +
	'if(o==null)throw new TypeError("Cannot convert undefined or null to object");' +
	'return Object.prototype.hasOwnProperty.call(Object(o),k)},' +
	'configurable:true,writable:true});}';

// Vite never minifies whitespace in an ES library build. This file is loaded
// straight by browsers, so strip it here, after Vite's own pass.
function minifyLibWhitespace() {
	return {
		name: 'threews-lib-minify-whitespace',
		apply: 'build',
		async generateBundle(_options, bundle) {
			const { transform } = await import('esbuild');
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				const res = await transform(chunk.code, {
					loader: 'js',
					minifyWhitespace: true,
					minifyIdentifiers: false,
					minifySyntax: false,
					legalComments: 'none',
					sourcefile: chunk.fileName,
				});
				chunk.code = res.code;
				chunk.map = null;
			}
		},
	};
}

// three's DRACOLoader and KTX2Loader point at their decoders with
// new URL(..., import.meta.url), which library mode would inline as about 2.8 MB
// of base64. Resolve them at runtime instead (see src/viewer/internal.js).
const THREE_DECODER_LOADERS = {
	'/three/examples/jsm/loaders/DRACOLoader.js': 5,
	'/three/examples/jsm/loaders/KTX2Loader.js': 2,
};
function hostedThreeDecoders() {
	const pattern = /new URL\(\s*'\.\.\/libs\/((?:draco|basis)\/[\w./-]+)'\s*,\s*import\.meta\.url\s*\)/g;
	return {
		name: 'threews-lib-hosted-three-decoders',
		enforce: 'pre',
		apply: 'build',
		transform(code, id) {
			const file = id.split('?')[0].replace(/\\/g, '/');
			const loader = Object.keys(THREE_DECODER_LOADERS).find((suffix) => file.endsWith(suffix));
			if (!loader) return null;
			let count = 0;
			const out = code.replace(pattern, (_m, rel) => {
				count += 1;
				return `new URL('../../three/' + '${rel}', import.meta.url)`;
			});
			if (count !== THREE_DECODER_LOADERS[loader]) {
				throw new Error(
					`hostedThreeDecoders: expected ${THREE_DECODER_LOADERS[loader]} default decoder URLs in ${loader}, found ${count}. ` +
						'three changed how it resolves its decoders; update the pattern so the lib build does not inline them.',
				);
			}
			return { code: out, map: null };
		},
	};
}

export default defineConfig({
	plugins: [hostedThreeDecoders(), minifyLibWhitespace()],
	// Large optional parts load from a CDN on first use instead of being inlined.
	define: {
		'import.meta.env.AGENT3D_LIB': 'true',
		'import.meta.env.AGENT3D_LIB_SINGLE_FILE': JSON.stringify(!LIB_SPLIT),
	},
	resolve: { dedupe: ['three'] },
	worker: { rollupOptions: { output: { banner: LEGACY_RUNTIME_POLYFILL } } },
	build: {
		outDir: LIB_SPLIT ? 'dist-split' : 'dist',
		emptyOutDir: true,
		chunkSizeWarningLimit: 6000,
		lib: {
			entry: resolve(HERE, 'src/lib.js'),
			name: 'Agent3D',
			formats: ['es'],
			fileName: () => 'agent-3d.js',
		},
		rollupOptions: {
			output: LIB_SPLIT
				? { inlineDynamicImports: false, chunkFileNames: '[name]-[hash].js', banner: LEGACY_RUNTIME_POLYFILL }
				: { inlineDynamicImports: true, banner: LEGACY_RUNTIME_POLYFILL },
		},
	},
});
