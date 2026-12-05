// Split a colored model into the few filaments a multi-material FDM printer
// actually holds.
//
// A generated model carries its color in a 2K texture: tens of thousands of
// distinct shades. A full-color binder-jet machine can reproduce that (the
// per-vertex colorgroup export-3mf.js writes), but a consumer printer with an
// AMS, an MMU or a tool changer holds two to eight spools. Before a slicer can
// print the model in color, every triangle has to be assigned to one of those
// spools. This module makes that assignment:
//
//   1. Sample the color of every triangle at four points (the centroid and
//      three interior points), from the base-color texture where there is one,
//      so a detail that falls between vertices (an eye, a stripe) is seen.
//   2. Bin the samples into a 15-bit sRGB histogram weighted by surface area,
//      so the palette reflects what you see, not how densely it is meshed.
//   3. Cluster the bins in CIELAB with an area-weighted k-means. Seeding is
//      deterministic (greedy weighted farthest point), so one model always
//      gives one palette and the slicer file's bytes never drift.
//      With a caller palette ("navy body, red trim"), the clusters are seeded
//      at those colors instead, so slot N is the color the caller named.
//   4. Give each triangle the majority filament of its samples.
//   5. Clean up for the nozzle: a majority filter smooths serrated borders,
//      and islands smaller than a few square millimetres at print size merge
//      into the neighbor they share the most edge with. A 0.4 mm nozzle cannot
//      lay down a 1 mm speck of red, and trying costs a purge per layer.
//
// The output is a filament slot per triangle plus the palette and the share of
// surface each slot covers. export-3mf.js turns that into the per-triangle
// `paint_color` attribute OrcaSlicer, Bambu Studio and PrusaSlicer read.

import { boundsOf, sampleTexel, weldPositions } from './mesh-io.js';
import { placeOnBed } from './slicer.js';
import { export3mf } from './export-3mf.js';

export const MIN_FILAMENTS = 2;
export const MAX_FILAMENTS = 8;
export const DEFAULT_FILAMENTS = 4;

// Islands smaller than this, at print size, are merged into a neighbor. About a
// 1.4 mm square: three to four extrusion widths on a 0.4 mm nozzle.
export const DEFAULT_MIN_ISLAND_MM2 = 2;

// Two auto clusters closer than this (CIE76 delta E) are one filament: no
// spool shop sells colors that close, and keeping both wastes an AMS slot.
const MERGE_DELTA_E = 6;
const KMEANS_ITERATIONS = 40;
const SMOOTH_PASSES = 2;
const ISLAND_PASSES = 6;

// Barycentric sample points per triangle: the centroid first (it breaks ties),
// then one point toward each corner.
const SAMPLE_POINTS = [
	[1 / 3, 1 / 3, 1 / 3],
	[2 / 3, 1 / 6, 1 / 6],
	[1 / 6, 2 / 3, 1 / 6],
	[1 / 6, 1 / 6, 2 / 3],
];
const SAMPLES = SAMPLE_POINTS.length;
const BINS = 1 << 15;

export class FilamentSpecError extends Error {
	constructor(message, code = 'invalid_filaments') {
		super(message);
		this.name = 'FilamentSpecError';
		this.code = code;
	}
}

/**
 * Parse a filament request: a count ("4") or a dash-separated palette of hex
 * colors ("1b2a6b-c0392b"), the same text the slicer URL path carries.
 * Returns null for an empty value (single-color, no split).
 *
 * @param {string|number|string[]|null|undefined} raw
 * @returns {{ count: number, palette: string[]|null } | null}
 */
