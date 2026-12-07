// splat-preview: a still, front-on picture of a splat scene drawn with Canvas
// 2D, for browsers that cannot run the WebGL2 renderer (src/splat-capability.js).
//
// It reads the two layouts it can decode without Spark: the antimatter15
// `.splat` array (32 bytes per splat: f32 position, f32 scale, u8 RGBA, u8
// quaternion) and a binary little-endian 3DGS `.ply` (x/y/z, f_dc_0..2 or
// red/green/blue, opacity). Those are also the two files the Forge "Image to
// splat" lane produces. Each splat becomes one dot, painted far to near so the
// front of the subject covers the back. It is a preview, not a render: no
// anisotropic footprints, no view-dependent colour.

const SH_C0 = 0.28209479177387814;
const MAX_POINTS = 160_000;
const HEADER_LIMIT = 16 * 1024;

const PLY_TYPES = {
	char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1],
	short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2],
	int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4],
	float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8],
};

function allocate(n) {
	return {
		count: n,
		x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
		r: new Uint8ClampedArray(n), g: new Uint8ClampedArray(n), b: new Uint8ClampedArray(n), a: new Uint8ClampedArray(n),
	};
}

function decodeSplat(buffer, maxPoints) {
	const total = Math.floor(buffer.byteLength / 32);
	if (!total) return null;
	const step = Math.max(1, Math.ceil(total / maxPoints));
	const n = Math.ceil(total / step);
	const view = new DataView(buffer);
	const bytes = new Uint8Array(buffer);
	const out = allocate(n);
	for (let i = 0, k = 0; i < total && k < n; i += step, k++) {
		const o = i * 32;
		out.x[k] = view.getFloat32(o, true);
		out.y[k] = view.getFloat32(o + 4, true);
		out.z[k] = view.getFloat32(o + 8, true);
		out.r[k] = bytes[o + 24]; out.g[k] = bytes[o + 25]; out.b[k] = bytes[o + 26]; out.a[k] = bytes[o + 27];
	}
	return out;
}

function parsePlyHeader(buffer) {
	const head = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(HEADER_LIMIT, buffer.byteLength)));
	const end = head.indexOf('end_header\n');
	if (!head.startsWith('ply\n') || end < 0) return null;
	const lines = head.slice(0, end).split('\n');
	if (!lines.includes('format binary_little_endian 1.0')) return null;
	const elements = [];
	for (const line of lines) {
		const parts = line.trim().split(/\s+/);
		if (parts[0] === 'element' && parts.length === 3) elements.push({ name: parts[1], count: Number(parts[2]), stride: 0, props: {} });
		else if (parts[0] === 'property' && elements.length) {
			const type = PLY_TYPES[parts[1]];
			if (!type || parts.length !== 3) return null; // list properties: not a 3DGS vertex table
			const el = elements[elements.length - 1];
			el.props[parts[2]] = { offset: el.stride, getter: type[0] };
			el.stride += type[1];
		}
	}
	return { elements, bodyStart: end + 'end_header\n'.length };
}

function decodePly(buffer, maxPoints) {
	const header = parsePlyHeader(buffer);
	if (!header) return null;
	let offset = header.bodyStart;
	let vertex = null;
	for (const el of header.elements) {
		if (el.name === 'vertex') { vertex = el; break; }
		offset += el.count * el.stride;
	}
	const p = vertex?.props;
	if (!vertex || !vertex.count || !p.x || !p.y || !p.z) return null;
	if (offset + vertex.count * vertex.stride > buffer.byteLength) return null;
	const view = new DataView(buffer);
	const read = (prop, base) => view[prop.getter](base + prop.offset, true);
	const dc = p.f_dc_0 && p.f_dc_1 && p.f_dc_2;
	const rgb = p.red && p.green && p.blue;
	const step = Math.max(1, Math.ceil(vertex.count / maxPoints));
	const n = Math.ceil(vertex.count / step);
	const out = allocate(n);
	for (let i = 0, k = 0; i < vertex.count && k < n; i += step, k++) {
		const base = offset + i * vertex.stride;
		out.x[k] = read(p.x, base); out.y[k] = read(p.y, base); out.z[k] = read(p.z, base);
		if (dc) {
			out.r[k] = (0.5 + SH_C0 * read(p.f_dc_0, base)) * 255;
			out.g[k] = (0.5 + SH_C0 * read(p.f_dc_1, base)) * 255;
			out.b[k] = (0.5 + SH_C0 * read(p.f_dc_2, base)) * 255;
		} else if (rgb) {
			out.r[k] = read(p.red, base); out.g[k] = read(p.green, base); out.b[k] = read(p.blue, base);
		} else {
			out.r[k] = out.g[k] = out.b[k] = 200;
		}
		// 3DGS stores opacity as a logit.
		out.a[k] = p.opacity ? 255 / (1 + Math.exp(-read(p.opacity, base))) : 255;
	}
	return out;
}

