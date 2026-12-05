// Proxy body: the template mesh carried onto the fitted skeleton, posed like the
// scan, then pushed out (or pulled in) along its normals to the outer surface of
// the splat centres, with Laplacian smoothing of the displacement field so
// unseen regions (armpits, crotch, soles) follow their neighbours. The result is
// un-posed back to the bind pose, which is what the GLB stores.

import { add, mat3MulVec, scale, sub } from './geometry.js';

/** Template vertices on the fitted bind skeleton: per joint, a uniform scale plus a stretch along the bone. */
export function transferToBind(tpl, fit) {
	const n = tpl.positions.length / 3;
	const out = new Float32Array(n * 3);
	const s = fit.scale;
	// Each joint's bone axis (towards its primary child) and stretch factor.
	const axis = tpl.names.map((_, j) => {
		const kids = tpl.children[j];
		if (!kids.length) return null;
		let best = kids[0];
		for (const c of kids) if (tpl.offsets[c][0] ** 2 + tpl.offsets[c][1] ** 2 + tpl.offsets[c][2] ** 2 > tpl.offsets[best][0] ** 2 + tpl.offsets[best][1] ** 2 + tpl.offsets[best][2] ** 2) best = c;
		const o = tpl.offsets[best];
		const l = Math.hypot(o[0], o[1], o[2]);
		return l > 1e-6 ? { u: [o[0] / l, o[1] / l, o[2] / l], k: fit.boneScale[best], len: l } : null;
	});
	for (let i = 0; i < n; i++) {
		const v = [tpl.positions[i * 3], tpl.positions[i * 3 + 1], tpl.positions[i * 3 + 2]];
		const acc = [0, 0, 0];
		let wsum = 0;
		for (let c = 0; c < 4; c++) {
			const w = tpl.skinWeights[i * 4 + c];
			if (!(w > 0)) continue;
			const j = tpl.skinJoints[i * 4 + c];
			let d = sub(v, tpl.world[j]);
			const ax = axis[j];
			if (ax) {
				// Stretch the part of d that lies along the bone (only ahead of the joint, up to its length).
				const t = Math.min(Math.max(0, d[0] * ax.u[0] + d[1] * ax.u[1] + d[2] * ax.u[2]), ax.len);
				d = add(d, scale(ax.u, (ax.k - 1) * t));
			}
			const p = add(fit.bindWorld[j], scale(d, s));
			acc[0] += w * p[0]; acc[1] += w * p[1]; acc[2] += w * p[2];
			wsum += w;
		}
		out[i * 3] = acc[0] / wsum; out[i * 3 + 1] = acc[1] / wsum; out[i * 3 + 2] = acc[2] / wsum;
	}
	return out;
}

/** Blended capture-pose transform of one vertex: A = sum w_j [R_j | p_j - R_j b_j]. */
function blended(tpl, fit, i) {
	const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
	const t = [0, 0, 0];
	let wsum = 0;
	for (let c = 0; c < 4; c++) {
		const w = tpl.skinWeights[i * 4 + c];
		if (!(w > 0)) continue;
		const j = tpl.skinJoints[i * 4 + c];
		const Rj = fit.captureRot[j];
		const tj = sub(fit.captureWorld[j], mat3MulVec(Rj, fit.bindWorld[j]));
		for (let a = 0; a < 3; a++) {
			for (let b = 0; b < 3; b++) R[a][b] += w * Rj[a][b];
			t[a] += w * tj[a];
		}
		wsum += w;
	}
	for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) R[a][b] /= wsum; t[a] /= wsum; }
	return { R, t };
}

/** Linear blend skinning from bind to capture pose. */
export function poseToCapture(tpl, fit, bindPositions) {
	const n = bindPositions.length / 3;
	const out = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const { R, t } = blended(tpl, fit, i);
		const p = mat3MulVec(R, [bindPositions[i * 3], bindPositions[i * 3 + 1], bindPositions[i * 3 + 2]]);
		out[i * 3] = p[0] + t[0]; out[i * 3 + 1] = p[1] + t[1]; out[i * 3 + 2] = p[2] + t[2];
	}
	return out;
}

/** Inverse of poseToCapture, vertex by vertex (each blended matrix is inverted exactly). */
export function unposeToBind(tpl, fit, capturePositions) {
	const n = capturePositions.length / 3;
	const out = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const { R, t } = blended(tpl, fit, i);
		const inv = invert3(R);
		const p = mat3MulVec(inv, sub([capturePositions[i * 3], capturePositions[i * 3 + 1], capturePositions[i * 3 + 2]], t));
		out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
	}
	return out;
}

