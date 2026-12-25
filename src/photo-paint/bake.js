/**
 * Unwrap a bare shape and bake a photo onto it (see pose.js for the camera).
 *
 * Pure math, shared by the server save step and the on-device page.
 *
 * Every triangle is assigned the axis it faces most squarely, neighbouring
 * triangles that share an axis become one flat chart, and the charts are packed
 * into a square atlas. Texels the camera could see take the photo's own pixels.
 * Texels it could not see are filled in this order:
 *   1. the mirrored point, when the shape is measurably symmetric and the camera
 *      saw the other half;
 *   2. colour spread along the surface from the nearest seen areas, so the back
 *      of a wooden handle is wood and never a second copy of the front.
 */

import { viewMatrix, cameraDistance, sampleSurface } from './pose.js';

/** A surface tilted further than this from the camera smears; the photo's say fades out here. */
const FACING_FULL = 0.45;
const FACING_NONE = 0.16;
/** Two surfaces closer than this, in frame radii, are one skin. */
const SAME_SKIN = 0.004;

// Math.hypot guards against overflow this data cannot reach, at ten times the cost.
const len = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

/** Smooth unit vertex normals, area weighted. */
export function vertexNormals(positions, indices) {
	const out = new Float32Array(positions.length);
	for (let t = 0; t < indices.length; t += 3) {
		const a = indices[t] * 3;
		const b = indices[t + 1] * 3;
		const c = indices[t + 2] * 3;
		const ux = positions[b] - positions[a];
		const uy = positions[b + 1] - positions[a + 1];
		const uz = positions[b + 2] - positions[a + 2];
		const vx = positions[c] - positions[a];
		const vy = positions[c + 1] - positions[a + 1];
		const vz = positions[c + 2] - positions[a + 2];
		const nx = uy * vz - uz * vy;
		const ny = uz * vx - ux * vz;
		const nz = ux * vy - uy * vx;
		for (const i of [a, b, c]) {
			out[i] += nx;
			out[i + 1] += ny;
			out[i + 2] += nz;
		}
	}
	for (let i = 0; i < out.length; i += 3) {
		const l = len(out[i], out[i + 1], out[i + 2]) || 1;
		out[i] /= l;
		out[i + 1] /= l;
		out[i + 2] /= l;
	}
	return out;
}

/** Project every vertex into photo pixels; z grows toward the camera. */
export function projectVertices(positions, fit) {
	const { center, radius } = fit.frame;
	const m = viewMatrix(fit.pose);
	const dist = cameraDistance(fit.pose.persp || 0);
	const { scale, cx, cy } = fit.project;
	const out = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		const x = (positions[i] - center[0]) / radius;
		const y = (positions[i + 1] - center[1]) / radius;
		const z = (positions[i + 2] - center[2]) / radius;
		const vz = m[6] * x + m[7] * y + m[8] * z;
		const s = dist === Infinity ? 1 : dist / (dist - vz);
		out[i] = (m[0] * x + m[1] * y + m[2] * z) * s * scale + cx;
		out[i + 1] = -(m[3] * x + m[4] * y + m[5] * z) * s * scale + cy;
		out[i + 2] = vz;
	}
	return out;
}

/** Nearest-surface depth over the photo, at `res` samples along the longer edge. */
export function depthMap(screen, indices, width, height, res = 1024) {
	const k = res / Math.max(width, height);
	const w = Math.max(1, Math.ceil(width * k));
	const h = Math.max(1, Math.ceil(height * k));
	const depth = new Float32Array(w * h).fill(-Infinity);
	for (let t = 0; t < indices.length; t += 3) {
		const a = indices[t] * 3;
		const b = indices[t + 1] * 3;
		const c = indices[t + 2] * 3;
		const ax = screen[a] * k;
		const ay = screen[a + 1] * k;
		const bx = screen[b] * k;
		const by = screen[b + 1] * k;
		const qx = screen[c] * k;
		const qy = screen[c + 1] * k;
		const area = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
		if (Math.abs(area) < 1e-9) continue;
		const y0 = Math.max(0, Math.ceil(Math.min(ay, by, qy) - 0.5));
		const y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, qy) - 0.5));
		const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, qx) - 0.5));
		const x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, qx) - 0.5));
		const za = screen[a + 2];
		const dzb = screen[b + 2] - za;
		const dzc = screen[c + 2] - za;
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const px = x + 0.5 - ax;
				const py = y + 0.5 - ay;
				const u = (px * (qy - ay) - py * (qx - ax)) / area;
				const v = ((bx - ax) * py - (by - ay) * px) / area;
				if (u < 0 || v < 0 || u + v > 1) continue;
				const z = za + u * dzb + v * dzc;
				const i = y * w + x;
				if (z > depth[i]) depth[i] = z;
			}
		}
	}
	return { depth, w, h, k };
}

