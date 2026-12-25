// Image textures for on-device photo to 3D. Pure steps, like core.js: no DOM, no
// ONNX. The mesh is cut into flat charts, every texel gets the colour the model
// predicts there, and wherever the photo can see the surface the photo's own
// pixels are used instead. The model's colours are coarse (a 64 pixel grid), so
// that last step is what brings prints, seams and fabric back.
//
// Positions here are the finished mesh: y up, facing +z, as extractSurface() returns.

import { alphaBounds, framePlan } from './core.js';

// The camera TripoSR assumes for its input picture: straight on, 40 degrees.
const CAMERA_DISTANCE = 1.9;
const HALF_VIEW = Math.tan((20 * Math.PI) / 180);
const MATCH_SIDE = 256;
// Below this overlap between the mesh outline and the photo's, the photo would
// land in the wrong place, so the model's own colours are kept.
export const MIN_MATCH = 0.85;
// The photo fades out where the surface turns away from it: pixels there are stretched.
const FACING_FROM = 0.2;
const FACING_FULL = 0.5;
// Photo pixels this close to the outline carry the old background.
const EDGE_PX = 4;
const MASK_SIDE = 512;
const DEPTH_SIDE = 768;
const DEPTH_SLACK = 0.02;
// Texels left empty around each chart, then filled so mipmaps never pick up the gap.
const GUTTER = 3;
// The model's colour grid holds no more detail than this many texels a side.
const MODEL_SIDE = 1024;
const SMALL_CHART = 48;

// Each chart is a flat view along one axis: [depth axis, sign, u axis, v axis].
const VIEWS = [
	[0, 1, 2, 1], [0, -1, 2, 1],
	[1, 1, 0, 2], [1, -1, 0, 2],
	[2, 1, 0, 1], [2, -1, 0, 1],
];
const FRONT = 4;
// Favours the view facing the photo so its seams fall outside the visible front.
const FRONT_BIAS = 1.5;

const smoothstep = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

// Calls put(x, y, w0, w1, w2) for each pixel centre inside a triangle.
function fillTriangle(ax, ay, bx, by, cx, cy, width, height, put) {
	const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
	if (!area) return;
	const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
	const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
	const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
	const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const px = x + 0.5 - ax;
			const py = y + 0.5 - ay;
			const w1 = (px * (cy - ay) - (cx - ax) * py) / area;
			const w2 = ((bx - ax) * py - px * (by - ay)) / area;
			const w0 = 1 - w1 - w2;
			if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) put(x, y, w0, w1, w2);
		}
	}
}

/** Vertices as the photo's camera sees them: x, y in 0..1 (y down) and depth. */
export function projectToPhoto(positions) {
	const out = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		const depth = CAMERA_DISTANCE - positions[i + 2];
		out[i] = 0.5 + positions[i] / (2 * depth * HALF_VIEW);
		out[i + 1] = 0.5 - positions[i + 1] / (2 * depth * HALF_VIEW);
		out[i + 2] = depth;
	}
	return out;
}

function depthMap(projected, indices, side) {
	const depth = new Float32Array(side * side).fill(Infinity);
	for (let i = 0; i < indices.length; i += 3) {
		const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
		fillTriangle(
			projected[a] * side, projected[a + 1] * side,
			projected[b] * side, projected[b + 1] * side,
			projected[c] * side, projected[c + 1] * side,
			side, side,
			(x, y, w0, w1, w2) => {
				const d = projected[a + 2] * w0 + projected[b + 2] * w1 + projected[c + 2] * w2;
				if (d < depth[y * side + x]) depth[y * side + x] = d;
			},
		);
	}
	return depth;
}

