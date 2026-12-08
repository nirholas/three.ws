// OpenUSD in the browser: open .usd, .usda, .usdc and .usdz, inspect the stage,
// switch variants and write the edited stage back out.
//
// This module is the single entry point every surface uses (the /usd viewer,
// Scene Studio import, <agent-3d src="*.usdz">). Import path: src/usd/usd-loader.js.
//
// The OpenUSD WebAssembly runtime (about 12 MB) is fetched only when a USD file
// is actually opened: nothing here touches it at import time, and the heavy
// packages are behind dynamic imports. The runtime is built with WebAssembly
// threads, which need a cross-origin isolated page (COOP and COEP headers).
// Routes that open USD send those headers (vercel.json). Anywhere the page is
// not isolated, for example a third-party site embedding <agent-3d>, the
// loader falls back to three.js's own single-threaded USD parser, which reads
// meshes and materials but cannot report variants or composition.
//
// OpenUSD is Copyright Pixar Animation Studios, distributed under the Tomorrow
// Open Source Technology License 1.0. The WebAssembly build and loader are the
// MIT licensed @openusd-wasm packages. See docs/openusd-in-the-browser.md.

import { Box3, Group, Vector3 } from 'three';

export const USD_EXTENSIONS = Object.freeze(['usd', 'usda', 'usdc', 'usdz']);

const MAX_BYTES = 512 * 1024 * 1024;