const AXES = [
	[1, 0, 0], [-1, 0, 0],
	[0, 1, 0], [0, -1, 0],
	[0, 0, 1], [0, 0, -1],
];
/** For axis d, the two world axes that span its chart plane: [u index, u sign, v index, v sign]. */
const PLANES = [
	[2, -1, 1, 1], [2, 1, 1, 1],
	[0, 1, 2, -1], [0, 1, 2, 1],
	[0, 1, 1, 1], [0, -1, 1, 1],
];

/** Triangle neighbours across shared edges (-1 where open). */
function adjacency(indices, vertexCount) {
	const tris = indices.length / 3;
	const next = new Int32Array(tris * 3).fill(-1);
	const seen = new Map();
	for (let t = 0; t < tris; t++) {
		for (let e = 0; e < 3; e++) {
			const a = indices[t * 3 + e];
			const b = indices[t * 3 + ((e + 1) % 3)];
			const key = a < b ? a * vertexCount + b : b * vertexCount + a;
			const other = seen.get(key);
			if (other === undefined) seen.set(key, t * 3 + e);
			else if (other >= 0) {
				next[t * 3 + e] = (other / 3) | 0;
				next[other] = t;
				seen.set(key, -1);
			}
		}
	}
	return next;
}

/**
 * A connected chart can still fold over itself: a helmet shell and the liner it
 * joins at the vents both face up. Two layers on one patch of atlas overwrite each
 * other's colour, so anything lying behind its own chart moves to a chart of its own.
 */
function peelLayers(positions, indices, axis, chart, count, res = 96) {
	const tris = indices.length / 3;
	const byChart = Array.from({ length: count }, () => []);
	for (let t = 0; t < tris; t++) byChart[chart[t]].push(t);
	const out = Int32Array.from(chart);
	let next = count;
	const queue = byChart.map((list, id) => ({ list, id, pass: 0 })).filter((c) => c.list.length > 1);
	const front = new Float32Array(res * res);
	while (queue.length) {
		const { list, id, pass } = queue.pop();
		const d = axis[list[0]];
		const [ui, us, vi, vs] = PLANES[d];
		const di = AXES[d].findIndex((v) => v !== 0);
		const ds = AXES[d][di];
		let u0 = Infinity;
		let v0 = Infinity;
		let u1 = -Infinity;
		let v1 = -Infinity;
		for (const t of list)
			for (let e = 0; e < 3; e++) {
				const p = indices[t * 3 + e] * 3;
				u0 = Math.min(u0, positions[p + ui] * us);
				u1 = Math.max(u1, positions[p + ui] * us);
				v0 = Math.min(v0, positions[p + vi] * vs);
				v1 = Math.max(v1, positions[p + vi] * vs);
			}
		const span = Math.max(u1 - u0, v1 - v0) || 1;
		const k = (res - 1) / span;
		front.fill(-Infinity);
		// Walk each triangle's cells, handing over the surface depth at the cell.
		const cells = (t, visit) => {
			const [a, b, c] = [indices[t * 3] * 3, indices[t * 3 + 1] * 3, indices[t * 3 + 2] * 3];
			const ax = (positions[a + ui] * us - u0) * k;
			const ay = (positions[a + vi] * vs - v0) * k;
			const bx = (positions[b + ui] * us - u0) * k;
			const by = (positions[b + vi] * vs - v0) * k;
			const cx = (positions[c + ui] * us - u0) * k;
			const cy = (positions[c + vi] * vs - v0) * k;
			const za = positions[a + di] * ds;
			const zb = positions[b + di] * ds;
			const zc = positions[c + di] * ds;
			// Small triangles land on the cell under their middle.
			visit(Math.floor((ay + by + cy) / 3) * res + Math.floor((ax + bx + cx) / 3), (za + zb + zc) / 3);
			const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
			if (Math.abs(area) < 1) return;
			for (let y = Math.ceil(Math.min(ay, by, cy) - 0.5); y <= Math.max(ay, by, cy) - 0.5; y++)
				for (let x = Math.ceil(Math.min(ax, bx, cx) - 0.5); x <= Math.max(ax, bx, cx) - 0.5; x++) {
					const px = x + 0.5 - ax;
					const py = y + 0.5 - ay;
					const u = (px * (cy - ay) - py * (cx - ax)) / area;
					const v = ((bx - ax) * py - (by - ay) * px) / area;
					if (u >= 0 && v >= 0 && u + v <= 1) visit(y * res + x, za + u * (zb - za) + v * (zc - za));
				}
		};
		for (const t of list) cells(t, (i, z) => { if (z > front[i]) front[i] = z; });
		const slack = span * 0.035;
		const behind = list.filter((t) => {
			let hidden = 0;
			let n = 0;
			cells(t, (i, z) => {
				n++;
				if (front[i] - z > slack) hidden++;
			});
			return hidden * 2 > n;
		});
		if (!behind.length || behind.length === list.length) continue;
		for (const t of behind) out[t] = next;
		if (pass < 4 && behind.length > 1) queue.push({ list: behind, id: next, pass: pass + 1 });
		next++;
	}
	return { chart: out, count: next };
}

