// Web Worker: opens a COPC file and decodes nodes off the main thread.
//
// COPC nodes are LAZ chunks; laz-perf (WebAssembly) decompresses one in tens of
// milliseconds, which would drop frames if it ran on the page's thread. The
// worker owns the Copc handle and hierarchy, the page owns the GPU.
//
//   -> { id, op: 'open', url | file }          <- { id, info }
//   -> { id, op: 'page', key }                 <- { id, nodes: [[key, node]], pages: [key] }  (the new ones)
//   -> { id, op: 'node', key }                 <- { id, key, count, position, color, intensity, classification }

import { Copc } from 'copc';
import * as lazModule from 'laz-perf';
import lazWasmUrl from 'laz-perf/lib/web/laz-perf.wasm?url';

// laz-perf ships CommonJS with a named factory; bundlers expose it as a named or default export.
const createLazPerf = lazModule.createLazPerf ?? lazModule.default?.createLazPerf ?? lazModule.default;

let copc = null;
let getter = null;
let lazPerf = null;
let origin = [0, 0, 0];
const nodes = new Map();
const pages = new Map();
const RGB_FORMATS = new Set([2, 3, 5, 7, 8, 10]);

function httpGetter(url) {
	return async (begin, end) => {
		const res = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } });
		if (res.status !== 206 && !(res.status === 200 && begin === 0)) {
			throw new Error(`The server did not honour a byte range for ${url} (HTTP ${res.status}). COPC needs range requests.`);
		}
		const buf = new Uint8Array(await res.arrayBuffer());
		return res.status === 200 ? buf.subarray(begin, end) : buf;
	};
}

function fileGetter(file) {
	return async (begin, end) => new Uint8Array(await file.slice(begin, end).arrayBuffer());
}

async function loadPage(page) {
	const sub = await Copc.loadHierarchyPage(getter, page);
	for (const [k, n] of Object.entries(sub.nodes)) {
		if (n) nodes.set(k, n);
	}
	return sub;
}

async function open({ url, file }) {
	getter = file ? fileGetter(file) : httpGetter(url);
	lazPerf = await createLazPerf({ locateFile: () => lazWasmUrl });
	copc = await Copc.create(getter);
	const { header, info } = copc;
	// Re-centre on the cube so float32 positions keep sub-millimetre precision
	// even for projected coordinates in the millions of metres.
	origin = [(info.cube[0] + info.cube[3]) / 2, (info.cube[1] + info.cube[4]) / 2, (info.cube[2] + info.cube[5]) / 2];
	nodes.clear();
	pages.clear();
	const root = await loadPage(info.rootHierarchyPage);
	for (const [k, p] of Object.entries(root.pages)) pages.set(k, p);
	return {
		pointCount: header.pointCount,
		cube: info.cube,
		spacing: info.spacing,
		min: header.min,
		max: header.max,
		origin,
		hasRgb: RGB_FORMATS.has(header.pointDataRecordFormat),
		wkt: copc.wkt || '',
		nodes: [...nodes],
		pages: Object.keys(root.pages),
	};
}

async function page({ key }) {
	const p = pages.get(key);
	if (!p) return { nodes: [], pages: [] };
	pages.delete(key);
	const sub = await loadPage(p);
	for (const [k, q] of Object.entries(sub.pages)) pages.set(k, q);
	return { nodes: Object.entries(sub.nodes).filter(([, n]) => n), pages: Object.keys(sub.pages) };
}

async function decode({ key }) {
	const node = nodes.get(key);
	if (!node) throw new Error(`COPC node ${key} is not in the loaded hierarchy`);
	const view = await Copc.loadPointDataView(getter, copc, node, { lazPerf });
	const n = view.pointCount;
	const gx = view.getter('X');
	const gy = view.getter('Y');
	const gz = view.getter('Z');
	const position = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		position[i * 3] = gx(i) - origin[0];
		position[i * 3 + 1] = gy(i) - origin[1];
		position[i * 3 + 2] = gz(i) - origin[2];
	}
	const out = { key, count: n, position };
	const transfer = [position.buffer];
	if ('Intensity' in view.dimensions) {
		const g = view.getter('Intensity');
		out.intensity = new Uint16Array(n);
		for (let i = 0; i < n; i++) out.intensity[i] = g(i);
		transfer.push(out.intensity.buffer);
	}
	if ('Classification' in view.dimensions) {
		const g = view.getter('Classification');
		out.classification = new Uint8Array(n);
		for (let i = 0; i < n; i++) out.classification[i] = g(i);
		transfer.push(out.classification.buffer);
	}
	if (RGB_FORMATS.has(copc.header.pointDataRecordFormat) && 'Red' in view.dimensions) {
		const r = view.getter('Red');
		const g = view.getter('Green');
		const b = view.getter('Blue');
		const color = new Uint8Array(n * 3);
		let wide = false;
		for (let i = 0; i < n && !wide; i++) wide = r(i) > 255 || g(i) > 255 || b(i) > 255;
		const shift = wide ? 8 : 0;
		for (let i = 0; i < n; i++) {
			color[i * 3] = r(i) >> shift;
			color[i * 3 + 1] = g(i) >> shift;
			color[i * 3 + 2] = b(i) >> shift;
		}
		out.color = color;
		transfer.push(color.buffer);
	}
	return { result: out, transfer };
}

self.onmessage = async (e) => {
	const { id, op } = e.data;
	try {
		if (op === 'open') return self.postMessage({ id, info: await open(e.data) });
		if (op === 'page') return self.postMessage({ id, ...(await page(e.data)) });
		if (op === 'node') {
			const { result, transfer } = await decode(e.data);
			return self.postMessage({ id, ...result }, transfer);
		}
		throw new Error(`unknown op ${op}`);
	} catch (err) {
		self.postMessage({ id, error: err?.message || String(err) });
	}
};