function invert3(m) {
	const [[a, b, c], [d, e, f], [g, h, k]] = m;
	const A = e * k - f * h, B = -(d * k - f * g), C = d * h - e * g;
	const det = a * A + b * B + c * C;
	if (Math.abs(det) < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	const r = 1 / det;
	return [
		[A * r, -(b * k - c * h) * r, (b * f - c * e) * r],
		[B * r, (a * k - c * g) * r, -(a * f - c * d) * r],
		[C * r, -(a * h - b * g) * r, (a * e - b * d) * r],
	];
}

/** Area-weighted vertex normals. */
export function vertexNormals(positions, index) {
	const n = new Float32Array(positions.length);
	for (let f = 0; f < index.length; f += 3) {
		const ia = index[f] * 3, ib = index[f + 1] * 3, ic = index[f + 2] * 3;
		const ux = positions[ib] - positions[ia], uy = positions[ib + 1] - positions[ia + 1], uz = positions[ib + 2] - positions[ia + 2];
		const vx = positions[ic] - positions[ia], vy = positions[ic + 1] - positions[ia + 1], vz = positions[ic + 2] - positions[ia + 2];
		const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
		for (const o of [ia, ib, ic]) { n[o] += cx; n[o + 1] += cy; n[o + 2] += cz; }
	}
	for (let i = 0; i < n.length; i += 3) {
		const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
		n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
	}
	return n;
}

/** Vertex adjacency (CSR) from a triangle index. */
export function adjacency(vertexCount, index) {
	const sets = Array.from({ length: vertexCount }, () => new Set());
	for (let f = 0; f < index.length; f += 3) {
		const a = index[f], b = index[f + 1], c = index[f + 2];
		sets[a].add(b); sets[a].add(c); sets[b].add(a); sets[b].add(c); sets[c].add(a); sets[c].add(b);
	}
	const offsets = new Uint32Array(vertexCount + 1);
	for (let i = 0; i < vertexCount; i++) offsets[i + 1] = offsets[i] + sets[i].size;
	const list = new Uint32Array(offsets[vertexCount]);
	for (let i = 0; i < vertexCount; i++) list.set([...sets[i]], offsets[i]);
	return { offsets, list };
}

/** Dense uniform grid over points (CSR layout), for nearest-point queries. */
export class PointGrid {
	constructor(points, cell) {
		this.points = points;
		this.cell = cell;
		const count = points.length / 3;
		const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) {
			const v = points[i * 3 + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
		if (!count) { min.fill(0); max.fill(0); }
		this.min = min;
		this.dims = [0, 1, 2].map((a) => Math.max(1, Math.floor((max[a] - min[a]) / cell) + 1));
		const cells = this.dims[0] * this.dims[1] * this.dims[2];
		const cellOf = new Uint32Array(count);
		const start = new Uint32Array(cells + 1);
		for (let i = 0; i < count; i++) {
			const c = this.cellIndex(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
			cellOf[i] = c;
			start[c + 1]++;
		}
		for (let c = 0; c < cells; c++) start[c + 1] += start[c];
		const fill = start.slice(0, cells);
		const items = new Uint32Array(count);
		for (let i = 0; i < count; i++) items[fill[cellOf[i]]++] = i;
		this.start = start;
		this.items = items;
	}
	axisCell(v, a) { return Math.min(this.dims[a] - 1, Math.max(0, Math.floor((v - this.min[a]) / this.cell))); }
	cellIndex(x, y, z) { return (this.axisCell(z, 2) * this.dims[1] + this.axisCell(y, 1)) * this.dims[0] + this.axisCell(x, 0); }
	/** Nearest point within maxR, by growing shells of cells; -1 when there is none. */
	nearest(x, y, z, maxR) {
		const cx = this.axisCell(x, 0), cy = this.axisCell(y, 1), cz = this.axisCell(z, 2);
		const [dx, dy, dz] = this.dims;
		const P = this.points;
		let best = -1, bestD2 = maxR * maxR;
		const rings = Math.ceil(maxR / this.cell) + 1;
		for (let r = 0; r <= rings; r++) {
			if (best >= 0 && (r - 1) * this.cell > Math.sqrt(bestD2)) break;
			for (let c = cz - r; c <= cz + r; c++) {
				if (c < 0 || c >= dz) continue;
				for (let b = cy - r; b <= cy + r; b++) {
					if (b < 0 || b >= dy) continue;
					const edge = c === cz - r || c === cz + r || b === cy - r || b === cy + r;
					for (let a = cx - r; a <= cx + r; a += edge ? 1 : 2 * r || 1) {
						if (a < 0 || a >= dx) continue;
						const cell = (c * dy + b) * dx + a;
						for (let k = this.start[cell]; k < this.start[cell + 1]; k++) {
							const i = this.items[k];
							const ex = P[i * 3] - x, ey = P[i * 3 + 1] - y, ez = P[i * 3 + 2] - z;
							const d2 = ex * ex + ey * ey + ez * ez;
							if (d2 < bestD2) { bestD2 = d2; best = i; }
						}
					}
				}
			}
		}
		return best;
	}
}

/**
 * Fit the posed proxy to the splat centres.
 * @param {Float32Array} positions capture-pose proxy vertices
 * @param {Uint32Array} index
 * @param {Float32Array} centers splat centres, canonical frame
 * @param {{ height: number, iterations?: number, smoothing?: number, maxOffset?: number }} opts
 * @returns {{ positions: Float32Array, coverage: number, meanAbsOffset: number, maxOffset: number }}
 *   coverage: fraction of fitted vertices with a splat centre within 3% of the height, i.e. how much
 *   of the template the scan actually has surface for (the rest was smoothed in from neighbours)
 */
export function fitProxyToSplats(positions, index, centers, { height, iterations = 4, smoothing = 6, maxOffset = null, quantileOuter = 0.85 } = {}) {
	const n = positions.length / 3;
	const m = centers.length / 3;
	const limit = maxOffset ?? height * 0.05;
	const reach = height * 0.06;
	const adj = adjacency(n, index);
	let cur = Float32Array.from(positions);
	const total = new Float32Array(n);
	const owner = new Int32Array(m);
	const along = new Float32Array(m);
	for (let it = 0; it < iterations; it++) {
		const normals = vertexNormals(cur, index);
		// Each splat votes for its nearest proxy vertex with its offset along that vertex's normal.
		const grid = new PointGrid(cur, height * 0.012);
		const counts = new Uint32Array(n + 1);
		for (let k = 0; k < m; k++) {
			const x = centers[k * 3], y = centers[k * 3 + 1], z = centers[k * 3 + 2];
			const v = grid.nearest(x, y, z, reach);
			owner[k] = v;
			if (v < 0) continue;
			along[k] = (x - cur[v * 3]) * normals[v * 3] + (y - cur[v * 3 + 1]) * normals[v * 3 + 1] + (z - cur[v * 3 + 2]) * normals[v * 3 + 2];
			counts[v + 1]++;
		}
		for (let i = 0; i < n; i++) counts[i + 1] += counts[i];
		const fill = counts.slice(0, n);
		const votes = new Float32Array(counts[n]);
		for (let k = 0; k < m; k++) if (owner[k] >= 0) votes[fill[owner[k]]++] = along[k];
		const step = new Float32Array(n);
		const has = new Uint8Array(n);
		for (let i = 0; i < n; i++) {
			const a = counts[i], b = counts[i + 1];
			if (b - a < 3) continue;
			// The outer shell: a high quantile along the normal, robust to stray outer splats.
			const sorted = votes.subarray(a, b).sort();
			step[i] = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantileOuter))];
			has[i] = 1;
		}
		// Smooth the step field: measured vertices hold half their value, others relax to neighbours.
		let field = step;
		for (let k = 0; k < smoothing; k++) {
			const next = new Float32Array(n);
			for (let i = 0; i < n; i++) {
				let sum = 0, cnt = 0;
				for (let a = adj.offsets[i]; a < adj.offsets[i + 1]; a++) { sum += field[adj.list[a]]; cnt++; }
				const avg = cnt ? sum / cnt : field[i];
				next[i] = has[i] ? 0.5 * step[i] + 0.5 * avg : avg;
			}
			field = next;
		}
		for (let i = 0; i < n; i++) {
			const d = Math.max(-limit - total[i], Math.min(limit - total[i], field[i] * 0.7));
			total[i] += d;
			cur[i * 3] += normals[i * 3] * d;
			cur[i * 3 + 1] += normals[i * 3 + 1] * d;
			cur[i * 3 + 2] += normals[i * 3 + 2] * d;
		}
	}
	let sumAbs = 0, maxAbs = 0;
	for (let i = 0; i < n; i++) { const a = Math.abs(total[i]); sumAbs += a; if (a > maxAbs) maxAbs = a; }
	// Coverage is measured from the scan's side: a vertex counts when real splats sit near it. A
	// vote count per vertex would undercount a dense template, where neighbours split the votes.
	const near = height * 0.03;
	const scan = new PointGrid(centers, height * 0.015);
	let found = 0;
	for (let i = 0; i < n; i++) if (scan.nearest(cur[i * 3], cur[i * 3 + 1], cur[i * 3 + 2], near) >= 0) found++;
	return { positions: cur, coverage: found / n, meanAbsOffset: sumAbs / n, maxOffset: maxAbs };
}