/**
 * Split the surface into flat charts and pack them.
 * @returns {{uvs:Float32Array, remap:Uint32Array, indices:Uint32Array, charts:number}} `remap` maps new vertices to source ones
 */
export function unwrap(positions, indices, size, { padding = 3 } = {}) {
	const tris = indices.length / 3;
	const vcount = positions.length / 3;
	const fn = new Float32Array(tris * 3);
	const axis = new Uint8Array(tris);
	for (let t = 0; t < tris; t++) {
		const a = indices[t * 3] * 3;
		const b = indices[t * 3 + 1] * 3;
		const c = indices[t * 3 + 2] * 3;
		const ux = positions[b] - positions[a];
		const uy = positions[b + 1] - positions[a + 1];
		const uz = positions[b + 2] - positions[a + 2];
		const vx = positions[c] - positions[a];
		const vy = positions[c + 1] - positions[a + 1];
		const vz = positions[c + 2] - positions[a + 2];
		const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
		const l = len(n[0], n[1], n[2]) || 1;
		for (let k = 0; k < 3; k++) fn[t * 3 + k] = n[k] / l;
	}
	const next = adjacency(indices, vcount);
	const facing = (t, d) => fn[t * 3] * AXES[d][0] + fn[t * 3 + 1] * AXES[d][1] + fn[t * 3 + 2] * AXES[d][2];
	for (let t = 0; t < tris; t++) {
		let best = -2;
		for (let d = 0; d < 6; d++) {
			const f = facing(t, d);
			if (f > best) {
				best = f;
				axis[t] = d;
			}
		}
	}
	// Bumpy surfaces scatter single triangles onto other axes. Let neighbours vote
	// (as long as the winner still faces the triangle) so charts come out large.
	for (let pass = 0; pass < 8; pass++) {
		let moved = 0;
		for (let t = 0; t < tris; t++) {
			const votes = [0, 0, 0, 0, 0, 0];
			for (let e = 0; e < 3; e++) if (next[t * 3 + e] >= 0) votes[axis[next[t * 3 + e]]]++;
			for (let d = 0; d < 6; d++) {
				if (d !== axis[t] && votes[d] >= 2 && facing(t, d) > 0.3) {
					axis[t] = d;
					moved++;
					break;
				}
			}
		}
		if (!moved) break;
	}
	let chart = new Int32Array(tris).fill(-1);
	const label = () => {
		chart.fill(-1);
		const sizes = [];
		const stack = [];
		for (let s = 0; s < tris; s++) {
			if (chart[s] >= 0) continue;
			const id = sizes.length;
			let n = 0;
			chart[s] = id;
			stack.push(s);
			while (stack.length) {
				const t = stack.pop();
				n++;
				for (let e = 0; e < 3; e++) {
					const o = next[t * 3 + e];
					if (o >= 0 && chart[o] < 0 && axis[o] === axis[t]) {
						chart[o] = id;
						stack.push(o);
					}
				}
			}
			sizes.push(n);
		}
		return sizes;
	};
	// Fold small charts into whichever neighbour they still face.
	let sizes = label();
	const small = Math.max(8, tris / 4000);
	for (let pass = 0; pass < 6; pass++) {
		let moved = 0;
		for (let t = 0; t < tris; t++) {
			if (sizes[chart[t]] >= small) continue;
			for (let e = 0; e < 3; e++) {
				const o = next[t * 3 + e];
				if (o >= 0 && axis[o] !== axis[t] && sizes[chart[o]] > sizes[chart[t]] && facing(t, axis[o]) > 0.08) {
					axis[t] = axis[o];
					moved++;
					break;
				}
			}
		}
		if (!moved) break;
		sizes = label();
	}

	const layers = peelLayers(positions, indices, axis, chart, sizes.length);
	chart = layers.chart;
	const chartCount = layers.count;

	// Flat coordinates and boxes, one vertex copy per chart.
	const remap = [];
	const outIdx = new Uint32Array(indices.length);
	const flat = [];
	const boxes = Array.from({ length: chartCount }, () => [Infinity, Infinity, -Infinity, -Infinity]);
	const copies = new Map();
	for (let t = 0; t < tris; t++) {
		const id = chart[t];
		const [ui, us, vi, vs] = PLANES[axis[t]];
		const box = boxes[id];
		for (let e = 0; e < 3; e++) {
			const v = indices[t * 3 + e];
			const key = id * vcount + v;
			let n = copies.get(key);
			if (n === undefined) {
				n = remap.length;
				copies.set(key, n);
				remap.push(v);
				const fu = positions[v * 3 + ui] * us;
				const fv = positions[v * 3 + vi] * vs;
				flat.push(fu, fv);
				if (fu < box[0]) box[0] = fu;
				if (fv < box[1]) box[1] = fv;
				if (fu > box[2]) box[2] = fu;
				if (fv > box[3]) box[3] = fv;
			}
			outIdx[t * 3 + e] = n;
		}
	}

	// Shelf packing, tallest first; the largest density that fits wins.
	const order = boxes.map((b, i) => i).sort((a, b) => boxes[b][3] - boxes[b][1] - (boxes[a][3] - boxes[a][1]));
	const place = new Float32Array(boxes.length * 2);
	const tryPack = (density) => {
		let x = padding;
		let y = padding;
		let shelf = 0;
		for (const i of order) {
			const w = Math.ceil((boxes[i][2] - boxes[i][0]) * density) + padding * 2;
			const h = Math.ceil((boxes[i][3] - boxes[i][1]) * density) + padding * 2;
			if (w + padding > size) return false;
			if (x + w > size) {
				x = padding;
				y += shelf;
				shelf = 0;
			}
			if (y + h > size) return false;
			place[i * 2] = x;
			place[i * 2 + 1] = y;
			x += w;
			if (h > shelf) shelf = h;
		}
		return true;
	};
	let area = 0;
	for (const b of boxes) area += (b[2] - b[0]) * (b[3] - b[1]);
	let lo = 0;
	let hi = (size / Math.sqrt(area || 1)) * 1.1;
	for (let i = 0; i < 18; i++) {
		const mid = (lo + hi) / 2;
		if (tryPack(mid)) lo = mid;
		else hi = mid;
	}
	tryPack(lo);
	const uvs = new Float32Array(remap.length * 2);
	const chartOf = new Int32Array(remap.length);
	for (let t = 0; t < tris; t++) for (let e = 0; e < 3; e++) chartOf[outIdx[t * 3 + e]] = chart[t];
	for (let n = 0; n < remap.length; n++) {
		const id = chartOf[n];
		uvs[n * 2] = place[id * 2] + padding + (flat[n * 2] - boxes[id][0]) * lo;
		// Image rows run down, chart v runs up.
		uvs[n * 2 + 1] = place[id * 2 + 1] + padding + (boxes[id][3] - flat[n * 2 + 1]) * lo;
	}
	return { uvs, remap: Uint32Array.from(remap), indices: outIdx, charts: chartCount, density: lo };
}