/** File extension of a name or URL (lowercase, no dot), query and hash ignored. */
export function usdExtension(nameOrUrl) {
	const clean = String(nameOrUrl || '').split(/[?#]/)[0];
	const m = /\.([a-z0-9]+)$/i.exec(clean);
	return m ? m[1].toLowerCase() : '';
}

/** True for a name or URL that ends in a USD extension. */
export function isUsdName(nameOrUrl) {
	return USD_EXTENSIONS.includes(usdExtension(nameOrUrl));
}

/**
 * What this page can do with USD right now. `mode` is `wasm` when the full
 * OpenUSD runtime can start (cross-origin isolated, shared memory available) and
 * `basic` when only the single-threaded fallback parser can run.
 */
export function usdRuntimeSupport() {
	const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated === true;
	const shared = typeof SharedArrayBuffer !== 'undefined';
	const wasm = typeof WebAssembly !== 'undefined';
	const mode = !EMBED_BUILD && wasm && shared && isolated ? 'wasm' : 'basic';
	let reason = '';
	if (mode === 'basic') {
		if (EMBED_BUILD)
			reason =
				'The embeddable viewer opens USD with the basic parser. Open it at three.ws/usd for variants, layers and references.';
		else if (!wasm) reason = 'This browser has no WebAssembly.';
		else if (!isolated)
			reason =
				'This page is not cross-origin isolated, so the full OpenUSD runtime cannot start. Open it at three.ws/usd for variants, layers and references.';
		else reason = 'This browser has no shared memory.';
	}
	return { mode, isolated, sharedMemory: shared, reason };
}

// The single-file <agent-3d> embed (vite.config.js libConfig) defines
// import.meta.env.AGENT3D_LIB_SINGLE_FILE. That bundle would inline the 17MB
// pthreads wasm, and the runtime could not start there anyway: Emscripten spawns
// its pthread workers from the core script's URL, which must be same-origin with
// the host page. So the embed always takes the basic parser, and the constant
// folds loadRuntime's imports out of the bundle.
const EMBED_BUILD = Boolean(import.meta.env?.AGENT3D_LIB_SINGLE_FILE);

let runtimePromise = null;

// The engine reports material mapping limits through console.warn and its own diagnostics
// ("Warning: in ...") through stderr, which reaches console.error. The runtime keeps the console
// functions that exist when it starts, so the filter is installed once before it loads and routes
// those lines to whichever open() call is collecting. They describe the file, not a fault in the
// viewer, so they become notes the page can show.
let engineSink = null;
let consoleFiltered = false;

function installEngineConsoleFilter() {
	if (consoleFiltered) return;
	consoleFiltered = true;
	const note = (text) => {
		const clean = text.replace(/\s+/g, ' ').trim();
		if (!engineSink.includes(clean)) engineSink.push(clean);
	};
	const originalWarn = console.warn;
	const originalError = console.error;
	console.warn = (...args) => {
		const text = args.map(String).join(' ');
		if (engineSink && text.startsWith('[USD material]')) note(text.replace(/^\[USD material\]\s*/, ''));
		else originalWarn.apply(console, args);
	};
	console.error = (...args) => {
		const text = args.map(String).join(' ');
		const m = engineSink && /^Warning: in (\S+) at line \d+ of \S+ -- (.*)$/s.exec(text);
		if (m) note(`${m[1]}: ${m[2]}`);
		else originalError.apply(console, args);
	};
}

/** Load the OpenUSD runtime once and share it. Resolves to { USDLoader, pxr, ... }. */
function loadRuntime() {
	if (!runtimePromise) {
		installEngineConsoleFilter();
		runtimePromise = (async () => {
			if (import.meta.env?.AGENT3D_LIB_SINGLE_FILE) throw new Error('The embeddable viewer has no OpenUSD runtime.');
			const [loaderMod, pxrMod] = await Promise.all([
				import('@openusd-wasm/three-loader'),
				import('@openusd-wasm/pxr'),
			]);
			// The pxr package falls back to new Function() to import its core module, which
			// the site's CSP forbids. It honors this hook instead.
			globalThis.__openUsdWasmImport = (url) => import(/* @vite-ignore */ url);
			const pxr = await new pxrMod.PXR().load();
			return { ...loaderMod, pxr };
		})().catch((err) => {
			runtimePromise = null;
			throw err;
		});
	}
	return runtimePromise;
}

// ---------------------------------------------------------------------------
// Composition scan: layer stack, references, payloads and variant sets read
// from the text form of each layer. The WebAssembly bindings expose no
// composition-arc query, so the layer text (always available, even for binary
// crate files) is the source of truth.
// ---------------------------------------------------------------------------

function stripStringsAndComments(text) {
	let out = '';
	let i = 0;
	const n = text.length;
	while (i < n) {
		const c = text[i];
		if (c === '#') {
			while (i < n && text[i] !== '\n') i++;
			continue;
		}
		if (c === '@') {
			// asset path: keep it verbatim, it is the payload of an arc
			const triple = text.startsWith('@@@', i);
			const end = triple ? text.indexOf('@@@', i + 3) : text.indexOf('@', i + 1);
			if (end < 0) break;
			out += text.slice(i, end + (triple ? 3 : 1));
			i = end + (triple ? 3 : 1);
			continue;
		}
		if (c === '"' || c === "'") {
			const triple = text.startsWith(c.repeat(3), i);
			const quote = triple ? c.repeat(3) : c;
			let j = i + quote.length;
			while (j < n && !text.startsWith(quote, j)) {
				if (text[j] === '\\') j++;
				j++;
			}
			const body = text.slice(i + quote.length, j);
			out += `"${body.replace(/[\n\r]/g, ' ')}"`;
			i = j + quote.length;
			continue;
		}
		out += c;
		i++;
	}
	return out;
}

const ARC_KEYS = /(?:^|\s)(?:prepend\s+|append\s+|add\s+|delete\s+)?(references|payload|inherits|specializes)\s*=/g;
const ASSET_RE = /@@@([\s\S]*?)@@@|@([^@\n]*)@(?:<([^>]*)>)?/g;

/**
 * Walk usda text and return the authored composition arcs.
 * Result: { header, subLayers[], arcs[{ primPath, kind, asset, target, layer }],
 * variantSets[{ primPath, name, variants[] }] }.
 */
export function scanLayerText(text, layerName = '') {
	const clean = stripStringsAndComments(text);
	const header = {};
	const headerMatch = /^\s*#usda[^\n]*\n?/.exec(text);
	const startAt = headerMatch ? headerMatch[0].length : 0;
	let i = clean.indexOf('(', 0);
	const firstDef = clean.search(/\b(def|over|class)\b/);
	const subLayers = [];
	if (i >= 0 && (firstDef < 0 || i < firstDef)) {
		let depth = 0;
		let j = i;
		for (; j < clean.length; j++) {
			if (clean[j] === '(') depth++;
			else if (clean[j] === ')') {
				depth--;
				if (depth === 0) break;
			}
		}
		const block = clean.slice(i + 1, j);
		for (const key of ['upAxis', 'defaultPrim', 'metersPerUnit', 'kilogramsPerUnit', 'timeCodesPerSecond', 'startTimeCode', 'endTimeCode', 'doc', 'customLayerData']) {
			const m = new RegExp(`(?:^|\\s)${key}\\s*=\\s*("[^"]*"|[^\\s]+)`).exec(block);
			if (m) header[key] = m[1].replace(/^"|"$/g, '');
		}
		const sub = /subLayers\s*=\s*\[([\s\S]*?)\]/.exec(block);
		if (sub) {
			for (const m of sub[1].matchAll(ASSET_RE)) subLayers.push((m[1] ?? m[2] ?? '').trim());
		}
		i = j + 1;
	} else {
		i = startAt;
	}

	const arcs = [];
	const variantSets = [];
	const stack = []; // { name, kind: 'prim'|'variantSet'|'variant'|'block', path }
	let pending = null; // { kind, name, definesBlock }
	const tokenRe = /(\bdef\b|\bover\b|\bclass\b|\bvariantSet\b|\bvariants\b)|([{}()])|("(?:[^"]*)")|([^\s{}()"]+)/g;
	tokenRe.lastIndex = i;
	const primPathOf = () => {
		const parts = [];
		for (const s of stack) if (s.kind === 'prim') parts.push(s.name);
		return '/' + parts.join('/');
	};
	let paren = 0;
	let parenStart = -1;
	let parenOwner = null;
	let m;
	let lastWords = [];
	while ((m = tokenRe.exec(clean))) {
		const [tok, kw, punct, str, word] = m;
		if (paren > 0) {
			if (punct === '(') paren++;
			else if (punct === ')') {
				paren--;
				if (paren === 0 && parenOwner) {
					const block = clean.slice(parenStart + 1, m.index);
					scanArcBlock(block, parenOwner, arcs, layerName);
					parenOwner = null;
				}
			}
			continue;
		}
		if (kw === 'def' || kw === 'over' || kw === 'class') {
			pending = { kind: 'prim', name: null, specifier: kw };
			lastWords = [];
			continue;
		}
		if (kw === 'variantSet') {
			pending = { kind: 'variantSet', name: null };
			continue;
		}
		if (kw === 'variants') {
			pending = null;
			continue;
		}
		if (pending && !punct) {
			if (str) {
				const name = str.slice(1, -1);
				if (pending.kind === 'prim' && pending.name === null) pending.name = name;
				else if (pending.kind === 'variantSet' && pending.name === null) pending.name = name;
			}
			continue;
		}
		if (punct === '(') {
			paren = 1;
			parenStart = m.index;
			if (pending && pending.kind === 'prim' && pending.name !== null) {
				parenOwner = { primPath: primPathOf() + (stack.some((s) => s.kind === 'prim') ? '/' : '') + pending.name, specifier: pending.specifier };
				parenOwner.primPath = '/' + [...stack.filter((s) => s.kind === 'prim').map((s) => s.name), pending.name].join('/');
			} else {
				parenOwner = null;
			}
			continue;
		}
		if (punct === '{') {
			if (pending && pending.kind === 'prim' && pending.name !== null) {
				stack.push({ kind: 'prim', name: pending.name });
			} else if (pending && pending.kind === 'variantSet' && pending.name !== null) {
				const primPath = primPathOf();
				const vs = { primPath, name: pending.name, variants: [] };
				variantSets.push(vs);
				stack.push({ kind: 'variantSet', name: pending.name, vs });
			} else {
				const top = stack[stack.length - 1];
				if (top && top.kind === 'variantSet' && lastWords.length) {
					const vname = lastWords[lastWords.length - 1].replace(/^"|"$/g, '');
					top.vs.variants.push(vname);
					stack.push({ kind: 'variant', name: vname });
				} else {
					stack.push({ kind: 'block', name: '' });
				}
			}
			pending = null;
			lastWords = [];
			continue;
		}
		if (punct === '}') {
			stack.pop();
			pending = null;
			lastWords = [];
			continue;
		}
		if (str) {
			lastWords.push(str);
			// A prim arc written outside parentheses is not valid usda; only
			// metadata blocks hold arcs, so nothing else to do here.
		} else if (word) {
			lastWords.push(word);
			if (lastWords.length > 4) lastWords.shift();
		}
	}
	return { header, subLayers, arcs, variantSets, startAt };
}