/** The photo as the model saw it framed: a sampler in 0..1 plus its outline. */
export function framedPhoto(image) {
	const { x: ox, y: oy, side } = framePlan(alphaBounds(image));
	const { data, width, height } = image;
	const solid = (u, v) => {
		const x = Math.floor(ox + u * side);
		const y = Math.floor(oy + v * side);
		return x >= 0 && y >= 0 && x < width && y < height ? data[(y * width + x) * 4 + 3] : 0;
	};
	const color = (u, v, out) => {
		const fx = Math.min(width - 1, Math.max(0, ox + u * side - 0.5));
		const fy = Math.min(height - 1, Math.max(0, oy + v * side - 0.5));
		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		const x1 = Math.min(width - 1, x0 + 1);
		const y1 = Math.min(height - 1, y0 + 1);
		const tx = fx - x0;
		const ty = fy - y0;
		for (let c = 0; c < 3; c++) {
			out[c] =
				(data[(y0 * width + x0) * 4 + c] * (1 - tx) + data[(y0 * width + x1) * 4 + c] * tx) * (1 - ty) +
				(data[(y1 * width + x0) * 4 + c] * (1 - tx) + data[(y1 * width + x1) * 4 + c] * tx) * ty;
		}
	};
	return { solid, color };
}

// How safely inside the photo's outline each spot is, 0 at the edge to 1.
function insideMap(photo) {
	const S = MASK_SIDE;
	let map = new Float32Array(S * S);
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) map[y * S + x] = photo.solid((x + 0.5) / S, (y + 0.5) / S) > 250 ? 1 : 0;
	const pass = (source, stride, radius, pick) => {
		const out = new Float32Array(S * S);
		for (let line = 0; line < S; line++) {
			for (let i = 0; i < S; i++) {
				const at = stride === 1 ? line * S + i : i * S + line;
				out[at] = pick((k) => (i + k < 0 || i + k >= S ? 0 : source[at + k * stride]), radius);
			}
		}
		return out;
	};
	const smallest = (read, r) => {
		let least = 1;
		for (let k = -r; k <= r && least; k++) least = Math.min(least, read(k));
		return least;
	};
	const mean = (read, r) => {
		let sum = 0;
		for (let k = -r; k <= r; k++) sum += read(k);
		return sum / (2 * r + 1);
	};
	for (const [radius, pick] of [[EDGE_PX, smallest], [EDGE_PX, mean]]) map = pass(pass(map, 1, radius, pick), S, radius, pick);
	return map;
}

/**
 * The size and position that lay the mesh outline over the photo's:
 * photo = centre + (mesh - meshCentre) * scale. `match` is their overlap, 0..1.
 */
export function matchPhoto(projected, indices, photo) {
	const S = MATCH_SIDE;
	const depth = depthMap(projected, indices, S);
	const mesh = Uint8Array.from(depth, (d) => (d < Infinity ? 1 : 0));
	const target = new Uint8Array(S * S);
	const box = (map) => {
		let [x0, y0, x1, y1] = [S, S, -1, -1];
		for (let i = 0; i < map.length; i++) {
			if (!map[i]) continue;
			const x = i % S;
			const y = Math.floor(i / S);
			x0 = Math.min(x0, x);
			x1 = Math.max(x1, x);
			y0 = Math.min(y0, y);
			y1 = Math.max(y1, y);
		}
		return x1 < 0 ? null : { cx: (x0 + x1 + 1) / 2 / S, cy: (y0 + y1 + 1) / 2 / S, w: (x1 - x0 + 1) / S, h: (y1 - y0 + 1) / S };
	};
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) target[y * S + x] = photo.solid((x + 0.5) / S, (y + 0.5) / S) > 127 ? 1 : 0;
	const from = box(mesh);
	const to = box(target);
	if (!from || !to) return { match: 0 };

	const score = ([scale, cx, cy]) => {
		let both = 0;
		let either = 0;
		for (let y = 0; y < S; y++) {
			for (let x = 0; x < S; x++) {
				const mx = Math.floor((((x + 0.5) / S - cx) / scale + from.cx) * S);
				const my = Math.floor((((y + 0.5) / S - cy) / scale + from.cy) * S);
				const m = mx >= 0 && my >= 0 && mx < S && my < S ? mesh[my * S + mx] : 0;
				const t = target[y * S + x];
				both += m & t;
				either += m | t;
			}
		}
		return both / either;
	};
	let best = [Math.sqrt((to.w * to.h) / (from.w * from.h)), to.cx, to.cy];
	let match = score(best);
	for (let step = 0.04; step > 0.001; ) {
		let better = false;
		for (let k = 0; k < 3; k++) {
			for (const way of [step, -step]) {
				const next = [...best];
				next[k] += way;
				const s = score(next);
				if (s > match) {
					match = s;
					best = next;
					better = true;
				}
			}
		}
		if (!better) step /= 2;
	}
	const [scale, cx, cy] = best;
	return { match, scale, offset: [cx - from.cx * scale, cy - from.cy * scale] };
}