export function parseFilamentSpec(raw) {
	if (raw === null || raw === undefined || raw === '') return null;
	if (Array.isArray(raw)) return parseFilamentSpec(raw.map((c) => String(c).replace(/^#/, '')).join('-'));
	// `4color` is the URL path form of a count.
	const text = String(raw).trim().toLowerCase().replace(/^(\d+)colou?rs?$/, '$1');
	if (/^\d+$/.test(text)) {
		const count = Number(text);
		if (count < MIN_FILAMENTS || count > MAX_FILAMENTS) {
			throw new FilamentSpecError(`filaments must be from ${MIN_FILAMENTS} to ${MAX_FILAMENTS}.`);
		}
		return { count, palette: null };
	}
	const parts = text.split('-').map((p) => p.replace(/^#/, ''));
	if (!parts.every((p) => /^[0-9a-f]{6}$/.test(p))) {
		throw new FilamentSpecError('filaments must be a count (2 to 8) or hex colors joined by dashes, e.g. 1b2a6b-c0392b.');
	}
	if (parts.length < MIN_FILAMENTS || parts.length > MAX_FILAMENTS) {
		throw new FilamentSpecError(`a filament palette needs ${MIN_FILAMENTS} to ${MAX_FILAMENTS} colors.`);
	}
	if (new Set(parts).size !== parts.length) throw new FilamentSpecError('filament palette colors must be distinct.');
	return { count: parts.length, palette: parts.map((p) => p.toUpperCase()) };
}

/** The URL path segment for a spec: `4color` or `1b2a6b-c0392b`. */
export function filamentSegment(spec) {
	if (!spec) return '';
	return spec.palette ? spec.palette.join('-').toLowerCase() : `${spec.count}color`;
}

// ---- color science ----------------------------------------------------------

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
	const c = i / 255;
	SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function labF(t) {
	return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
}

/** sRGB bytes to CIELAB (D65). */
export function rgbToLab(r, g, b) {
	const lr = SRGB_TO_LINEAR[r];
	const lg = SRGB_TO_LINEAR[g];
	const lb = SRGB_TO_LINEAR[b];
	const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
	const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
	const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
	const fx = labF(x);
	const fy = labF(y);
	const fz = labF(z);
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function hexToRgb(hex) {
	const n = parseInt(hex, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
	return [r, g, b]
		.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
		.join('')
		.toUpperCase();
}

const binKey = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
const binRgb = (key) => [((key >> 10) & 31) * 8 + 4, ((key >> 5) & 31) * 8 + 4, (key & 31) * 8 + 4];

function dist2(lab, i, c) {
	const dl = lab[i] - c[0];
	const da = lab[i + 1] - c[1];
	const db = lab[i + 2] - c[2];
	return dl * dl + da * da + db * db;
}

// ---- sampling ---------------------------------------------------------------

function triangleArea(p, a, b, c) {
	const ux = p[b * 3] - p[a * 3];
	const uy = p[b * 3 + 1] - p[a * 3 + 1];
	const uz = p[b * 3 + 2] - p[a * 3 + 2];
	const vx = p[c * 3] - p[a * 3];
	const vy = p[c * 3 + 1] - p[a * 3 + 1];
	const vz = p[c * 3 + 2] - p[a * 3 + 2];
	const cx = uy * vz - uz * vy;
	const cy = uz * vx - ux * vz;
	const cz = ux * vy - uy * vx;
	return 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
}

/**
 * Histogram bin of each sample of each triangle. Texture-backed triangles are
 * sampled from the texture at the sample's interpolated UV (times the
 * interpolated tint); everything else interpolates the per-vertex color.
 */
function sampleTriangles(mesh) {
	const { indices, colors, surface } = mesh;
	const triCount = indices.length / 3;
	const keys = new Uint16Array(triCount * SAMPLES);
	const uvs = surface?.uvs;
	const tints = surface?.tints;
	const triTexture = surface?.triTexture;
	const textures = surface?.textures || [];
	for (let t = 0; t < triCount; t += 1) {
		const a = indices[t * 3];
		const b = indices[t * 3 + 1];
		const c = indices[t * 3 + 2];
		const img = triTexture && triTexture[t] >= 0 ? textures[triTexture[t]] : null;
		for (let s = 0; s < SAMPLES; s += 1) {
			const [wa, wb, wc] = SAMPLE_POINTS[s];
			let r;
			let g;
			let bl;
			if (img) {
				const u = uvs[a * 2] * wa + uvs[b * 2] * wb + uvs[c * 2] * wc;
				const v = uvs[a * 2 + 1] * wa + uvs[b * 2 + 1] * wb + uvs[c * 2 + 1] * wc;
				const [tr, tg, tb] = sampleTexel(img, u, v);
				r = (tr * (tints[a * 3] * wa + tints[b * 3] * wb + tints[c * 3] * wc)) / 255;
				g = (tg * (tints[a * 3 + 1] * wa + tints[b * 3 + 1] * wb + tints[c * 3 + 1] * wc)) / 255;
				bl = (tb * (tints[a * 3 + 2] * wa + tints[b * 3 + 2] * wb + tints[c * 3 + 2] * wc)) / 255;
			} else {
				r = colors[a * 3] * wa + colors[b * 3] * wb + colors[c * 3] * wc;
				g = colors[a * 3 + 1] * wa + colors[b * 3 + 1] * wb + colors[c * 3 + 1] * wc;
				bl = colors[a * 3 + 2] * wa + colors[b * 3 + 2] * wb + colors[c * 3 + 2] * wc;
			}
			keys[t * SAMPLES + s] = binKey(Math.round(r) & 255, Math.round(g) & 255, Math.round(bl) & 255);
		}
	}
	return keys;
}

// ---- clustering -------------------------------------------------------------

/**
 * Weighted k-means over the non-empty histogram bins. `seeds` (Lab triples)
 * fixes the starting centers, and so the identity of each cluster; without
 * seeds the start is a deterministic weighted farthest-point pick.
 */
function clusterBins(binIds, binLab, binWeight, k, seeds) {
	const n = binIds.length;
	const centers = [];
	if (seeds) {
		for (const s of seeds) centers.push([...s]);
	} else {
		let heaviest = 0;
		for (let i = 1; i < n; i += 1) if (binWeight[i] > binWeight[heaviest]) heaviest = i;
		centers.push([binLab[heaviest * 3], binLab[heaviest * 3 + 1], binLab[heaviest * 3 + 2]]);
		const nearest = new Float64Array(n).fill(Infinity);
		while (centers.length < Math.min(k, n)) {
			const last = centers[centers.length - 1];
			let pick = -1;
			let best = 0;
			for (let i = 0; i < n; i += 1) {
				const d = dist2(binLab, i * 3, last);
				if (d < nearest[i]) nearest[i] = d;
				const score = binWeight[i] * nearest[i];
				if (score > best) {
					best = score;
					pick = i;
				}
			}
			if (pick < 0) break; // every remaining bin sits exactly on a center
			centers.push([binLab[pick * 3], binLab[pick * 3 + 1], binLab[pick * 3 + 2]]);
		}
	}

	const assign = new Int32Array(n).fill(-1);
	for (let iter = 0; iter < KMEANS_ITERATIONS; iter += 1) {
		let moved = false;
		for (let i = 0; i < n; i += 1) {
			let bestC = 0;
			let bestD = Infinity;
			for (let c = 0; c < centers.length; c += 1) {
				const d = dist2(binLab, i * 3, centers[c]);
				if (d < bestD) {
					bestD = d;
					bestC = c;
				}
			}
			if (assign[i] !== bestC) {
				assign[i] = bestC;
				moved = true;
			}
		}
		const sum = centers.map(() => [0, 0, 0, 0]);
		for (let i = 0; i < n; i += 1) {
			const s = sum[assign[i]];
			const w = binWeight[i];
			s[0] += binLab[i * 3] * w;
			s[1] += binLab[i * 3 + 1] * w;
			s[2] += binLab[i * 3 + 2] * w;
			s[3] += w;
		}
		for (let c = 0; c < centers.length; c += 1) {
			if (sum[c][3] > 0) centers[c] = [sum[c][0] / sum[c][3], sum[c][1] / sum[c][3], sum[c][2] / sum[c][3]];
		}
		if (!moved) break;
	}
	return { centers, assign };
}

// ---- topology cleanup -------------------------------------------------------

/**
 * Edge adjacency over the position-welded mesh: three neighbor slots per
 * triangle, -1 for a boundary or a non-manifold extra. Welding first matters:
 * UV seams split vertices that are one point in space, and a seam must not
 * read as a border between two islands.
 */
function triangleAdjacency(positions, indices) {
	const { indices: welded } = weldPositions(positions, indices, 1e-3);
	const triCount = welded.length / 3;
	const adjacency = new Int32Array(triCount * 3).fill(-1);
	let size = 1;
	while (size < triCount * 3 * 2) size <<= 1;
	const keyLo = new Uint32Array(size);
	const keyHi = new Uint32Array(size);
	const slot = new Int32Array(size).fill(-1);
	const mask = size - 1;
	for (let t = 0; t < triCount; t += 1) {
		for (let e = 0; e < 3; e += 1) {
			const a = welded[t * 3 + e];
			const b = welded[t * 3 + ((e + 1) % 3)];
			if (a === b) continue;
			const lo = a < b ? a : b;
			const hi = a < b ? b : a;
			let h = (Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca77)) & mask;
			while (slot[h] !== -1 && (keyLo[h] !== lo || keyHi[h] !== hi)) h = (h + 1) & mask;
			if (slot[h] === -1) {
				keyLo[h] = lo;
				keyHi[h] = hi;
				slot[h] = t * 3 + e;
			} else if (slot[h] >= 0) {
				const other = slot[h];
				adjacency[other] = t;
				adjacency[t * 3 + e] = Math.floor(other / 3);
				slot[h] = -2; // paired; a third triangle on this edge stays unlinked
			}
		}
	}
	return adjacency;
}

function smoothLabels(labels, adjacency) {
	let changed = 0;
	const next = Uint8Array.from(labels);
	for (let t = 0; t < labels.length; t += 1) {
		const n0 = adjacency[t * 3];
		const n1 = adjacency[t * 3 + 1];
		const n2 = adjacency[t * 3 + 2];
		if (n0 < 0 || n1 < 0 || n2 < 0) continue;
		const l0 = labels[n0];
		const l1 = labels[n1];
		const l2 = labels[n2];
		const own = labels[t];
		let pick = -1;
		if (l0 === l1 && l0 !== own) pick = l0;
		else if (l1 === l2 && l1 !== own) pick = l1;
		else if (l0 === l2 && l0 !== own) pick = l0;
		if (pick >= 0) {
			next[t] = pick;
			changed += 1;
		}
	}
	labels.set(next);
	return changed;
}

function mergeIslands(labels, adjacency, area, minArea, k) {
	const triCount = labels.length;
	const comp = new Int32Array(triCount);
	const order = new Int32Array(triCount);
	let merged = 0;
	for (let pass = 0; pass < ISLAND_PASSES; pass += 1) {
		comp.fill(-1);
		const starts = [];
		const areas = [];
		let head = 0;
		for (let seed = 0; seed < triCount; seed += 1) {
			if (comp[seed] !== -1) continue;
			const id = starts.length;
			starts.push(head);
			let tail = head;
			order[tail++] = seed;
			comp[seed] = id;
			let sum = 0;
			while (head < tail) {
				const t = order[head++];
				sum += area[t];
				for (let e = 0; e < 3; e += 1) {
					const n = adjacency[t * 3 + e];
					if (n >= 0 && comp[n] === -1 && labels[n] === labels[t]) {
						comp[n] = id;
						order[tail++] = n;
					}
				}
			}
			areas.push(sum);
		}
		starts.push(triCount);
		const small = [];
		for (let c = 0; c < areas.length; c += 1) if (areas[c] < minArea) small.push(c);
		if (!small.length) break;
		small.sort((x, y) => areas[x] - areas[y]);
		let changed = false;
		const votes = new Float64Array(k);
		for (const c of small) {
			votes.fill(0);
			const own = labels[order[starts[c]]];
			for (let i = starts[c]; i < starts[c + 1]; i += 1) {
				const t = order[i];
				for (let e = 0; e < 3; e += 1) {
					const n = adjacency[t * 3 + e];
					if (n >= 0 && labels[n] !== own) votes[labels[n]] += 1;
				}
			}
			let best = -1;
			for (let l = 0; l < k; l += 1) if (votes[l] > 0 && (best < 0 || votes[l] > votes[best])) best = l;
			if (best < 0) continue; // a separate shell of one color: nothing to merge into
			for (let i = starts[c]; i < starts[c + 1]; i += 1) labels[order[i]] = best;
			merged += 1;
			changed = true;
		}
		if (!changed) break;
	}
	return merged;
}

// ---- the public split -------------------------------------------------------

/**
 * Assign every triangle of a colored mesh to one of a few filaments.
 *
 * @param {{ positions: ArrayLike<number>, indices: ArrayLike<number>, colors: Uint8Array|null,
 *   surface?: object|null }} mesh  as mesh-io.js loads it; positions should already be at
 *   print size in millimetres (placeOnBed) so island areas are real mm²
 * @param {{ count: number, palette: string[]|null }} spec  from parseFilamentSpec
 * @param {{ minIslandMm2?: number }} [opts]
 * @returns {{ mode: 'auto'|'palette', filaments: Array<{ slot: number, hex: string, share: number,
 *   modelHex: string|null }>, triangleFilament: Uint8Array,
 *   stats: { requested: number, distinctColors: number, smoothed: number, islandsMerged: number } }}
 */
export function splitFilaments(mesh, spec, { minIslandMm2 = DEFAULT_MIN_ISLAND_MM2 } = {}) {
	if (!spec || !(spec.count >= MIN_FILAMENTS && spec.count <= MAX_FILAMENTS)) {
		throw new FilamentSpecError(`filaments must be from ${MIN_FILAMENTS} to ${MAX_FILAMENTS}.`);
	}
	if (!mesh?.colors) throw new FilamentSpecError('this model carries no color to split into filaments.', 'no_color');
	const { positions, indices } = mesh;
	const triCount = indices.length / 3;

	const area = new Float64Array(triCount);
	let totalArea = 0;
	for (let t = 0; t < triCount; t += 1) {
		area[t] = triangleArea(positions, indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
		totalArea += area[t];
	}

	const keys = sampleTriangles(mesh);
	const hist = new Float64Array(BINS);
	for (let t = 0; t < triCount; t += 1) {
		const w = area[t] / SAMPLES;
		for (let s = 0; s < SAMPLES; s += 1) hist[keys[t * SAMPLES + s]] += w;
	}
	const binIds = [];
	for (let key = 0; key < BINS; key += 1) if (hist[key] > 0) binIds.push(key);
	// A mesh of nothing but zero-area triangles still has colors; weigh each
	// sample equally rather than dropping the model.
	if (!binIds.length) {
		for (let i = 0; i < keys.length; i += 1) hist[keys[i]] += 1;
		for (let key = 0; key < BINS; key += 1) if (hist[key] > 0) binIds.push(key);
	}
	const binLab = new Float64Array(binIds.length * 3);
	const binWeight = new Float64Array(binIds.length);
	const binIndex = new Int32Array(BINS).fill(-1);
	binIds.forEach((key, i) => {
		const [l, a, b] = rgbToLab(...binRgb(key));
		binLab[i * 3] = l;
		binLab[i * 3 + 1] = a;
		binLab[i * 3 + 2] = b;
		binWeight[i] = hist[key];
		binIndex[key] = i;
	});

	const seeds = spec.palette ? spec.palette.map((hex) => rgbToLab(...hexToRgb(hex))) : null;
	let { centers, assign } = clusterBins(binIds, binLab, binWeight, spec.count, seeds);

	// Auto palettes collapse clusters no spool could tell apart.
	if (!spec.palette) {
		let mergedAny = true;
		while (mergedAny && centers.length > 1) {
			mergedAny = false;
			outer: for (let i = 0; i < centers.length; i += 1) {
				for (let j = i + 1; j < centers.length; j += 1) {
					const d = Math.hypot(centers[i][0] - centers[j][0], centers[i][1] - centers[j][1], centers[i][2] - centers[j][2]);
					if (d < MERGE_DELTA_E) {
						centers.splice(j, 1);
						({ centers, assign } = clusterBins(binIds, binLab, binWeight, centers.length, centers));
						mergedAny = true;
						break outer;
					}
				}
			}
		}
	}
	const k = centers.length;

	// Majority vote of each triangle's samples; the centroid breaks ties.
	const labels = new Uint8Array(triCount);
	const counts = new Uint8Array(k);
	for (let t = 0; t < triCount; t += 1) {
		counts.fill(0);
		let best = assign[binIndex[keys[t * SAMPLES]]];
		for (let s = 0; s < SAMPLES; s += 1) counts[assign[binIndex[keys[t * SAMPLES + s]]]] += 1;
		for (let l = 0; l < k; l += 1) if (counts[l] > counts[best]) best = l;
		labels[t] = best;
	}

	const adjacency = triangleAdjacency(positions, indices);
	let smoothed = 0;
	for (let i = 0; i < SMOOTH_PASSES; i += 1) smoothed += smoothLabels(labels, adjacency);
	const islandsMerged = minIslandMm2 > 0 ? mergeIslands(labels, adjacency, area, minIslandMm2, k) : 0;

	// Surface share and the model's own mean color per cluster.
	const share = new Float64Array(k);
	for (let t = 0; t < triCount; t += 1) share[labels[t]] += area[t];
	const rgbSum = Array.from({ length: k }, () => [0, 0, 0, 0]);
	for (let i = 0; i < binIds.length; i += 1) {
		const [r, g, b] = binRgb(binIds[i]);
		const s = rgbSum[assign[i]];
		s[0] += r * binWeight[i];
		s[1] += g * binWeight[i];
		s[2] += b * binWeight[i];
		s[3] += binWeight[i];
	}
	const modelHex = rgbSum.map((s) => (s[3] > 0 ? rgbToHex(s[0] / s[3], s[1] / s[3], s[2] / s[3]) : null));
	const denom = totalArea > 0 ? totalArea : 1;

	// A caller palette keeps its order (slot N is the color they named, even
	// when the model has none of it). An auto palette is ordered by coverage,
	// so slot 1 is the body color, and drops clusters cleanup emptied.
	let order = Array.from({ length: k }, (_, i) => i);
	if (!spec.palette) order = order.filter((i) => share[i] > 0).sort((x, y) => share[y] - share[x] || x - y);
	const remap = new Uint8Array(k);
	order.forEach((oldIdx, newIdx) => {
		remap[oldIdx] = newIdx;
	});
	for (let t = 0; t < triCount; t += 1) labels[t] = remap[labels[t]];

	const filaments = order.map((i, slot) => ({
		slot: slot + 1,
		hex: spec.palette ? spec.palette[i] : modelHex[i],
		share: Math.round((share[i] / denom) * 10000) / 10000,
		modelHex: spec.palette ? (share[i] > 0 ? modelHex[i] : null) : null,
	}));

	return {
		mode: spec.palette ? 'palette' : 'auto',
		filaments,
		triangleFilament: labels,
		stats: { requested: spec.count, distinctColors: binIds.length, smoothed, islandsMerged },
	};
}

/**
 * The whole multi-color handoff: place the mesh on the bed at print size,
 * split it into filaments, and write the painted 3MF.
 *
 * @param {object} mesh  from loadMesh(..., { color: true, surface: true })
 * @param {{ spec: { count: number, palette: string[]|null }, sizeMm?: number|null, title?: string }} opts
 */
export function buildFilament3mf(mesh, { spec, sizeMm = null, title = '' }) {
	const placed = placeOnBed(mesh.positions, { sizeMm });
	const atSize = { positions: placed.positions, indices: mesh.indices, colors: mesh.colors, surface: mesh.surface };
	const split = splitFilaments(atSize, spec);
	const body = export3mf(
		{ positions: placed.positions, indices: mesh.indices, colors: null },
		{
			scale: 1,
			title,
			designer: 'three.ws',
			description: split.filaments
				.map((f) => `Filament ${f.slot}: #${f.hex} (${Math.round(f.share * 100)}% of the surface)`)
				.join('; '),
			filaments: { palette: split.filaments.map((f) => f.hex), triangle: split.triangleFilament },
		},
	);
	const bounds = boundsOf(placed.positions);
	return {
		body,
		split,
		sizeMode: placed.mode,
		sizeMm: placed.sizeMm,
		triangles: mesh.indices.length / 3,
		heightMm: bounds ? bounds.size[2] : 0,
	};
}