function scanArcBlock(block, owner, arcs, layerName) {
	let m;
	ARC_KEYS.lastIndex = 0;
	const positions = [];
	while ((m = ARC_KEYS.exec(block))) positions.push({ kind: m[1], at: m.index + m[0].length });
	for (let k = 0; k < positions.length; k++) {
		const { kind, at } = positions[k];
		const end = k + 1 < positions.length ? positions[k + 1].at : block.length;
		const segment = block.slice(at, end);
		if (kind === 'inherits' || kind === 'specializes') {
			for (const p of segment.matchAll(/<([^>]+)>/g)) {
				arcs.push({ primPath: owner.primPath, kind, asset: null, target: p[1], layer: layerName });
			}
			continue;
		}
		const arcKind = kind === 'references' ? 'reference' : 'payload';
		let any = false;
		for (const a of segment.matchAll(ASSET_RE)) {
			any = true;
			arcs.push({
				primPath: owner.primPath,
				kind: arcKind,
				asset: (a[1] ?? a[2] ?? '').trim(),
				target: a[3] || null,
				layer: layerName,
			});
		}
		if (!any) {
			for (const p of segment.matchAll(/<([^>]+)>/g)) {
				arcs.push({ primPath: owner.primPath, kind: `${arcKind}-internal`, asset: null, target: p[1], layer: layerName });
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Stage summary
// ---------------------------------------------------------------------------

function layerDisplayName(identifier) {
	const clean = String(identifier || '').split('[')[0];
	return clean.split('/').pop() || clean || 'root';
}

function dispose(obj) {
	try {
		if (obj && typeof obj.delete === 'function') obj.delete();
	} catch {
		/* a handle already released */
	}
}

function readLayerTexts(stage) {
	const out = [];
	let layers = [];
	try {
		layers = stage.GetUsedLayers(false) || [];
	} catch {
		layers = [];
	}
	const rootLayer = stage.GetRootLayer();
	const seen = new Set();
	const all = [rootLayer, ...layers];
	for (const layer of all) {
		let id = '';
		try {
			id = layer.GetIdentifier();
		} catch {
			continue;
		}
		if (seen.has(id)) continue;
		seen.add(id);
		let text = '';
		try {
			text = layer.ExportToString();
		} catch {
			text = '';
		}
		out.push({ identifier: id, name: layerDisplayName(id), text, isRoot: layer === rootLayer || out.length === 0 });
	}
	return out;
}

const SEMANTIC_PREFIX = 'semantic:';

function readSemantics(stage, paths) {
	const result = new Map();
	for (const path of paths) {
		let prim = null;
		let sdfPath = null;
		try {
			sdfPath = new stage.__pxr.Sdf.Path(path);
			prim = stage.GetPrimAtPath(sdfPath);
			if (!prim || !prim.IsValid()) continue;
			const names = prim.GetAuthoredPropertyNames();
			const labels = [];
			for (const name of names) {
				if (!name.startsWith(SEMANTIC_PREFIX) || !name.endsWith(':params:semanticData')) continue;
				const instance = name.slice(SEMANTIC_PREFIX.length, name.length - ':params:semanticData'.length);
				const typeAttr = prim.GetAttribute(`${SEMANTIC_PREFIX}${instance}:params:semanticType`);
				let type = instance;
				try {
					const v = typeAttr && typeAttr.IsValid() ? typeAttr.Get(new stage.__pxr.Usd.TimeCode(0)) : null;
					if (typeof v === 'string' && v) type = v;
				} catch {
					/* keep the instance name */
				}
				const attr = prim.GetAttribute(name);
				let data = null;
				try {
					data = attr.Get(new stage.__pxr.Usd.TimeCode(0));
				} catch {
					data = null;
				}
				labels.push({ instance, type, data: data == null ? null : String(data) });
				dispose(typeAttr);
				dispose(attr);
			}
			if (labels.length) result.set(path, labels);
		} catch {
			/* a prim without readable attributes simply has no labels */
		} finally {
			dispose(prim);
			dispose(sdfPath);
		}
	}
	return result;
}

function boundsOf(scene) {
	scene.updateMatrixWorld(true);
	const box = new Box3().setFromObject(scene);
	if (box.isEmpty()) return null;
	const size = box.getSize(new Vector3());
	const center = box.getCenter(new Vector3());
	return { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray(), center: center.toArray() };
}

function countBy(list, key) {
	const out = {};
	for (const item of list) out[item[key]] = (out[item[key]] || 0) + 1;
	return out;
}

function buildSummary({ data, layers, texts, scene, bytes, name, extension }) {
	const rootText = texts.find((t) => t.isRoot) || texts[0] || { text: '' };
	const rootScan = scanLayerText(rootText.text, rootText.name);
	const mpuRaw = rootScan.header.metersPerUnit;
	const metersPerUnit = mpuRaw !== undefined && Number.isFinite(Number(mpuRaw)) ? Number(mpuRaw) : 0.01;
	const arcs = [];
	const variantSetsAuthored = [];
	const subLayerLinks = [];
	for (const t of texts) {
		const scanned = t.isRoot ? rootScan : scanLayerText(t.text, t.name);
		for (const a of scanned.arcs) arcs.push(a);
		for (const v of scanned.variantSets) variantSetsAuthored.push({ ...v, layer: t.name });
		for (const s of scanned.subLayers) subLayerLinks.push({ from: t.name, to: s });
	}
	const prims = data.view.prims;
	return {
		file: { name, extension, bytes },
		stage: {
			upAxis: data.stage.upAxis,
			metersPerUnit,
			metersPerUnitAuthored: mpuRaw !== undefined,
			defaultPrim: data.stage.defaultPrim,
			startTimeCode: data.stage.startTimeCode,
			endTimeCode: data.stage.endTimeCode,
			timeCodesPerSecond: data.stage.timeCodesPerSecond,
			rootLayer: layerDisplayName(data.rootLayerIdentifier || data.stage.rootLayerIdentifier),
			doc: rootScan.header.doc || null,
		},
		counts: {
			prims: prims.length,
			meshes: data.elements.length,
			materials: data.materials.length,
			lights: data.lights.length,
			cameras: data.cameras.length,
			rigidBodies: data.physics.rigidBodies.length,
			colliders: data.physics.colliders.length,
			joints: data.joints.length,
			skeletons: data.skels.skeletons.length,
			animations: data.animations.length,
			variantSets: data.variants.length,
			layers: layers.length,
			references: arcs.filter((a) => a.kind.startsWith('reference')).length,
			payloads: arcs.filter((a) => a.kind.startsWith('payload')).length,
		},
		primTypes: countBy(prims, 'typeName'),
		layers: layers.map((l) => ({ name: l.name, identifier: l.identifier, isRoot: l.isRoot })),
		subLayers: subLayerLinks,
		arcs,
		variantSets: data.variants.map((v) => ({
			primPath: v.primPath,
			setName: v.setName,
			variants: v.variantNames,
			selection: v.selection,
		})),
		variantSetsAuthored,
		materials: data.materials.map((m) => ({ path: m.path, shaders: m.shaders.map((s) => s.id).filter(Boolean) })),
		bounds: boundsOf(scene),
	};
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

async function toArrayBuffer(input) {
	if (input instanceof ArrayBuffer) return input;
	if (ArrayBuffer.isView(input)) return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
	if (typeof Blob !== 'undefined' && input instanceof Blob) return input.arrayBuffer();
	throw new TypeError('openUsd needs a File, Blob, ArrayBuffer, typed array or URL string');
}

async function fetchBytes(url, signal) {
	const res = await fetch(url, { signal, credentials: 'omit' });
	if (!res.ok) throw new Error(`Could not download ${url} (HTTP ${res.status}).`);
	const declared = Number(res.headers.get('content-length') || 0);
	if (declared > MAX_BYTES) throw new Error('That file is larger than 512 MB.');
	return res.arrayBuffer();
}

export function wrapInMeters(inner, metersPerUnit) {
	const wrapper = new Group();
	wrapper.name = 'usd-root';
	wrapper.add(inner);
	wrapper.scale.setScalar(metersPerUnit);
	// A skinned mesh keeps the bind matrix it was given before the wrapper existed. Bone and mesh
	// world matrices now both carry the unit scale, so fold the wrapper scale out of the bone inverses and rebind, or it applies twice.
	wrapper.updateMatrixWorld(true);
	const unscale = wrapper.matrixWorld.clone().invert();
	const seen = new Set();
	inner.traverse((o) => {
		if (!o.isSkinnedMesh || !o.skeleton) return;
		if (!seen.has(o.skeleton)) {
			seen.add(o.skeleton);
			for (const m of o.skeleton.boneInverses) m.multiply(unscale);
		}
		o.bind(o.skeleton, o.matrixWorld);
	});
	return wrapper;
}

/** Attach semantic labels and physics summaries to the Object3Ds as userData.usdMeta. */
function attachMeta(model, semantics) {
	const { index } = model;
	for (const [path, object] of index.objectsByPath) {
		const meta = {};
		const body = index.rigidBodiesByPath.get(path);
		const collider = index.collidersByPath.get(path);
		const labels = semantics.get(path);
		if (labels) meta.semantics = labels;
		if (body) meta.rigidBody = body;
		if (collider) meta.collider = collider;
		const joints = index.jointsByBodyPath.get(path);
		if (joints && joints.length) meta.joints = joints;
		const vs = index.variantsByPrimPath.get(path);
		if (vs && vs.length) meta.variantSets = vs;
		if (Object.keys(meta).length) object.userData.usdMeta = meta;
	}
}

/**
 * Open a USD file.
 *
 * @param {File|Blob|ArrayBuffer|ArrayBufferView|string} input a file, bytes, or a URL
 * @param {object} [options]
 * @param {string} [options.name] file name when input is bytes (decides the format)
 * @param {Array<{primPath:string,setName:string,selection:string|null}>} [options.variantSelections]
 * @param {Record<string, ArrayBuffer|Uint8Array|string>} [options.files] sibling files (sublayers, textures) by relative path
 * @param {AbortSignal} [options.signal]
 * @param {(stage:string)=>void} [options.onStage] progress callback: 'download' | 'runtime' | 'parse' | 'build'
 * @returns {Promise<UsdDocument>}
 */
export async function openUsd(input, options = {}) {
	const { signal, onStage } = options;
	const stageEvent = (s) => {
		try {
			onStage?.(s);
		} catch {
			/* a progress callback must never break the load */
		}
	};
	let name = options.name || '';
	let sourcePath;
	let bytes;
	if (typeof input === 'string') {
		stageEvent('download');
		bytes = await fetchBytes(input, signal);
		const abs = new URL(input, typeof location !== 'undefined' ? location.href : undefined);
		sourcePath = abs.href;
		name = name || decodeURIComponent(abs.pathname.split('/').pop() || 'scene.usd');
	} else {
		bytes = await toArrayBuffer(input);
		name = name || (typeof File !== 'undefined' && input instanceof File ? input.name : 'scene.usd');
		sourcePath = name;
	}
	if (bytes.byteLength > MAX_BYTES) throw new Error('That file is larger than 512 MB.');
	if (!isUsdName(name)) {
		throw new Error(`"${name}" is not a USD file. Open a .usd, .usda, .usdc or .usdz file.`);
	}
	const extension = usdExtension(name);
	const support = usdRuntimeSupport();
	if (support.mode === 'wasm') return openWithRuntime(bytes, { ...options, name, extension, sourcePath }, stageEvent);
	return openBasic(bytes, { ...options, name, extension, sourcePath, reason: support.reason }, stageEvent);
}

async function openWithRuntime(bytes, opts, stageEvent) {
	const { name, extension, sourcePath, variantSelections, files } = opts;
	stageEvent('runtime');
	const runtime = await loadRuntime();
	const loader = new runtime.USDLoader({ pxr: runtime.pxr });
	let current = [...(variantSelections || [])];
	let parsed = null;

	async function collectingNotes(work) {
		const collected = [];
		engineSink = collected;
		try {
			return { result: await work(), notes: collected };
		} finally {
			engineSink = null;
		}
	}

	async function parse(selections) {
		stageEvent('parse');
		return loader.parseAsync(bytes.slice(0), {
			sourcePath,
			fileName: name,
			files,
			preserveStage: true,
			variantSelections: selections,
			castShadows: false,
		});
	}

	async function open(selections) {
		const { result, notes } = await collectingNotes(async () => {
			const model = await parse(selections);
			return { model, built: summarize(model) };
		});
		result.built.summary.notes = [...notes, ...dropEmptyTextures(result.model.scene)];
		return result;
	}

	function summarize(model) {
		const texts = readLayerTexts(model.stage);
		const layers = texts.map((t) => ({ name: t.name, identifier: t.identifier, isRoot: t.isRoot }));
		const rootText = texts.find((t) => t.isRoot) || texts[0] || { text: '' };
		const mpuRaw = scanLayerText(rootText.text, rootText.name).header.metersPerUnit;
		const metersPerUnit = mpuRaw !== undefined && Number.isFinite(Number(mpuRaw)) ? Number(mpuRaw) : 0.01;
		const wrapped = wrapInMeters(model.scene, metersPerUnit);
		const summary = buildSummary({ data: model.data, layers, texts, scene: wrapped, bytes: bytes.byteLength, name, extension });
		model.stage.__pxr = runtime.pxr;
		const semantics = readSemantics(model.stage, [...model.index.objectsByPath.keys()]);
		attachMeta(model, semantics);
		summary.semantics = [...semantics.entries()].map(([path, labels]) => ({ path, labels }));
		return { wrapped, summary };
	}

	stageEvent('build');
	const first = await open(current);
	parsed = first.model;
	let built = first.built;

	const doc = {
		mode: 'wasm',
		name,
		extension,
		get scene() {
			return built.wrapped;
		},
		get summary() {
			return built.summary;
		},
		get model() {
			return parsed;
		},
		get animations() {
			return parsed.scene.animations || [];
		},
		get selections() {
			return current.map((s) => ({ ...s }));
		},
		/** Current selection per variant set, merged with the stage defaults. */
		variantSets() {
			return built.summary.variantSets.map((v) => ({ ...v }));
		},
		/**
		 * Switch one variant set. Re-opens the stage with the selection applied and
		 * replaces the scene; the caller swaps `doc.scene` into its viewport.
		 */
		async setVariant(primPath, setName, selection) {
			const next = current.filter((s) => !(s.primPath === primPath && s.setName === setName));
			next.push({ primPath, setName, selection });
			const next2 = await open(next);
			const old = parsed;
			parsed = next2.model;
			current = next;
			built = next2.built;
			old.dispose();
			return built.wrapped;
		},
		/** The edited root layer as usda text: variant selections, references and payloads stay authored. */
		exportUsda() {
			return parsed.stage.GetRootLayer().ExportToString();
		},
		/**
		 * The edited stage as a self-contained .usdz: the edited root layer plus every
		 * file the original package carried.
		 */
		exportUsdz() {
			return buildUsdz(runtime.pxr, parsed, bytes, name, extension);
		},
		/** Binary GLB of the current scene, in meters, Y up. */
		async exportGlb() {
			const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
			const exporter = new GLTFExporter();
			const result = await exporter.parseAsync(built.wrapped, { binary: true, animations: parsed.scene.animations || [] });
			return new Blob([result], { type: 'model/gltf-binary' });
		},
		dispose() {
			try {
				parsed.dispose();
			} catch {
				/* already released */
			}
		},
	};
	return doc;
}


/**
 * A material can reference a texture whose image the stage does not carry. Left in place it makes
 * the renderer warn on every frame, so the slot is cleared and the gap is reported as a note.
 */
function dropEmptyTextures(scene) {
	const notes = [];
	const seen = new Set();
	scene.traverse((o) => {
		const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
		for (const m of mats) {
			if (seen.has(m)) continue;
			seen.add(m);
			for (const slot of Object.keys(m)) {
				if (m[slot] && m[slot].isTexture && !m[slot].image) {
					m[slot] = null;
					m.needsUpdate = true;
					notes.push(`Material ${m.name || '(unnamed)'} references a ${slot} texture the file does not contain, so it is shown without it.`);
				}
			}
		}
	});
	return notes;
}

function buildUsdz(pxr, model, originalBytes, name, extension) {
	const dir = `/usd-export-${Date.now().toString(36)}`;
	const FS = pxr.FS;
	FS.mkdirp(dir);
	const rootName = 'scene.usda';
	const written = [];
	try {
		const edited = model.stage.GetRootLayer().ExportToString();
		FS.writeFile(`${dir}/${rootName}`, edited);
		written.push(rootName);
		if (extension === 'usdz') {
			const tmp = `${dir}/__source.usdz`;
			FS.writeFile(tmp, new Uint8Array(originalBytes));
			const entries = pxr.UsdUtils.GetPackageEntries(tmp) || [];
			const rootInPackage = pxr.UsdUtils.FindPackageRootLayer(tmp);
			for (const entry of entries) {
				if (entry.path === rootInPackage) continue;
				const target = `${dir}/${entry.path}`;
				const parent = target.slice(0, target.lastIndexOf('/'));
				if (parent && parent !== dir) FS.mkdirp(parent);
				FS.writeFile(target, entry.data);
				written.push(entry.path);
			}
			FS.deleteFile(tmp);
		}
		const out = `${dir}/out.usdz`;
		const ok = pxr.UsdUtils.CreateNewUsdzPackage(`${dir}/${rootName}`, out);
		if (!ok) throw new Error('OpenUSD could not package the edited stage as a .usdz.');
		const data = FS.readFile(out, 'binary');
		return new Blob([data], { type: 'model/vnd.usdz+zip' });
	} finally {
		try {
			FS.deleteDir(dir);
		} catch {
			/* leave the scratch dir for the page to discard */
		}
	}
}

async function openBasic(bytes, opts, stageEvent) {
	const { name, extension, reason } = opts;
	stageEvent('parse');
	const { USDLoader: ThreeUSDLoader } = await import('three/addons/loaders/USDLoader.js');
	const loader = new ThreeUSDLoader();
	const inner = await new Promise((resolve, reject) => {
		try {
			resolve(loader.parse(bytes));
		} catch (err) {
			reject(err);
		}
	});
	if (!inner || !inner.isObject3D) throw new Error(`Could not read "${name}". Try three.ws/usd, which runs the full OpenUSD engine.`);
	const wrapped = new Group();
	wrapped.name = 'usd-root';
	wrapped.add(inner);
	let meshes = 0;
	inner.traverse((o) => {
		if (o.isMesh) meshes++;
	});
	const summary = {
		file: { name, extension, bytes: bytes.byteLength },
		stage: { upAxis: 'Y', metersPerUnit: 1, metersPerUnitAuthored: false, defaultPrim: null },
		counts: { meshes, prims: 0, materials: 0, lights: 0, cameras: 0, variantSets: 0, layers: 1, references: 0, payloads: 0 },
		layers: [],
		arcs: [],
		variantSets: [],
		primTypes: {},
		bounds: boundsOf(wrapped),
		limited: reason || 'Basic reader: variants, layers and references need the full OpenUSD runtime.',
	};
	return {
		mode: 'basic',
		name,
		extension,
		scene: wrapped,
		summary,
		animations: inner.animations || [],
		selections: [],
		variantSets: () => [],
		async setVariant() {
			throw new Error('Variants need the full OpenUSD runtime, which this page cannot start.');
		},
		exportUsda() {
			throw new Error('Writing USD needs the full OpenUSD runtime, which this page cannot start.');
		},
		exportUsdz() {
			throw new Error('Writing USD needs the full OpenUSD runtime, which this page cannot start.');
		},
		async exportGlb() {
			const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
			const result = await new GLTFExporter().parseAsync(wrapped, { binary: true });
			return new Blob([result], { type: 'model/gltf-binary' });
		},
		dispose() {},
	};
}