// Which of the six views each triangle is drawn from, tidied so charts stay large.
function pickViews(positions, indices) {
	const count = indices.length / 3;
	const normals = new Float32Array(indices.length);
	const touching = new Map();
	const next = new Int32Array(indices.length).fill(-1);
	for (let t = 0; t < count; t++) {
		const [a, b, c] = [indices[t * 3] * 3, indices[t * 3 + 1] * 3, indices[t * 3 + 2] * 3];
		const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
		const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
		const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
		const len = Math.hypot(...n) || 1;
		for (let k = 0; k < 3; k++) normals[t * 3 + k] = n[k] / len;
		for (let k = 0; k < 3; k++) {
			const [p, q] = [indices[t * 3 + k], indices[t * 3 + ((k + 1) % 3)]];
			const key = Math.min(p, q) * 2 ** 26 + Math.max(p, q);
			const other = touching.get(key);
			if (other === undefined) touching.set(key, t * 3 + k);
			else {
				next[t * 3 + k] = Math.floor(other / 3);
				next[other] = t;
			}
		}
	}
	const facing = (t, view) => normals[t * 3 + VIEWS[view][0]] * VIEWS[view][1];
	let views = new Uint8Array(count);
	for (let t = 0; t < count; t++) {
		let top = -Infinity;
		for (let view = 0; view < 6; view++) {
			const s = facing(t, view) * (view === FRONT ? FRONT_BIAS : 1);
			if (s > top) {
				top = s;
				views[t] = view;
			}
		}
	}
	const settle = (t, from) => {
		const votes = new Float32Array(6);
		for (let k = 0; k < 3; k++) if (next[t * 3 + k] >= 0) votes[from[next[t * 3 + k]]] += 1;
		votes[from[t]] += 0.5;
		let pick = from[t];
		for (let view = 0; view < 6; view++) if (votes[view] > votes[pick] && facing(t, view) > 0.3) pick = view;
		return pick;
	};
	for (let round = 0; round < 6; round++) views = views.map((_, t) => settle(t, views));
	return { views, next, facing };
}

function groupCharts(views, next) {
	const chartOf = new Int32Array(views.length).fill(-1);
	const charts = [];
	const stack = [];
	for (let seed = 0; seed < views.length; seed++) {
		if (chartOf[seed] >= 0) continue;
		const id = charts.length;
		const faces = [];
		chartOf[seed] = id;
		stack.push(seed);
		while (stack.length) {
			const t = stack.pop();
			faces.push(t);
			for (let k = 0; k < 3; k++) {
				const n = next[t * 3 + k];
				if (n >= 0 && chartOf[n] < 0 && views[n] === views[seed]) {
					chartOf[n] = id;
					stack.push(n);
				}
			}
		}
		charts.push({ view: views[seed], faces });
	}
	return { charts, chartOf };
}