/**
 * Decode the points a preview needs, or null for a format this cannot read
 * (.spz, .ksplat, .sog, compressed .ply).
 *
 * @param {ArrayBuffer} buffer
 * @param {string} fileType  Spark SplatFileType value ('splat', 'ply', ...)
 */
export function decodePreviewPoints(buffer, fileType, { maxPoints = MAX_POINTS } = {}) {
	if (!buffer?.byteLength) return null;
	if (fileType === 'splat') return decodeSplat(buffer, maxPoints);
	if (fileType === 'ply') return decodePly(buffer, maxPoints);
	return null;
}

function percentileRange(values, n, lo, hi) {
	const sampleStep = Math.max(1, Math.floor(n / 4000));
	const sample = [];
	for (let i = 0; i < n; i += sampleStep) if (Number.isFinite(values[i])) sample.push(values[i]);
	if (!sample.length) return [-1, 1];
	sample.sort((a, b) => a - b);
	// The upper index rounds up: flooring it drops the extreme point of a small
	// scene out of the frame, since 0.98 of 3 floors to the second-highest.
	return [sample[Math.floor(lo * (sample.length - 1))], sample[Math.ceil(hi * (sample.length - 1))]];
}

/**
 * Lay the points out front-on in a width x height box: screen x, screen y
 * (down), and the paint order (far first). Exported for tests; the drawing
 * itself is one fillRect per point.
 *
 * @param {ReturnType<typeof decodePreviewPoints>} points
 * @param {{ width: number, height: number, flip?: boolean }} box
 *   flip: the 3DGS Y-down capture convention, the same flag the 3D stage takes
 */
export function projectPreview(points, { width, height, flip = true }) {
	const n = points.count;
	const ys = flip ? points.y.map((v) => -v) : points.y;
	const zs = flip ? points.z.map((v) => -v) : points.z;
	// Percentile bounds, so a few stray splats far from the subject cannot shrink
	// it to a dot in the middle of the frame.
	const [x0, x1] = percentileRange(points.x, n, 0.02, 0.98);
	const [y0, y1] = percentileRange(ys, n, 0.02, 0.98);
	const span = Math.max(x1 - x0, y1 - y0, 1e-6);
	const scale = (Math.min(width, height) * 0.86) / span;
	const cx = (x0 + x1) / 2;
	const cy = (y0 + y1) / 2;
	const sx = new Float32Array(n);
	const sy = new Float32Array(n);
	const order = [];
	for (let i = 0; i < n; i++) {
		if (!Number.isFinite(points.x[i]) || !Number.isFinite(ys[i]) || !Number.isFinite(zs[i])) continue;
		sx[i] = width / 2 + (points.x[i] - cx) * scale;
		sy[i] = height / 2 - (ys[i] - cy) * scale;
		order.push(i);
	}
	// The camera sits on +z looking down -z: smaller z is farther, painted first.
	order.sort((a, b) => zs[a] - zs[b]);
	return { sx, sy, order };
}

/**
 * Draw the preview into a canvas, sized to its box at the device pixel ratio.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {ReturnType<typeof decodePreviewPoints>} points
 * @param {{ flip?: boolean, background?: string }} [options]
 * @returns {boolean} false when there was nothing drawable
 */
export function drawSplatPreview(canvas, points, { flip = true, background = '#0f0e16' } = {}) {
	const ctx = canvas.getContext('2d');
	if (!ctx || !points?.count) return false;
	const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
	const width = Math.max(1, Math.round((canvas.clientWidth || 640) * dpr));
	const height = Math.max(1, Math.round((canvas.clientHeight || 440) * dpr));
	canvas.width = width;
	canvas.height = height;
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, width, height);
	const { sx, sy, order } = projectPreview(points, { width, height, flip });
	if (!order.length) return false;
	const size = Math.max(1.5 * dpr, (Math.min(width, height) / Math.sqrt(order.length)) * 1.7);
	const half = size / 2;
	for (const i of order) {
		ctx.globalAlpha = points.a[i] / 255;
		ctx.fillStyle = `rgb(${points.r[i]},${points.g[i]},${points.b[i]})`;
		ctx.fillRect(sx[i] - half, sy[i] - half, size, size);
	}
	ctx.globalAlpha = 1;
	return true;
}