/**
 * How well the shape matches its own mirror image across x = centre, 0..1.
 * Reconstructors stand a subject upright facing +Z, so left/right symmetry is
 * the one worth testing. Measured on surface samples, not vertices: a simplified
 * mesh has almost none of those on its flat parts.
 */
export function mirrorScore(positions, indices, frame, grid = 72) {
	const { points, count } = sampleSurface(positions, indices, 60_000, frame);
	const cells = new Uint8Array(grid ** 3);
	const cell = (v) => Math.min(grid - 2, Math.max(1, Math.floor((v * 0.5 + 0.5) * grid)));
	for (let i = 0; i < count; i++) {
		cells[(cell(points[i * 3]) * grid + cell(points[i * 3 + 1])) * grid + cell(points[i * 3 + 2])] = 1;
	}
	let hit = 0;
	for (let i = 0; i < count; i++) {
		const c = (cell(-points[i * 3]) * grid + cell(points[i * 3 + 1])) * grid + cell(points[i * 3 + 2]);
		let found = 0;
		for (let a = -1; a <= 1 && !found; a++)
			for (let b = -1; b <= 1 && !found; b++)
				for (let d = -1; d <= 1 && !found; d++) found = cells[c + (a * grid + b) * grid + d];
		hit += found;
	}
	return hit / count;
}
const MIRROR_MIN = 0.93;
/** Mean colour difference (0..255) between seen twins above which the two halves are painted differently. */
const MIRROR_COLOR_MAX = 38;

/**
 * The photo's colour at a surface point, with how far to trust it (0..1).
 * `edge` is the distance-to-outline map: the last couple of pixels inside the
 * outline mix subject with background, so they are not used.
 */