// Small leftovers join a neighbour that can still see them.
function mergeSmall(views, next, facing) {
	for (let round = 0; round < 4; round++) {
		const { charts, chartOf } = groupCharts(views, next);
		let moved = false;
		for (const [id, chart] of charts.entries()) {
			if (chart.faces.length >= SMALL_CHART) continue;
			const borders = new Float32Array(6);
			for (const t of chart.faces) {
				for (let k = 0; k < 3; k++) {
					const n = next[t * 3 + k];
					if (n >= 0 && chartOf[n] !== id && charts[chartOf[n]].faces.length > chart.faces.length) borders[views[n]]++;
				}
			}
			let pick = -1;
			for (let view = 0; view < 6; view++) {
				if (borders[view] && (pick < 0 || borders[view] > borders[pick]) && chart.faces.every((t) => facing(t, view) > 0.1)) pick = view;
			}
			if (pick >= 0) {
				for (const t of chart.faces) views[t] = pick;
				moved = true;
			}
		}
		if (!moved) return charts;
	}
	return groupCharts(views, next).charts;
}

// A fold can put two layers of one chart on the same spot. Each layer after the
// first becomes a chart of its own.
function splitLayers(positions, indices, charts, cell) {
	const out = [];
	const queue = [...charts];
	while (queue.length) {
		const { view, faces } = queue.pop();
		const [, , U, V] = VIEWS[view];
		const box = chartBox(positions, indices, faces, U, V);
		const width = Math.ceil(box.w / cell) + 1;
		const height = Math.ceil(box.h / cell) + 1;
		const owner = new Int32Array(width * height).fill(-1);
		const kept = [];
		const moved = [];
		for (const t of faces) {
			const v = [0, 1, 2].map((k) => indices[t * 3 + k] * 3);
			const spots = [];
			let clash = false;
			fillTriangle(
				(positions[v[0] + U] - box.u) / cell, (positions[v[0] + V] - box.v) / cell,
				(positions[v[1] + U] - box.u) / cell, (positions[v[1] + V] - box.v) / cell,
				(positions[v[2] + U] - box.u) / cell, (positions[v[2] + V] - box.v) / cell,
				width, height,
				(x, y, w0, w1, w2) => {
					// Strictly inside, so triangles that only share an edge never clash.
					if (Math.min(w0, w1, w2) < 0.02) return;
					if (owner[y * width + x] >= 0) clash = true;
					spots.push(y * width + x);
				},
			);
			if (clash) moved.push(t);
			else {
				kept.push(t);
				for (const s of spots) owner[s] = t;
			}
		}
		out.push({ view, faces: kept });
		if (moved.length) queue.push({ view, faces: moved });
	}
	return out;
}

function chartBox(positions, indices, faces, U, V) {
	let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const t of faces) {
		for (let k = 0; k < 3; k++) {
			const at = indices[t * 3 + k] * 3;
			u0 = Math.min(u0, positions[at + U]);
			u1 = Math.max(u1, positions[at + U]);
			v0 = Math.min(v0, positions[at + V]);
			v1 = Math.max(v1, positions[at + V]);
		}
	}
	return { u: u0, v: v0, w: u1 - u0, h: v1 - v0 };
}

// Shelf packing, tallest first. Returns false when the charts do not fit.
function pack(charts, scale, size) {
	let x = 0;
	let y = 0;
	let shelf = 0;
	for (const chart of charts) {
		const w = Math.ceil(chart.box.w * scale) + GUTTER * 2;
		const h = Math.ceil(chart.box.h * scale) + GUTTER * 2;
		if (w > size) return false;
		if (x + w > size) {
			x = 0;
			y += shelf;
			shelf = 0;
		}
		if (y + h > size) return false;
		chart.x = x + GUTTER;
		chart.y = y + GUTTER;
		x += w;
		shelf = Math.max(shelf, h);
	}
	return true;
}

/**
 * Splits the mesh into flat charts laid out on a square texture. Adds `uvs` (0..1).
 * Null when the surface is in too many pieces to fit.
 */
