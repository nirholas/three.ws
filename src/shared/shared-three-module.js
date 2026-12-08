// Load a third-party ES module from a CDN so it runs against THIS bundle's
// three.js, not a second copy.
//
// The single-file <agent-3d> embed (vite.config.js libConfig) inlines every
// dynamic import it can see. A library that ships megabytes of base64 wasm in
// its own JS (Spark, the splat renderer, carries 2.4MB) would land in every
// embed's first download, so the embed fetches it at first use instead. It
// cannot fetch it as-is: the module imports the bare specifier `three`, which a
// browser cannot resolve, and an esm.sh build with its own three would render
// objects from one three instance with a renderer from another.
//
// So the module's text is fetched, each bare import is pointed at a small
// blob: module that re-exports the bindings this bundle already holds, and the
// rewritten text is imported from a blob: URL. The host page's CSP must allow
// blob: in script-src, which the embed doctor (api/_lib/embed-doctor.js)
// already asks for alongside the three.ws origin.

import { loadModule } from './load-module.js';

const BINDINGS_KEY = '__agent3dSharedModules';
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Point each bare `import ... from "<spec>"` at the URL `map` gives for it.
 * Relative and absolute specifiers are left alone; a bare one with no entry
 * throws, so a library upgrade that adds an import fails with its name.
 *
 * @param {string} source  ES module source text.
 * @param {Record<string, string>} map  Bare specifier to replacement URL.
 * @returns {string}
 */
export function rewriteBareImports(source, map) {
	return source.replace(/(\b(?:from|import)\s*)(["'])([^"'\n]+)\2/g, (whole, lead, quote, spec) => {
		if (/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(spec)) return whole;
		const url = map[spec];
		if (!url) throw new Error(`shared-three-module: no binding for the bare import "${spec}"`);
		return `${lead}${quote}${url}${quote}`;
	});
}

/**
 * Source of a module that re-exports `names` from the binding table entry for
 * `spec`. Names that are not plain identifiers (and `default`) are skipped.
 *
 * @param {string} key   globalThis property holding the binding table.
 * @param {string} spec  The bare specifier this module stands in for.
 * @param {string[]} names
 * @returns {string}
 */
export function bindingModuleSource(key, spec, names) {
	let out = `const m = globalThis[${JSON.stringify(key)}][${JSON.stringify(spec)}];\n`;
	for (const name of names) {
		if (name === 'default' || !IDENTIFIER.test(name)) continue;
		out += `export const ${name} = m.${name};\n`;
	}
	return out;
}

const blobUrl = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));

async function fetchText(url) {
	const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
	if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
	return res.text();
}

/**
 * Import the first reachable URL in `urls`, with its bare imports bound to
 * `bindings` (specifier to module namespace object). Mirrors, deadlines and
 * the typed "module_unavailable" error come from loadModule.
 *
 * @param {string[]} urls  Ordered mirrors of the same raw ES module file.
 * @param {Record<string, object>} bindings
 * @returns {Promise<any>} The module namespace.
 */
export function importWithBindings(urls, bindings) {
	const table = (globalThis[BINDINGS_KEY] ||= {});
	const map = {};
	for (const [spec, ns] of Object.entries(bindings)) {
		table[spec] = ns;
		map[spec] = blobUrl(bindingModuleSource(BINDINGS_KEY, spec, Object.keys(ns)));
	}
	return loadModule(urls, {
		importer: async (url) => {
			const entry = blobUrl(rewriteBareImports(await fetchText(url), map));
			try {
				return await import(/* @vite-ignore */ entry);
			} finally {
				URL.revokeObjectURL(entry);
			}
		},
	});
}