function makeSampler(photo, dmap, inset) {
	const { data, width, height } = photo;
	const { depth, w, h, k } = dmap;
	return (sx, sy, sz, facing, out) => {
		if (facing <= FACING_NONE) {
			if (facing >= -FACING_NONE) return 0;
			// Some engines emit a shell as two coincident skins, one facing in. The
			// inward one is not hidden behind the other, it is the same surface, and
			// left dark it flickers through.
			const ix = Math.floor(sx * k);
			const iy = Math.floor(sy * k);
			if (ix < 0 || iy < 0 || ix >= w || iy >= h || depth[iy * w + ix] > sz + SAME_SKIN) return 0;
			facing = -facing;
		}
		const x = sx - 0.5;
		const y = sy - 0.5;
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return 0;
		const trust = inset[y0 * width + x0];
		if (!trust) return 0;
		// Occluded when something sits clearly in front, with slack for steep faces.
		// Four taps, so the border of a shadowed area fades instead of speckling.
		const bias = 0.015 + 0.03 * (1 - facing);
		const mx = Math.min(w - 2, Math.max(1, Math.floor(sx * k)));
		const my = Math.min(h - 2, Math.max(1, Math.floor(sy * k)));
		const o = my * w + mx;
		const open =
			(depth[o - 1] <= sz + bias) + (depth[o + 1] <= sz + bias) + (depth[o - w] <= sz + bias) + (depth[o + w] <= sz + bias);
		if (open < 2) return 0;
		const fx = x - x0;
		const fy = y - y0;
		const i = (y0 * width + x0) * 4;
		const j = i + width * 4;
		for (let c = 0; c < 3; c++) {
			out[c] =
				(data[i + c] * (1 - fx) + data[i + 4 + c] * fx) * (1 - fy) +
				(data[j + c] * (1 - fx) + data[j + 4 + c] * fx) * fy;
		}
		const f = Math.min(1, (facing - FACING_NONE) / (FACING_FULL - FACING_NONE));
		return (f * trust * (open / 4)) / 255;
	};
}

/** City-block distance to the nearest pixel outside `inside`, capped. */
function innerDistance(inside, width, height) {
	const dist = new Uint16Array(width * height);
	for (let y = 0, i = 0; y < height; y++)
		for (let x = 0; x < width; x++, i++) {
			if (!inside(x, y, i)) continue;
			dist[i] = Math.min(60_000, Math.min(x ? dist[i - 1] : 0, y ? dist[i - width] : 0) + 1);
		}
	for (let y = height - 1, i = width * height - 1; y >= 0; y--)
		for (let x = width - 1; x >= 0; x--, i--) {
			if (!dist[i]) continue;
			dist[i] = Math.min(dist[i], Math.min(x < width - 1 ? dist[i + 1] : 0, y < height - 1 ? dist[i + width] : 0) + 1);
		}
	return dist;
}

/** Zero every connected patch whose middle is nearer than `min` to its border. */
function keepBroad(dist, width, height, min) {
	const seen = new Uint8Array(dist.length);
	const stack = [];
	for (let s = 0; s < dist.length; s++) {
		if (!dist[s] || seen[s]) continue;
		const patch = [];
		let peak = 0;
		seen[s] = 1;
		stack.push(s);
		while (stack.length) {
			const i = stack.pop();
			patch.push(i);
			if (dist[i] > peak) peak = dist[i];
			const x = i % width;
			for (const j of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
				if (j < 0 || j >= dist.length || seen[j] || !dist[j]) continue;
				seen[j] = 1;
				stack.push(j);
			}
		}
		if (peak < min) for (const i of patch) dist[i] = 0;
	}
}

/**
 * How far to trust each photo pixel: 0 outside the subject and in its blended
 * rim, rising to 255 a few pixels in.
 *
 * The cutout decides, with one correction. White pages on a white table fall out
 * of any matte, but the fitted shape knows they are there, so a pixel well inside
 * the shape's outline counts even when the cutout dropped it.
 */
export function insetMask(mask, width, height, rim, dmap = null) {
	const matte = innerDistance((x, y, i) => mask[i] >= 200, width, height);
	let shape = null;
	if (dmap) {
		const covers = (x, y) => {
			const mx = Math.min(dmap.w - 1, Math.floor((x + 0.5) * dmap.k));
			const my = Math.min(dmap.h - 1, Math.floor((y + 0.5) * dmap.k));
			return dmap.depth[my * dmap.w + mx] > -Infinity;
		};
		shape = innerDistance(covers, width, height);
		// A thin strip the cutout dropped is the shape not quite matching the photo,
		// and holds backdrop. Only a broad patch is a real part the cutout missed.
		const missed = innerDistance((x, y, i) => mask[i] < 200 && shape[i] > 0, width, height);
		const broad = Math.max(6, Math.max(width, height) * 0.018);
		keepBroad(missed, width, height, broad);
		for (let i = 0; i < shape.length; i++) if (!missed[i] && mask[i] < 200) shape[i] = 0;
	}
	const deep = rim * 3;
	const out = new Uint8Array(width * height);
	for (let i = 0; i < out.length; i++) {
		let t = (matte[i] - rim) / rim;
		if (shape && t < 1) t = Math.max(t, (shape[i] - deep) / rim);
		if (t > 0) out[i] = Math.min(255, Math.round(t * 255));
	}
	return out;
}

