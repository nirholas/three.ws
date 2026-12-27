// Resilient loader for third-party browser modules and scripts.
//
// Every lazy third-party import on the platform used to be a single
// `import(url)` on one CDN. When that host was slow, blocked by a corporate
// proxy, or having an outage, the caller hung forever or died with the opaque
// "Failed to fetch dynamically imported module" and the surface went blank.
//
// Those files are now self-hosted: scripts/vendor-cdn.mjs mirrors each CDN URL
// the site uses into public/vendor/cdn/, and `vendorPath()` below is the one
// mapping from a CDN URL to its copy. Callers keep naming the familiar CDN URL
// and this module tries the copy first. The three.ws CSP no longer allowlists
// esm.sh, unpkg.com or cdn.jsdelivr.net for scripts (each serves any npm
// package, so trusting them by host let an HTML injection load anything), so
// on our pages the copy is what runs. The original URL stays second in line
// for code that also runs on other sites (the <agent-3d> library, embeds,
// Claude artifacts): there the root-relative copy 404s on the host page's
// origin and the CDN, which that page's own policy governs, loads instead.
// What stays from the old mirror loop: a deadline per attempt, and a typed
// error naming what was tried so the UI can say something true.
//
// Served raw at /load-module.js so plain public/ scripts (the launch studio,
// the paywall core, the merchant console) can import it by URL; bundled code
// reaches the same file through src/shared/load-module.js.

const DEFAULT_TIMEOUT_MS = 15_000;
const MODULE_UNAVAILABLE = 'module_unavailable';

/** Where scripts/vendor-cdn.mjs writes, relative to the site root. */
export const VENDOR_BASE = '/vendor/cdn';
const VENDOR_HOSTS = { 'esm.sh': 'esm.sh', 'cdn.jsdelivr.net': 'jsdelivr', 'unpkg.com': 'unpkg' };

/**
 * The same-origin path of a vendored CDN script, or null for anything that is
 * not an esm.sh / jsDelivr / unpkg URL. Pure string work, shared by the
 * browser and by scripts/vendor-cdn.mjs, so both always agree.
 *
 *   https://esm.sh/three@0.160.0                       -> /vendor/cdn/esm.sh/three@0.160.0.js
 *   https://esm.sh/x@1/y.js?external=three             -> /vendor/cdn/esm.sh/x@1/y.js__external=three.js
 *   https://cdn.jsdelivr.net/npm/gsap@3.12.5/+esm      -> /vendor/cdn/jsdelivr/npm/gsap@3.12.5/_esm.js
 *
 * Every vendored file ends in .js or .mjs so it is served as JavaScript, and a
 * query string becomes part of the file name because static hosting ignores it.
 */
export function vendorPath(url) {
	let u;
	try {
		u = new URL(url);
	} catch {
		return null;
	}
	const dir = VENDOR_HOSTS[u.hostname];
	if (!dir || u.protocol !== 'https:') return null;
	let path = u.pathname.replace(/\/+$/, '').replace(/[^A-Za-z0-9._@/=-]/g, '_');
	const query = u.search.length > 1 ? `__${u.search.slice(1).replace(/[^A-Za-z0-9._=-]/g, '_')}` : '';
	if (query || !/\.(m?js|cjs)$/.test(path)) path += `${query}.js`;
	return `${VENDOR_BASE}/${dir}${path}`;
}

/** `url` rewritten to its vendored copy when it has one, else unchanged. */
export function selfHosted(url) {
	return vendorPath(url) || url;
}

/** The vendored copy first, then the original URL; one entry for non-CDN URLs. */
export function withVendored(url) {
	const local = vendorPath(url);
	return local ? [local, url] : [url];
}

// Parses an esm.sh / jsdelivr / unpkg module URL into { pkg, version, subpath }.
// Returns null for anything else (a self-hosted path, an unknown CDN), in
// which case the URL is loaded as-is with no mirrors.
export function parseCdnModuleUrl(url) {
	let u;
	try {
		u = new URL(url);
	} catch {
		return null;
	}
	let path = u.pathname;
	let host;
	if (u.hostname === 'esm.sh') host = 'esm';
	else if (u.hostname === 'cdn.jsdelivr.net' && path.startsWith('/npm/')) {
		host = 'jsdelivr';
		path = path.slice('/npm'.length);
	} else if (u.hostname === 'unpkg.com') host = 'unpkg';
	else return null;
	if (host === 'jsdelivr') path = path.replace(/\/\+esm$/, '');
	// /@scope/name@1.2.3/sub/path  or  /name@1.2.3
	const m = path.match(/^\/((?:@[^/@]+\/)?[^/@]+)@([^/]+)(\/.*)?$/);
	if (!m) return null;
	return { host, pkg: m[1], version: m[2], subpath: m[3] || '', search: u.search };
}

// The URLs to try for one module: its vendored copy, then the CDN URL itself
// (see the header for why the CDN stays second). The other CDNs used to be
// fallbacks here too; on three.ws the CSP blocks them, and elsewhere the one
// CDN the caller named is enough.
export function moduleMirrors(url) {
	return withVendored(url);
}