export function unwrap({ positions, normals, indices }, size) {
	const { views, next, facing } = pickViews(positions, indices);
	const cell = 1 / 256;
	const charts = splitLayers(positions, indices, mergeSmall(views, next, facing), cell);
	for (const chart of charts) {
		const [, , U, V] = VIEWS[chart.view];
		chart.box = chartBox(positions, indices, chart.faces, U, V);
	}
	charts.sort((a, b) => b.box.h - a.box.h);
	let low = 0;
	let high = size;
	for (let i = 0; i < 24; i++) {
		const mid = (low + high) / 2;
		if (pack(charts, mid, size)) low = mid;
		else high = mid;
	}
	if (!low || !pack(charts, low, size)) return null;

	const outPositions = [];
	const outNormals = [];
	const uvs = [];
	const outIndices = new Uint32Array(charts.reduce((sum, c) => sum + c.faces.length * 3, 0));
	let at = 0;
	for (const chart of charts) {
		const [, , U, V] = VIEWS[chart.view];
		const seen = new Map();
		for (const t of chart.faces) {
			for (let k = 0; k < 3; k++) {
				const v = indices[t * 3 + k];
				let id = seen.get(v);
				if (id === undefined) {
					id = outPositions.length / 3;
					seen.set(v, id);
					for (let c = 0; c < 3; c++) {
						outPositions.push(positions[v * 3 + c]);
						outNormals.push(normals[v * 3 + c]);
					}
					uvs.push(
						(chart.x + (positions[v * 3 + U] - chart.box.u) * low) / size,
						(chart.y + (positions[v * 3 + V] - chart.box.v) * low) / size,
					);
				}
				outIndices[at++] = id;
			}
		}
	}
	return {
		positions: new Float32Array(outPositions),
		normals: new Float32Array(outNormals),
		uvs: new Float32Array(uvs),
		indices: outIndices,
		charts: charts.length,
	};
}

// Visits every texel a triangle covers: put(texel, corners, w0, w1, w2).
function eachTexel({ uvs, indices }, size, put) {
	for (let i = 0; i < indices.length; i += 3) {
		const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
		fillTriangle(
			uvs[a * 2] * size, uvs[a * 2 + 1] * size,
			uvs[b * 2] * size, uvs[b * 2 + 1] * size,
			uvs[c * 2] * size, uvs[c * 2 + 1] * size,
			size, size,
			(x, y, w0, w1, w2) => put(y * size + x, a, b, c, w0, w1, w2),
		);
	}
}

// Grows colour outward into the empty texels around each chart.
function growEdges(rgba, size, rounds) {
	let edge = [];
	for (let i = 0; i < size * size; i++) if (rgba[i * 4 + 3]) edge.push(i);
	for (let round = 0; round < rounds; round++) {
		const grown = [];
		for (const i of edge) {
			const x = i % size;
			for (const [dx, step] of [[-1, -1], [1, 1], [0, -size], [0, size]]) {
				const to = i + step;
				if (x + dx < 0 || x + dx >= size || to < 0 || to >= size * size || rgba[to * 4 + 3]) continue;
				rgba.copyWithin(to * 4, i * 4, i * 4 + 4);
				grown.push(to);
			}
		}
		edge = grown;
	}
}

/**
 * The colour picture for an unwrapped mesh, as RGBA pixels.
 * `colorAt(positions, onShare)` resolves the model's own sRGB colour (0..1) at mesh positions.
 * `image` is the cutout the mesh was built from.
 */