/**
 * Spread known vertex colours over the rest of the surface. Works on the welded
 * mesh, coarse to fine: colour first walks outward ring by ring, then a few
 * smoothing sweeps settle it into an even blend.
 */
export function spreadColors(positions, indices, colors, weights, sweeps = 60) {
	const n = positions.length / 3;
	const deg = new Uint32Array(n + 1);
	for (let t = 0; t < indices.length; t += 3) {
		deg[indices[t] + 1] += 2;
		deg[indices[t + 1] + 1] += 2;
		deg[indices[t + 2] + 1] += 2;
	}
	for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
	const fill = deg.slice(0, n);
	const adj = new Uint32Array(deg[n]);
	for (let t = 0; t < indices.length; t += 3) {
		const a = indices[t];
		const b = indices[t + 1];
		const c = indices[t + 2];
		adj[fill[a]++] = b; adj[fill[a]++] = c;
		adj[fill[b]++] = a; adj[fill[b]++] = c;
		adj[fill[c]++] = a; adj[fill[c]++] = b;
	}
	const out = new Float32Array(colors);
	const known = new Uint8Array(n);
	let ring = [];
	const mean = [0, 0, 0];
	let total = 0;
	for (let i = 0; i < n; i++) {
		if (weights[i] <= 0.02) continue;
		known[i] = 1;
		ring.push(i);
		total += weights[i];
		for (let c = 0; c < 3; c++) mean[c] += colors[i * 3 + c] * weights[i];
	}
	for (let c = 0; c < 3; c++) mean[c] = total ? mean[c] / total : 160;
	while (ring.length) {
		const grown = [];
		for (const i of ring) {
			for (let e = deg[i]; e < deg[i + 1]; e++) {
				const j = adj[e];
				if (known[j]) continue;
				known[j] = 2;
				grown.push(j);
			}
		}
		for (const j of grown) {
			let m = 0;
			const sum = [0, 0, 0];
			for (let e = deg[j]; e < deg[j + 1]; e++) {
				const o = adj[e];
				if (!known[o] || known[o] === 2) continue;
				m++;
				for (let c = 0; c < 3; c++) sum[c] += out[o * 3 + c];
			}
			for (let c = 0; c < 3; c++) out[j * 3 + c] = m ? sum[c] / m : mean[c];
		}
		for (const j of grown) known[j] = 1;
		ring = grown;
	}
	// Loose pieces nothing reached take the subject's average colour.
	for (let i = 0; i < n; i++) if (!known[i]) for (let c = 0; c < 3; c++) out[i * 3 + c] = mean[c];
	for (let s = 0; s < sweeps; s++) {
		for (let i = 0; i < n; i++) {
			const w = weights[i];
			if (w > 0.98) continue;
			const m = deg[i + 1] - deg[i];
			if (!m) continue;
			let r = 0;
			let g = 0;
			let b = 0;
			for (let e = deg[i]; e < deg[i + 1]; e++) {
				const o = adj[e] * 3;
				r += out[o];
				g += out[o + 1];
				b += out[o + 2];
			}
			out[i * 3] = w * colors[i * 3] + (1 - w) * (r / m);
			out[i * 3 + 1] = w * colors[i * 3 + 1] + (1 - w) * (g / m);
			out[i * 3 + 2] = w * colors[i * 3 + 2] + (1 - w) * (b / m);
		}
	}
	return out;
}

/**
 * Bake the photo onto the shape.
 *
 * @param {{positions:Float32Array, indices:Uint32Array}} mesh welded, world space
 * @param {{data:Uint8Array, mask:Uint8Array, width:number, height:number}} photo RGBA plus the subject mask
 * @param {object} fit result of fitPose
 * @param {{size?:number}} [opts] atlas edge in pixels
 */