// Every URL of a caller's explicit list preceded by its vendored copy, repeats
// dropped, so an older mirror list (esm.sh, jsDelivr, unpkg) still tries the
// copies first.
function selfHostedList(urls) {
	return [...new Set(urls.flatMap(withVendored))];
}

function hostOf(url) {
	try {
		return new URL(url).host;
	} catch {
		return String(url);
	}
}

function withDeadline(promise, ms, label) {
	if (!(ms > 0)) return promise;
	let timer;
	const deadline = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms loading ${label}`)), ms);
	});
	return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function unavailableError(hosts, lastErr, what) {
	const err = new Error(
		`${what} could not be loaded from ${hosts.join(', ')}. Check your connection, ad blocker or content security policy, then try again.`,
	);
	err.code = MODULE_UNAVAILABLE;
	err.hosts = hosts;
	err.cause = lastErr;
	return err;
}

const _modules = new Map();

/**
 * Dynamically import the first reachable URL from an ordered list.
 *
 * @param {string|string[]} specifiers  One CDN URL (its vendored copy is tried first) or an explicit ordered list.
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]   Per-attempt deadline (default 15s).
 * @param {(url: string) => Promise<any>} [opts.importer]  Injectable import() for tests.
 * @returns {Promise<any>}  The module namespace. Rejects with `{ code: 'module_unavailable', hosts }`.
 */
export function loadModule(specifiers, opts = {}) {
	const urls = Array.isArray(specifiers) ? selfHostedList(specifiers) : moduleMirrors(specifiers);
	if (!urls.length) return Promise.reject(new Error('loadModule: no URLs given'));
	const key = urls.join('\n');
	if (_modules.has(key)) return _modules.get(key);
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const importer = opts.importer || ((url) => import(/* @vite-ignore */ url));
	const attempt = (async () => {
		let lastErr;
		for (const url of urls) {
			try {
				return await withDeadline(importer(url), timeoutMs, url);
			} catch (err) {
				lastErr = err;
			}
		}
		throw unavailableError(urls.map(hostOf), lastErr, urls[0]);
	})();
	_modules.set(key, attempt);
	// A failure is not memoised: the next call (a retry button) tries the chain again.
	attempt.catch(() => _modules.delete(key));
	return attempt;
}

const _scripts = new Map();

function appendScript(url, { type, timeoutMs, globalName }) {
	return new Promise((resolve, reject) => {
		const existing = Array.from(document.scripts).some((el) => el.getAttribute('src') === url);
		if (existing && (!globalName || globalThis[globalName] !== undefined)) {
			resolve();
			return;
		}
		const s = document.createElement('script');
		if (type) s.type = type;
		s.src = url;
		s.crossOrigin = 'anonymous';
		const timer = setTimeout(() => {
			s.remove();
			reject(new Error(`timed out after ${timeoutMs}ms loading ${url}`));
		}, timeoutMs);
		s.onload = () => {
			clearTimeout(timer);
			if (globalName && globalThis[globalName] === undefined) {
				s.remove();
				reject(new Error(`${url} loaded but did not define window.${globalName}`));
				return;
			}
			resolve();
		};
		s.onerror = () => {
			clearTimeout(timer);
			s.remove();
			reject(new Error(`failed to load ${url}`));
		};
		document.head.appendChild(s);
	});
}

/**
 * Append a classic or module <script> from the first reachable mirror.
 *
 * @param {string[]} urls  Ordered mirrors of the same script.
 * @param {object} [opts]
 * @param {string} [opts.globalName]  Resolve only once `window[globalName]` exists.
 * @param {string} [opts.type]        e.g. 'module'.
 * @param {number} [opts.timeoutMs]   Per-mirror deadline (default 15s).
 * @returns {Promise<any>}  `window[globalName]` when given, else undefined.
 */
export function loadScript(urls, opts = {}) {
	const list = selfHostedList((Array.isArray(urls) ? urls : [urls]).filter(Boolean));
	if (!list.length) return Promise.reject(new Error('loadScript: no URLs given'));
	const { globalName, type, timeoutMs = DEFAULT_TIMEOUT_MS } = opts;
	if (globalName && globalThis[globalName] !== undefined) return Promise.resolve(globalThis[globalName]);
	const key = list.join('\n');
	if (_scripts.has(key)) return _scripts.get(key);
	const attempt = (async () => {
		let lastErr;
		for (const url of list) {
			try {
				await appendScript(url, { type, timeoutMs, globalName });
				return globalName ? globalThis[globalName] : undefined;
			} catch (err) {
				lastErr = err;
			}
		}
		throw unavailableError(list.map(hostOf), lastErr, list[0]);
	})();
	_scripts.set(key, attempt);
	attempt.catch(() => _scripts.delete(key));
	return attempt;
}

/** True when `err` came from a mirror chain that was exhausted. */
export function isModuleUnavailable(err) {
	return err?.code === MODULE_UNAVAILABLE;
}

export { MODULE_UNAVAILABLE };