export async function paintTexture({ mesh, image, colorAt, size, onProgress }) {
	const base = Math.min(size, MODEL_SIDE);
	const slot = new Int32Array(base * base).fill(-1);
	const spots = [];
	const points = [];
	eachTexel(mesh, base, (texel, a, b, c, w0, w1, w2) => {
		if (slot[texel] >= 0) return;
		slot[texel] = spots.length;
		spots.push(texel);
		for (let k = 0; k < 3; k++) points.push(mesh.positions[a * 3 + k] * w0 + mesh.positions[b * 3 + k] * w1 + mesh.positions[c * 3 + k] * w2);
	});
	const predicted = await colorAt(new Float32Array(points), onProgress);
	const small = new Uint8ClampedArray(base * base * 4);
	for (let i = 0; i < spots.length; i++) {
		for (let c = 0; c < 3; c++) small[spots[i] * 4 + c] = predicted[i * 3 + c] * 255;
		small[spots[i] * 4 + 3] = 255;
	}
	growEdges(small, base, GUTTER * 2);

	const photo = framedPhoto(image);
	const projected = projectToPhoto(mesh.positions);
	const { match, scale, offset } = matchPhoto(projected, mesh.indices, photo);
	const usePhoto = match >= MIN_MATCH;
	const inside = usePhoto ? insideMap(photo) : null;
	const depth = usePhoto ? depthMap(projected, mesh.indices, DEPTH_SIDE) : null;

	const rgba = new Uint8ClampedArray(size * size * 4);
	const ratio = base / size;
	const pixel = [0, 0, 0];
	eachTexel(mesh, size, (texel, a, b, c, w0, w1, w2) => {
		if (rgba[texel * 4 + 3]) return;
		const fx = ((texel % size) + 0.5) * ratio - 0.5;
		const fy = (Math.floor(texel / size) + 0.5) * ratio - 0.5;
		const x0 = Math.max(0, Math.floor(fx));
		const y0 = Math.max(0, Math.floor(fy));
		const sum = [0, 0, 0, 0];
		for (let j = 0; j < 2; j++) {
			for (let i = 0; i < 2; i++) {
				const at = (Math.min(base - 1, y0 + j) * base + Math.min(base - 1, x0 + i)) * 4;
				if (!small[at + 3]) continue;
				const w = Math.abs(1 - i - (fx - x0)) * Math.abs(1 - j - (fy - y0)) + 1e-6;
				for (let k = 0; k < 3; k++) sum[k] += small[at + k] * w;
				sum[3] += w;
			}
		}
		const own = sum[3] ? sum.map((v) => v / sum[3]) : [128, 128, 128];
		let share = 0;
		if (usePhoto) {
			const mix = (from, k) => from[a * 3 + k] * w0 + from[b * 3 + k] * w1 + from[c * 3 + k] * w2;
			const [px, py, pz] = [mix(projected, 0), mix(projected, 1), mix(projected, 2)];
			const [nx, ny, nz] = [mix(mesh.normals, 0), mix(mesh.normals, 1), mix(mesh.normals, 2)];
			const [vx, vy, vz] = [-mix(mesh.positions, 0), -mix(mesh.positions, 1), CAMERA_DISTANCE - mix(mesh.positions, 2)];
			const facing = (nx * vx + ny * vy + nz * vz) / (Math.hypot(nx, ny, nz) * Math.hypot(vx, vy, vz) || 1);
			const dx = Math.min(DEPTH_SIDE - 1, Math.max(0, Math.floor(px * DEPTH_SIDE)));
			const dy = Math.min(DEPTH_SIDE - 1, Math.max(0, Math.floor(py * DEPTH_SIDE)));
			if (facing > FACING_FROM && pz <= depth[dy * DEPTH_SIDE + dx] + DEPTH_SLACK) {
				const u = px * scale + offset[0];
				const v = py * scale + offset[1];
				const ix = Math.floor(u * MASK_SIDE);
				const iy = Math.floor(v * MASK_SIDE);
				const safe = ix >= 0 && iy >= 0 && ix < MASK_SIDE && iy < MASK_SIDE ? inside[iy * MASK_SIDE + ix] : 0;
				share = smoothstep(FACING_FROM, FACING_FULL, facing) * safe;
				if (share) photo.color(u, v, pixel);
			}
		}
		for (let k = 0; k < 3; k++) rgba[texel * 4 + k] = own[k] * (1 - share) + pixel[k] * share;
		rgba[texel * 4 + 3] = 255;
	});
	growEdges(rgba, size, GUTTER * 2);
	for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
	return { rgba, size, match, usedPhoto: usePhoto };
}