export function bakePhoto({ positions, indices }, photo, fit, { size = 2048 } = {}) {
	const normals = vertexNormals(positions, indices);
	const screen = projectVertices(positions, fit);
	const dmap = depthMap(screen, indices, photo.width, photo.height);
	const rim = Math.max(2, Math.round((Math.max(photo.width, photo.height) / 1024) * 4));
	const inset = insetMask(photo.mask, photo.width, photo.height, rim, dmap);
	const sample = makeSampler(photo, dmap, inset);
	const { center, radius } = fit.frame;
	const m = viewMatrix(fit.pose);
	const dist = cameraDistance(fit.pose.persp || 0);
	const { scale, cx, cy } = fit.project;
	const mirror = mirrorScore(positions, indices, fit.frame);
	let symmetric = mirror >= MIRROR_MIN;
	const rgb = [0, 0, 0];

	// Colour at any surface point: straight from the photo, else its mirror twin.
	const look = (x, y, z, nx, ny, nz) => {
		const vx = m[0] * x + m[1] * y + m[2] * z;
		const vy = m[3] * x + m[4] * y + m[5] * z;
		const vz = m[6] * x + m[7] * y + m[8] * z;
		const s = dist === Infinity ? 1 : dist / (dist - vz);
		let facing;
		if (dist === Infinity) facing = m[6] * nx + m[7] * ny + m[8] * nz;
		else {
			const ex = m[6] * dist - x;
			const ey = m[7] * dist - y;
			const ez = m[8] * dist - z;
			facing = (ex * nx + ey * ny + ez * nz) / len(ex, ey, ez);
		}
		return sample(vx * s * scale + cx, -vy * s * scale + cy, vz, facing, rgb);
	};
	const n = positions.length / 3;
	const vcol = new Float32Array(n * 3);
	const vw = new Float32Array(n);
	const at = (v, k) => (positions[v * 3 + k] - center[k]) / radius;
	let seen = 0;
	let twins = 0;
	let differ = 0;
	for (let v = 0; v < n; v++) {
		const i = v * 3;
		const w = look(at(v, 0), at(v, 1), at(v, 2), normals[i], normals[i + 1], normals[i + 2]);
		vw[v] = w;
		if (w <= 0.02) continue;
		seen++;
		for (let c = 0; c < 3; c++) vcol[i + c] = rgb[c];
		if (!symmetric || w < 0.7) continue;
		if (look(-at(v, 0), at(v, 1), at(v, 2), -normals[i], normals[i + 1], normals[i + 2]) < 0.7) continue;
		twins++;
		differ += (Math.abs(rgb[0] - vcol[i]) + Math.abs(rgb[1] - vcol[i + 1]) + Math.abs(rgb[2] - vcol[i + 2])) / 3;
	}
	if (twins > 200 && differ / twins > MIRROR_COLOR_MAX) symmetric = false;
	const color = (x, y, z, nx, ny, nz, out) => {
		const w = look(x, y, z, nx, ny, nz);
		out[0] = rgb[0]; out[1] = rgb[1]; out[2] = rgb[2]; out[3] = w;
		if (w >= 0.6 || !symmetric) return;
		const twin = look(-x, y, z, -nx, ny, nz) * (1 - w);
		if (twin <= 0) return;
		const sum = w + twin;
		for (let c = 0; c < 3; c++) out[c] = (out[c] * w + rgb[c] * twin) / sum;
		out[3] = sum;
	};

	const px = [0, 0, 0, 0];
	for (let v = 0; v < n; v++) {
		const i = v * 3;
		color(at(v, 0), at(v, 1), at(v, 2), normals[i], normals[i + 1], normals[i + 2], px);
		vcol[i] = px[0]; vcol[i + 1] = px[1]; vcol[i + 2] = px[2];
		vw[v] = px[3];
	}
	const filled = spreadColors(positions, indices, vcol, vw);

	const un = unwrap(positions, indices, size);
	const tex = new Uint8ClampedArray(size * size * 4);
	const covered = new Uint8Array(size * size);
	const { uvs, remap } = un;
	const idx = un.indices;
	for (let t = 0; t < idx.length; t += 3) {
		const a = idx[t];
		const b = idx[t + 1];
		const c = idx[t + 2];
		const ax = uvs[a * 2];
		const ay = uvs[a * 2 + 1];
		const bx = uvs[b * 2];
		const by = uvs[b * 2 + 1];
		const qx = uvs[c * 2];
		const qy = uvs[c * 2 + 1];
		const area = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
		if (Math.abs(area) < 1e-9) continue;
		const y0 = Math.max(0, Math.ceil(Math.min(ay, by, qy) - 1));
		const y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, qy)));
		const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, qx) - 1));
		const x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, qx)));
		const A = remap[a] * 3;
		const B = remap[b] * 3;
		const C = remap[c] * 3;
		const slack = 0.5 / Math.sqrt(Math.abs(area) + 1);
		const blind = vw[remap[a]] <= 0 && vw[remap[b]] <= 0 && vw[remap[c]] <= 0;
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const o = y * size + x;
				const dx = x + 0.5 - ax;
				const dy = y + 0.5 - ay;
				let u = (dx * (qy - ay) - dy * (qx - ax)) / area;
				let v = ((bx - ax) * dy - (by - ay) * dx) / area;
				const inside = u >= 0 && v >= 0 && u + v <= 1;
				if (!inside) {
					if (covered[o] || u < -slack || v < -slack || u + v > 1 + slack) continue;
					u = Math.min(1, Math.max(0, u));
					v = Math.min(1 - u, Math.max(0, v));
				}
				const w = 1 - u - v;
				if (blind) {
					for (let ch = 0; ch < 3; ch++) tex[o * 4 + ch] = w * filled[A + ch] + u * filled[B + ch] + v * filled[C + ch];
					tex[o * 4 + 3] = 255;
					covered[o] = inside ? 2 : 1;
					continue;
				}
				let nx = w * normals[A] + u * normals[B] + v * normals[C];
				let ny = w * normals[A + 1] + u * normals[B + 1] + v * normals[C + 1];
				let nz = w * normals[A + 2] + u * normals[B + 2] + v * normals[C + 2];
				const l = len(nx, ny, nz) || 1;
				nx /= l; ny /= l; nz /= l;
				color(
					(w * positions[A] + u * positions[B] + v * positions[C] - center[0]) / radius,
					(w * positions[A + 1] + u * positions[B + 1] + v * positions[C + 1] - center[1]) / radius,
					(w * positions[A + 2] + u * positions[B + 2] + v * positions[C + 2] - center[2]) / radius,
					nx, ny, nz, px,
				);
				const k = Math.min(1, px[3]);
				for (let ch = 0; ch < 3; ch++) {
					const spread = w * filled[A + ch] + u * filled[B + ch] + v * filled[C + ch];
					tex[o * 4 + ch] = px[ch] * k + spread * (1 - k);
				}
				tex[o * 4 + 3] = 255;
				covered[o] = inside ? 2 : 1;
			}
		}
	}
	bleed(tex, covered, size, 8);

	const outPos = new Float32Array(remap.length * 3);
	const outNor = new Float32Array(remap.length * 3);
	const outUv = new Float32Array(remap.length * 2);
	for (let i = 0; i < remap.length; i++) {
		const s = remap[i] * 3;
		for (let k = 0; k < 3; k++) {
			outPos[i * 3 + k] = positions[s + k];
			outNor[i * 3 + k] = normals[s + k];
		}
		outUv[i * 2] = uvs[i * 2] / size;
		outUv[i * 2 + 1] = uvs[i * 2 + 1] / size;
	}
	return {
		positions: outPos,
		normals: outNor,
		uvs: outUv,
		indices: idx,
		texture: { data: tex, width: size, height: size },
		stats: { seenShare: seen / n, mirror, symmetric, twinDiff: twins ? differ / twins : null, charts: un.charts },
	};
}

/** Grow painted texels outward so filtering and mipmaps never pull in empty atlas. */
function bleed(tex, covered, size, steps) {
	const mean = [0, 0, 0];
	let painted = 0;
	const touching = (i) => {
		const x = i % size;
		if (x && covered[i - 1]) return i - 1;
		if (x < size - 1 && covered[i + 1]) return i + 1;
		if (i >= size && covered[i - size]) return i - size;
		if (i + size < covered.length && covered[i + size]) return i + size;
		return -1;
	};
	let edge = [];
	for (let i = 0; i < covered.length; i++) {
		if (covered[i]) {
			painted++;
			for (let c = 0; c < 3; c++) mean[c] += tex[i * 4 + c];
		} else if (touching(i) >= 0) edge.push(i);
	}
	for (let s = 0; s < steps && edge.length; s++) {
		const from = edge.map(touching);
		edge.forEach((i, k) => {
			covered[i] = 1;
			for (let c = 0; c < 3; c++) tex[i * 4 + c] = tex[from[k] * 4 + c];
			tex[i * 4 + 3] = 255;
		});
		const grown = new Set();
		for (const i of edge) {
			const x = i % size;
			if (x && !covered[i - 1]) grown.add(i - 1);
			if (x < size - 1 && !covered[i + 1]) grown.add(i + 1);
			if (i >= size && !covered[i - size]) grown.add(i - size);
			if (i + size < covered.length && !covered[i + size]) grown.add(i + size);
		}
		edge = [...grown];
	}
	for (let i = 0; i < covered.length; i++) {
		if (covered[i]) continue;
		for (let c = 0; c < 3; c++) tex[i * 4 + c] = mean[c] / (painted || 1);
		tex[i * 4 + 3] = 255;
	}
}
