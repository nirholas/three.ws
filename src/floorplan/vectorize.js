/**
 * Floor plan vectorizer: raster pixels in, walls / doors / windows / rooms out.
 *
 * Deterministic computer vision, no model: walls are measured from the drawing
 * itself, so their positions are exact rather than guessed. A vision model only
 * adds the semantics a pixel pass cannot read (room names, printed dimensions),
 * see api/floorplan.js. Pure functions over typed arrays, so the same code runs
 * in the page's Web Worker and in the Node tests.
 *
 * Pipeline:
 *   1. ink mask (Otsu threshold on luminance)
 *   2. wall thickness T = mode of the per-pixel stroke thickness
 *   3. "thick" plans keep only strokes about T wide (drops text, furniture,
 *      dimension lines); hand sketches with no thick strokes use "line" mode
 *   4. Zhang-Suen skeleton -> traced polylines -> Douglas-Peucker segments
 *   5. snap near-axis walls, merge collinear and double-line walls
 *   6. close corners, turn gaps into doors (empty gap) or windows (thin lines
 *      drawn across the gap)
 *   7. rooms = enclosed regions of the wall raster, traced to polygons
 *
 * All coordinates are image pixels, origin top-left, y down.
 */

/** @typedef {{ id: string, x1: number, y1: number, x2: number, y2: number, t: number }} Wall */
/** @typedef {{ id: string, type: 'door'|'window', x1: number, y1: number, x2: number, y2: number }} Opening */
/** @typedef {{ id: string, polygon: number[][], area: number, cx: number, cy: number }} Room */

const DEG = Math.PI / 180;

// ── 1. ink ───────────────────────────────────────────────────────────────────

/** Luminance of RGBA pixels, with transparent pixels read as white paper. */
export function toGray(rgba, width, height) {
	const n = width * height;
	const gray = new Uint8Array(n);
	for (let i = 0, p = 0; i < n; i++, p += 4) {
		const a = rgba[p + 3] / 255;
		const l = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
		gray[i] = Math.round(l * a + 255 * (1 - a));
	}
	return gray;
}

/** Otsu's threshold over a grayscale histogram. */
export function otsuThreshold(gray) {
	const hist = new Float64Array(256);
	for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
	const total = gray.length;
	let sum = 0;
	for (let t = 0; t < 256; t++) sum += t * hist[t];
	let sumB = 0;
	let wB = 0;
	let best = 0;
	let threshold = 128;
	for (let t = 0; t < 256; t++) {
		wB += hist[t];
		if (!wB) continue;
		const wF = total - wB;
		if (!wF) break;
		sumB += t * hist[t];
		const mB = sumB / wB;
		const mF = (sum - sumB) / wF;
		const between = wB * wF * (mB - mF) * (mB - mF);
		if (between > best) {
			best = between;
			threshold = t;
		}
	}
	return threshold;
}

export function inkMask(gray, threshold = otsuThreshold(gray)) {
	const mask = new Uint8Array(gray.length);
	// Paper is the majority: if the image is mostly dark it is a negative
	// (white lines on a dark background), so ink is the light side.
	let dark = 0;
	for (let i = 0; i < gray.length; i++) if (gray[i] <= threshold) dark++;
	const inverted = dark > gray.length * 0.5;
	for (let i = 0; i < gray.length; i++) mask[i] = inverted ? (gray[i] > threshold ? 1 : 0) : gray[i] <= threshold ? 1 : 0;
	return mask;
}

// ── 2. stroke thickness ──────────────────────────────────────────────────────

/** Per-pixel stroke thickness: min(horizontal run, vertical run) through the pixel. */
export function strokeThickness(mask, width, height) {
	const h = new Uint16Array(mask.length);
	for (let y = 0; y < height; y++) {
		let x = 0;
		const row = y * width;
		while (x < width) {
			if (!mask[row + x]) {
				x++;
				continue;
			}
			let e = x;
			while (e < width && mask[row + e]) e++;
			const len = Math.min(e - x, 65535);
			for (let k = x; k < e; k++) h[row + k] = len;
			x = e;
		}
	}
	const out = new Uint16Array(mask.length);
	for (let x = 0; x < width; x++) {
		let y = 0;
		while (y < height) {
			if (!mask[y * width + x]) {
				y++;
				continue;
			}
			let e = y;
			while (e < height && mask[e * width + x]) e++;
			const len = Math.min(e - y, 65535);
			for (let k = y; k < e; k++) {
				const i = k * width + x;
				out[i] = Math.min(h[i], len);
			}
			y = e;
		}
	}
	return out;
}

/**
 * The dominant wall thickness. Walls are the thickest strokes that cover a lot
 * of ink; text and furniture are 1-3 px. Returns { t, share } where share is
 * the fraction of ink near thickness t (how wall-dominated the drawing is).
 */
export function estimateWallThickness(thick, mask, maxT = 80) {
	const hist = new Float64Array(maxT + 2);
	let ink = 0;
	for (let i = 0; i < mask.length; i++) {
		if (!mask[i]) continue;
		ink++;
		const t = thick[i];
		if (t <= maxT) hist[t]++;
	}
	if (!ink) return { t: 0, share: 0 };
	// A stroke of thickness t contributes ~t pixels per unit length, so the raw
	// histogram already favours walls over hairlines. Smooth by +-1 for
	// antialiased edges, then take the strongest peak at 3 px or more.
	let bestT = 0;
	let bestV = 0;
	for (let t = 3; t <= maxT; t++) {
		const v = hist[t - 1] * 0.5 + hist[t] + hist[t + 1] * 0.5;
		if (v > bestV) {
			bestV = v;
			bestT = t;
		}
	}
	if (!bestT) return { t: 0, share: 0 };
	let near = 0;
	const lo = Math.max(3, Math.floor(bestT * 0.7));
	const hi = Math.ceil(bestT * 1.5);
	for (let t = lo; t <= Math.min(hi, maxT); t++) near += hist[t];
	return { t: bestT, share: near / ink };
}

// ── morphology ───────────────────────────────────────────────────────────────

function filterSquare(mask, width, height, r, isMax) {
	if (r <= 0) return mask.slice();
	const tmp = new Uint8Array(mask.length);
	const out = new Uint8Array(mask.length);
	const want = isMax ? 1 : 0;
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) {
			let v = isMax ? 0 : 1;
			const a = Math.max(0, x - r);
			const b = Math.min(width - 1, x + r);
			for (let k = a; k <= b; k++) {
				if (mask[row + k] === want) {
					v = want;
					break;
				}
			}
			tmp[row + x] = v;
		}
	}
	for (let x = 0; x < width; x++) {
		for (let y = 0; y < height; y++) {
			let v = isMax ? 0 : 1;
			const a = Math.max(0, y - r);
			const b = Math.min(height - 1, y + r);
			for (let k = a; k <= b; k++) {
				if (tmp[k * width + x] === want) {
					v = want;
					break;
				}
			}
			out[y * width + x] = v;
		}
	}
	return out;
}

export const erode = (m, w, h, r) => filterSquare(m, w, h, r, false);
export const dilate = (m, w, h, r) => filterSquare(m, w, h, r, true);

// ── 4. skeleton ──────────────────────────────────────────────────────────────

/** Zhang-Suen thinning, in place on a copy. */
export function skeletonize(mask, width, height) {
	const img = mask.slice();
	// Clear the 1 px border so neighbour reads never wrap.
	for (let x = 0; x < width; x++) img[x] = img[(height - 1) * width + x] = 0;
	for (let y = 0; y < height; y++) img[y * width] = img[y * width + width - 1] = 0;
	let candidates = [];
	for (let i = 0; i < img.length; i++) if (img[i]) candidates.push(i);
	const kill = [];
	let changed = true;
	while (changed) {
		changed = false;
		for (let pass = 0; pass < 2; pass++) {
			kill.length = 0;
			for (const i of candidates) {
				if (!img[i]) continue;
				const p2 = img[i - width], p3 = img[i - width + 1], p4 = img[i + 1], p5 = img[i + width + 1];
				const p6 = img[i + width], p7 = img[i + width - 1], p8 = img[i - 1], p9 = img[i - width - 1];
				const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
				if (b < 2 || b > 6) continue;
				const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
				if (a !== 1) continue;
				if (pass === 0) {
					if (p2 * p4 * p6 || p4 * p6 * p8) continue;
				} else if (p2 * p4 * p8 || p2 * p6 * p8) continue;
				kill.push(i);
			}
			for (const i of kill) img[i] = 0;
			if (kill.length) changed = true;
		}
		candidates = candidates.filter((i) => img[i]);
	}
	return img;
}

const N8 = (w) => [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];

/** Trace a skeleton into pixel polylines between junctions and endpoints. */
export function traceSkeleton(skel, width) {
	const offs = N8(width);
	const degree = (i) => {
		let d = 0;
		for (const o of offs) if (skel[i + o]) d++;
		return d;
	};
	const isNode = new Uint8Array(skel.length);
	const pixels = [];
	for (let i = 0; i < skel.length; i++) {
		if (!skel[i]) continue;
		pixels.push(i);
		if (degree(i) !== 2) isNode[i] = 1;
	}
	const visited = new Uint8Array(skel.length);
	const lines = [];
	const walk = (start, first) => {
		const path = [start, first];
		let prev = start;
		let cur = first;
		while (!isNode[cur]) {
			visited[cur] = 1;
			let next = -1;
			for (const o of offs) {
				const n = cur + o;
				if (skel[n] && n !== prev && !(visited[n] && !isNode[n]) && n !== start) {
					next = n;
					break;
				}
			}
			if (next < 0) {
				// Closed back onto the start of a loop.
				for (const o of offs) if (cur + o === start && path.length > 3) path.push(start);
				break;
			}
			path.push(next);
			prev = cur;
			cur = next;
		}
		return path;
	};
	const nodePairs = new Set();
	for (const n of pixels) {
		if (!isNode[n]) continue;
		for (const o of offs) {
			const m = n + o;
			if (!skel[m]) continue;
			if (isNode[m]) {
				const key = n < m ? `${n}:${m}` : `${m}:${n}`;
				if (nodePairs.has(key)) continue;
				nodePairs.add(key);
				lines.push([n, m]);
				continue;
			}
			if (visited[m]) continue;
			lines.push(walk(n, m));
		}
	}
	// Pure loops (every pixel degree 2) have no node to start from.
	for (const p of pixels) {
		if (visited[p] || isNode[p]) continue;
		isNode[p] = 1;
		for (const o of offs) {
			const m = p + o;
			if (skel[m] && !visited[m] && !isNode[m]) {
				lines.push(walk(p, m));
				break;
			}
		}
	}
	return lines.map((path) => path.map((i) => [i % width, Math.floor(i / width)]));
}

/** Ramer-Douglas-Peucker simplification of a polyline. */
export function simplify(points, eps) {
	if (points.length < 3) return points.slice();
	const keep = new Uint8Array(points.length);
	keep[0] = keep[points.length - 1] = 1;
	const stack = [[0, points.length - 1]];
	while (stack.length) {
		const [a, b] = stack.pop();
		const [ax, ay] = points[a];
		const [bx, by] = points[b];
		const dx = bx - ax;
		const dy = by - ay;
		const len = Math.hypot(dx, dy) || 1;
		let worst = -1;
		let idx = -1;
		for (let i = a + 1; i < b; i++) {
			const [px, py] = points[i];
			const d = Math.abs(dy * (px - ax) - dx * (py - ay)) / len;
			if (d > worst) {
				worst = d;
				idx = i;
			}
		}
		if (worst > eps) {
			keep[idx] = 1;
			stack.push([a, idx], [idx, b]);
		}
	}
	return points.filter((_, i) => keep[i]);
}

/**
 * RDP for a closed ring (no repeated end point). Plain RDP measures every point
 * against the zero-length chord from the start back to itself and collapses
 * the ring, so split it at the point farthest from the start and simplify the
 * two halves as open polylines.
 */
export function simplifyClosed(ring, eps) {
	if (ring.length < 4) return ring.slice();
	const [sx, sy] = ring[0];
	let far = 0;
	let farD = -1;
	for (let i = 1; i < ring.length; i++) {
		const d = Math.hypot(ring[i][0] - sx, ring[i][1] - sy);
		if (d > farD) {
			farD = d;
			far = i;
		}
	}
	const a = simplify(ring.slice(0, far + 1), eps);
	const b = simplify([...ring.slice(far), ring[0]], eps);
	const out = [...a, ...b.slice(1, -1)];
	// The split points are arbitrary; drop them when they sit on a straight run.
	return out.filter((p, i) => {
		const prev = out[(i - 1 + out.length) % out.length];
		const next = out[(i + 1) % out.length];
		const dx = next[0] - prev[0];
		const dy = next[1] - prev[1];
		const len = Math.hypot(dx, dy) || 1;
		return Math.abs(dy * (p[0] - prev[0]) - dx * (p[1] - prev[1])) / len > eps;
	});
}

// ── geometry helpers ─────────────────────────────────────────────────────────

export const wallLength = (w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
const angleOf = (w) => {
	let a = Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
	if (a < 0) a += Math.PI;
	if (a >= Math.PI) a -= Math.PI;
	return a;
};
const angleDiff = (a, b) => {
	const d = Math.abs(a - b) % Math.PI;
	return Math.min(d, Math.PI - d);
};

/** Distance from point to segment, plus the clamped projection parameter. */
export function pointToSegment(px, py, x1, y1, x2, y2) {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const l2 = dx * dx + dy * dy;
	let u = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
	u = Math.max(0, Math.min(1, u));
	const qx = x1 + u * dx;
	const qy = y1 + u * dy;
	return { d: Math.hypot(px - qx, py - qy), u, x: qx, y: qy };
}

/** Intersection of two infinite lines, or null when parallel. */
function lineIntersect(a, b) {
	const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1;
	const d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
	const den = d1x * d2y - d1y * d2x;
	if (Math.abs(den) < 1e-9) return null;
	const s = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / den;
	const r = ((b.x1 - a.x1) * d1y - (b.y1 - a.y1) * d1x) / den;
	return { x: a.x1 + s * d1x, y: a.y1 + s * d1y, s, r };
}

/** Snap walls within `tol` of horizontal/vertical onto the exact axis. */
export function snapAxes(walls, tol = 4 * DEG) {
	for (const w of walls) {
		const a = angleOf(w);
		if (a < tol || Math.PI - a < tol) {
			const y = (w.y1 + w.y2) / 2;
			w.y1 = w.y2 = y;
		} else if (Math.abs(a - Math.PI / 2) < tol) {
			const x = (w.x1 + w.x2) / 2;
			w.x1 = w.x2 = x;
		}
	}
	return walls;
}


/**
 * Group walls by direction, then by offset from the origin along the group's
 * normal: walls in one group lie on (nearly) the same infinite line. Returns
 * groups of { w, off, s1, s2 } in the group's own frame { ux, uy, nx, ny }.
 */
function lineGroups(walls, angleTol) {
	const items = walls.map((w) => {
		let a = angleOf(w);
		if (a > Math.PI - angleTol) a -= Math.PI;
		return { w, a, len: wallLength(w) };
	});
	items.sort((p, q) => p.a - q.a);
	const byAngle = [];
	for (const it of items) {
		const g = byAngle[byAngle.length - 1];
		if (g && it.a - g[g.length - 1].a <= angleTol) g.push(it);
		else byAngle.push([it]);
	}
	return byAngle.map((g) => {
		const total = g.reduce((s, it) => s + it.len, 0) || 1;
		const a = g.reduce((s, it) => s + it.a * it.len, 0) / total;
		const ux = Math.cos(a), uy = Math.sin(a);
		const nx = -uy, ny = ux;
		const rows = g.map(({ w }) => {
			const p1 = w.x1 * ux + w.y1 * uy;
			const p2 = w.x2 * ux + w.y2 * uy;
			return { w, off: ((w.x1 + w.x2) / 2) * nx + ((w.y1 + w.y2) / 2) * ny, s1: Math.min(p1, p2), s2: Math.max(p1, p2) };
		});
		rows.sort((p, q) => p.off - q.off);
		return { ux, uy, nx, ny, rows };
	});
}

const fromFrame = (f, off, s1, s2, t, id) => ({
	id,
	x1: f.nx * off + f.ux * s1,
	y1: f.ny * off + f.uy * s1,
	x2: f.nx * off + f.ux * s2,
	y2: f.ny * off + f.uy * s2,
	t,
});

/**
 * Merge walls that are the same wall: parallel, on (nearly) the same line, and
 * overlapping or separated by at most `gap`. Sort-and-sweep, O(n log n).
 */
export function mergeCollinear(walls, { gap, angleTol = 3 * DEG } = {}) {
	let list = walls;
	for (let pass = 0; pass < 4; pass++) {
		const out = [];
		for (const f of lineGroups(list, angleTol)) {
			// Chain rows whose offsets are within the thicker wall's half width.
			const clusters = [];
			for (const r of f.rows) {
				const c = clusters[clusters.length - 1];
				const last = c && c[c.length - 1];
				if (last && r.off - last.off <= Math.max(r.w.t, last.w.t) * 0.6 + 1.5) c.push(r);
				else clusters.push([r]);
			}
			for (const c of clusters) {
				c.sort((p, q) => p.s1 - q.s1);
				let cur = null;
				const flush = () => {
					if (cur) out.push(fromFrame(f, cur.offW / cur.len, cur.s1, cur.s2, cur.tW / cur.len, cur.id));
				};
				for (const r of c) {
					const len = Math.max(r.s2 - r.s1, 0.5);
					if (cur && r.s1 - cur.s2 <= gap) {
						cur.s2 = Math.max(cur.s2, r.s2);
						cur.offW += r.off * len;
						cur.tW += r.w.t * len;
						cur.len += len;
					} else {
						flush();
						cur = { s1: r.s1, s2: r.s2, offW: r.off * len, tW: r.w.t * len, len, id: r.w.id };
					}
				}
				flush();
			}
		}
		const changed = out.length !== list.length;
		list = out;
		if (!changed) break;
	}
	return list;
}

/**
 * Merge pairs of parallel walls up to `pairDistance` apart that run alongside
 * each other into one centred wall spanning both: a wall drawn as two thin
 * lines, the norm in hand sketches and CAD outlines.
 */
export function mergeParallelPairs(walls, { pairDistance, angleTol = 3 * DEG }) {
	const out = [];
	for (const f of lineGroups(walls, angleTol)) {
		const used = new Uint8Array(f.rows.length);
		for (let i = 0; i < f.rows.length; i++) {
			if (used[i]) continue;
			const a = f.rows[i];
			let best = -1;
			for (let j = i + 1; j < f.rows.length; j++) {
				const b = f.rows[j];
				const d = b.off - a.off;
				if (d > pairDistance) break;
				if (used[j] || d <= Math.max(a.w.t, b.w.t)) continue;
				const overlap = Math.min(a.s2, b.s2) - Math.max(a.s1, b.s1);
				if (overlap < 0.6 * Math.min(a.s2 - a.s1, b.s2 - b.s1)) continue;
				best = j;
				break;
			}
			if (best < 0) {
				out.push(a.w);
				continue;
			}
			const b = f.rows[best];
			used[i] = used[best] = 1;
			const t = b.off - a.off + (a.w.t + b.w.t) / 2;
			out.push(fromFrame(f, (a.off + b.off) / 2, Math.min(a.s1, b.s1), Math.max(a.s2, b.s2), t, a.w.id));
		}
	}
	return out;
}

// ── 6. junctions and openings ────────────────────────────────────────────────

/** Fraction of ink pixels inside an oriented band (used to tell windows from doors). */
function inkInBand(ink, width, height, x1, y1, x2, y2, halfWidth) {
	const len = Math.hypot(x2 - x1, y2 - y1);
	if (len < 1) return 0;
	const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
	const nx = -uy, ny = ux;
	let hits = 0, total = 0;
	const steps = Math.max(2, Math.round(len));
	const across = Math.max(1, Math.round(halfWidth));
	// Count, per position along the gap, whether any ink crosses the band. A
	// window is drawn as lines running the length of the gap, so nearly every
	// position has ink; a door gap is empty except where its swing arc clips it.
	for (let s = 1; s < steps; s++) {
		const px = x1 + ux * s, py = y1 + uy * s;
		let any = 0;
		for (let k = -across; k <= across; k++) {
			const x = Math.round(px + nx * k), y = Math.round(py + ny * k);
			if (x < 0 || y < 0 || x >= width || y >= height) continue;
			if (ink[y * width + x]) {
				any = 1;
				break;
			}
		}
		hits += any;
		total++;
	}
	return total ? hits / total : 0;
}

/**
 * Connect wall ends and convert gaps into openings.
 *
 * For each free end: cast a ray along the wall. A hit within `closeGap` is
 * joined (a corner or T junction drawn slightly short). A hit within the
 * door range becomes an opening: the wall is extended through it and an
 * opening recorded over the gap, classified by the ink drawn across it.
 *
 * `endInset` is how far a traced end sits short of the drawn end: a skeleton
 * stops about half a stroke width before the stroke does, so an opening
 * measured between skeleton ends would come out one wall thickness too wide.
 */
/**
 * Walk the wall pixels from (x, y) along (dx, dy): past the junction's solid
 * run, through an empty run, until solid resumes. Returns the empty run as
 * distances { a, b, len } along the ray, or null when nothing resumes within
 * `reach` (an L corner, or the end of the building). The band is half the
 * wall thick so a crossing door leaf or a dimension tick never fills a gap.
 */
function junctionGap(solid, width, height, x, y, dx, dy, t, reach) {
	const half = Math.max(1, t / 4);
	const nx = -dy, ny = dx;
	const filled = (s) => {
		let hit = 0, n = 0;
		for (let k = -half; k <= half; k += 1) {
			const px = Math.round(x + dx * s + nx * k);
			const py = Math.round(y + dy * s + ny * k);
			if (px < 0 || py < 0 || px >= width || py >= height) continue;
			n++;
			if (solid[py * width + px]) hit++;
		}
		return n > 0 && hit * 2 >= n;
	};
	let s = 0;
	while (s < reach && filled(s)) s++;
	if (s === 0 || s >= reach) return null;
	const a = s;
	while (s < reach && !filled(s)) s++;
	if (s >= reach) return null;
	return { a, b: s, len: s - a };
}

export function resolveJunctions(walls, { closeGap, doorMin, doorMax, windowMax = doorMax, ink, solid = null, width, height, endInset = 0 }) {
	const openings = [];
	const ends = [];
	for (const w of walls) ends.push({ w, end: 1 }, { w, end: 2 });
	const endPoint = (w, end) => (end === 1 ? [w.x1, w.y1] : [w.x2, w.y2]);
	const setEnd = (w, end, x, y) => {
		if (end === 1) {
			w.x1 = x;
			w.y1 = y;
		} else {
			w.x2 = x;
			w.y2 = y;
		}
	};

	for (const { w, end } of ends) {
		const [ex, ey] = endPoint(w, end);
		const [ox, oy] = endPoint(w, end === 1 ? 2 : 1);
		const len = Math.hypot(ex - ox, ey - oy);
		if (len < 1) continue;
		const dx = (ex - ox) / len, dy = (ey - oy) / len;

		// Already touching another wall's body: snap the end onto its centre line.
		let touching = null;
		for (const o of walls) {
			if (o === w) continue;
			const hit = pointToSegment(ex, ey, o.x1, o.y1, o.x2, o.y2);
			if (hit.d <= o.t / 2 + w.t / 2 + 1.5) {
				touching = o;
				break;
			}
		}
		if (touching) {
			if (angleDiff(angleOf(w), angleOf(touching)) > 20 * DEG) {
				// A T or cross junction can hide a door on its far side: the
				// wall carries on past the crossing wall after a gap, and the
				// skeleton end sits in the junction, so no free end ever casts
				// across that gap. Read it from the solid wall pixels instead.
				if (solid) {
					const gapThrough = junctionGap(solid, width, height, ex, ey, dx, dy, w.t, touching.t + w.t + Math.max(doorMax, windowMax));
					if (gapThrough && gapThrough.len >= doorMin) {
						const gx1 = ex + dx * gapThrough.a, gy1 = ey + dy * gapThrough.a;
						const gx2 = ex + dx * gapThrough.b, gy2 = ey + dy * gapThrough.b;
						const continues = walls.some(
							(o) =>
								o !== w &&
								o !== touching &&
								angleDiff(angleOf(w), angleOf(o)) < 3 * DEG &&
								pointToSegment(gx2 + dx * w.t, gy2 + dy * w.t, o.x1, o.y1, o.x2, o.y2).d <= Math.max(w.t, o.t) * 0.6 + 1.5,
						);
						const isWindow = continues && inkInBand(ink, width, height, gx1, gy1, gx2, gy2, w.t * 0.4) > 0.6;
						if (continues && gapThrough.len <= (isWindow ? windowMax : doorMax))
							openings.push({ type: isWindow ? 'window' : 'door', x1: gx1, y1: gy1, x2: gx2, y2: gy2 });
					}
				}
				const ix = lineIntersect(w, touching);
				if (ix && Math.hypot(ix.x - ex, ix.y - ey) <= touching.t + w.t + 2) setEnd(w, end, ix.x, ix.y);
			}
			continue;
		}

		// Free end: ray cast.
		const ray = { x1: ex, y1: ey, x2: ex + dx, y2: ey + dy };
		let best = null;
		for (const o of walls) {
			if (o === w) continue;
			const parallel = angleDiff(angleOf(w), angleOf(o)) < 3 * DEG;
			if (parallel) {
				// Collinear continuation: the other wall's nearest end along the ray.
				for (const [px, py] of [[o.x1, o.y1], [o.x2, o.y2]]) {
					const along = (px - ex) * dx + (py - ey) * dy;
					const perp = Math.abs((px - ex) * -dy + (py - ey) * dx);
					if (along <= 0 || perp > Math.max(w.t, o.t) * 0.6 + 1.5) continue;
					if (!best || along < best.dist) best = { dist: along, stop: along - endInset, x: px, y: py, wall: o, collinear: true };
				}
				continue;
			}
			const ix = lineIntersect(ray, o);
			if (!ix || ix.s <= 0 || ix.r < -0.02 || ix.r > 1.02) continue;
			const sin = Math.sin(angleDiff(angleOf(w), angleOf(o))) || 1;
			if (!best || ix.s < best.dist) best = { dist: ix.s, stop: ix.s - o.t / 2 / sin, x: ix.x, y: ix.y, wall: o, collinear: false };
		}
		if (!best) continue;
		const gap = best.stop - endInset;
		if (gap <= closeGap) {
			setEnd(w, end, best.x, best.y);
			continue;
		}
		if (gap < doorMin || gap > Math.max(doorMax, windowMax)) continue;
		const gx1 = ex + dx * endInset, gy1 = ey + dy * endInset;
		const gx2 = ex + dx * best.stop, gy2 = ey + dy * best.stop;
		// Glazing lines across the gap make it a window, and windows run wider
		// than doors; an empty gap is a door only within door widths.
		const isWindow = inkInBand(ink, width, height, gx1, gy1, gx2, gy2, w.t * 0.4) > 0.6;
		if (isWindow ? gap > windowMax : gap > doorMax) continue;
		openings.push({ type: isWindow ? 'window' : 'door', x1: gx1, y1: gy1, x2: gx2, y2: gy2 });
		setEnd(w, end, best.x, best.y);
	}
	return { walls, openings };
}

/** Drop openings that duplicate another (both ends of a gap cast a ray across it). */
export function dedupeOpenings(openings, tol) {
	const out = [];
	for (const o of openings) {
		const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2;
		const dup = out.find((p) => Math.hypot((p.x1 + p.x2) / 2 - mx, (p.y1 + p.y2) / 2 - my) < tol);
		if (!dup) out.push(o);
	}
	return out;
}

// ── 7. rooms ─────────────────────────────────────────────────────────────────

function fillOrientedRect(grid, gw, gh, cell, x1, y1, x2, y2, halfWidth) {
	const len = Math.hypot(x2 - x1, y2 - y1);
	const ux = len ? (x2 - x1) / len : 1, uy = len ? (y2 - y1) / len : 0;
	const nx = -uy, ny = ux;
	const pad = halfWidth;
	const corners = [
		[x1 - ux * pad + nx * halfWidth, y1 - uy * pad + ny * halfWidth],
		[x2 + ux * pad + nx * halfWidth, y2 + uy * pad + ny * halfWidth],
		[x2 + ux * pad - nx * halfWidth, y2 + uy * pad - ny * halfWidth],
		[x1 - ux * pad - nx * halfWidth, y1 - uy * pad - ny * halfWidth],
	];
	const minX = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0])) / cell));
	const maxX = Math.min(gw - 1, Math.ceil(Math.max(...corners.map((c) => c[0])) / cell));
	const minY = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1])) / cell));
	const maxY = Math.min(gh - 1, Math.ceil(Math.max(...corners.map((c) => c[1])) / cell));
	const halfL = len / 2 + pad;
	const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
	// Half a cell of slack so thin diagonal walls still rasterize watertight.
	const slack = cell * 0.75;
	for (let gy = minY; gy <= maxY; gy++) {
		for (let gx = minX; gx <= maxX; gx++) {
			const px = (gx + 0.5) * cell - cx, py = (gy + 0.5) * cell - cy;
			if (Math.abs(px * ux + py * uy) <= halfL + slack && Math.abs(px * nx + py * ny) <= halfWidth + slack) grid[gy * gw + gx] = 1;
		}
	}
}

/** Trace the outer boundary of one labelled region of grid cells into a polygon. */
function traceRegion(labels, gw, gh, id) {
	// Directed boundary edges with the region on the left, keyed by start corner.
	const edges = new Map();
	const add = (ax, ay, bx, by) => {
		const k = ay * (gw + 1) + ax;
		const list = edges.get(k);
		const e = { ax, ay, bx, by, used: false };
		if (list) list.push(e);
		else edges.set(k, [e]);
	};
	const at = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? -1 : labels[y * gw + x]);
	for (let y = 0; y < gh; y++) {
		for (let x = 0; x < gw; x++) {
			if (labels[y * gw + x] !== id) continue;
			if (at(x, y - 1) !== id) add(x + 1, y, x, y);
			if (at(x - 1, y) !== id) add(x, y, x, y + 1);
			if (at(x, y + 1) !== id) add(x, y + 1, x + 1, y + 1);
			if (at(x + 1, y) !== id) add(x + 1, y + 1, x + 1, y);
		}
	}
	let best = [];
	for (const list of edges.values()) {
		for (const start of list) {
			if (start.used) continue;
			const loop = [];
			let e = start;
			while (e && !e.used) {
				e.used = true;
				loop.push([e.ax, e.ay]);
				const next = edges.get(e.by * (gw + 1) + e.bx);
				e = next ? next.find((n) => !n.used) : null;
			}
			if (loop.length > best.length) best = loop;
		}
	}
	return best;
}

export function polygonArea(poly) {
	let a = 0;
	for (let i = 0; i < poly.length; i++) {
		const [x1, y1] = poly[i];
		const [x2, y2] = poly[(i + 1) % poly.length];
		a += x1 * y2 - x2 * y1;
	}
	return Math.abs(a) / 2;
}

export function polygonCentroid(poly) {
	let cx = 0, cy = 0, a = 0;
	for (let i = 0; i < poly.length; i++) {
		const [x1, y1] = poly[i];
		const [x2, y2] = poly[(i + 1) % poly.length];
		const f = x1 * y2 - x2 * y1;
		cx += (x1 + x2) * f;
		cy += (y1 + y2) * f;
		a += f;
	}
	if (Math.abs(a) < 1e-9) {
		const n = poly.length || 1;
		return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
	}
	return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPolygon(x, y, poly) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i];
		const [xj, yj] = poly[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/**
 * Snap near-horizontal and near-vertical edges of a traced outline onto the
 * exact axis (the grid trace leaves one-cell steps where a wall's end pad
 * meets its neighbour), then drop vertices left on a straight run.
 */
export function squarePolygon(poly, tol = 6 * DEG) {
	const out = poly.map((p) => [p[0], p[1]]);
	const n = out.length;
	for (let i = 0; i < n; i++) {
		const a = out[i];
		const b = out[(i + 1) % n];
		const dx = Math.abs(b[0] - a[0]);
		const dy = Math.abs(b[1] - a[1]);
		if (dy <= Math.tan(tol) * dx) a[1] = b[1] = (a[1] + b[1]) / 2;
		else if (dx <= Math.tan(tol) * dy) a[0] = b[0] = (a[0] + b[0]) / 2;
	}
	return out.filter((p, i) => {
		const prev = out[(i - 1 + n) % n];
		const next = out[(i + 1) % n];
		const cross = (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]);
		return Math.abs(cross) > 1e-9 && !(p[0] === prev[0] && p[1] === prev[1]);
	});
}

/** A point guaranteed inside the polygon (centroid, or the best interior grid cell). */
function interiorPoint(poly, labels, gw, id, cell) {
	const [cx, cy] = polygonCentroid(poly);
	const gx = Math.floor(cx / cell), gy = Math.floor(cy / cell);
	if (labels[gy * gw + gx] === id) return [cx, cy];
	let best = null;
	for (let i = 0; i < labels.length; i++) {
		if (labels[i] !== id) continue;
		const x = (i % gw + 0.5) * cell, y = (Math.floor(i / gw) + 0.5) * cell;
		const d = Math.hypot(x - cx, y - cy);
		if (!best || d < best.d) best = { x, y, d };
	}
	return best ? [best.x, best.y] : [cx, cy];
}

/**
 * Rooms: rasterize walls and openings (doors close a room just like a wall),
 * flood the outside from the border, and trace every enclosed region that is
 * big enough to be a room.
 */
export function detectRooms(walls, openings, width, height, { cell, minArea, defaultThickness }) {
	// A margin wider than the thickest wall plus its end pad and slack, so a
	// wall drawn along the image edge can never seal off part of the outside.
	let maxT = Math.max(cell, defaultThickness || 0);
	for (const w of walls) maxT = Math.max(maxT, w.t || 0);
	const margin = Math.ceil(maxT / cell) + 2;
	const gw = Math.ceil(width / cell) + 2 * margin;
	const gh = Math.ceil(height / cell) + 2 * margin;
	const grid = new Uint8Array(gw * gh);
	const off = margin * cell;
	for (const w of walls) fillOrientedRect(grid, gw, gh, cell, w.x1 + off, w.y1 + off, w.x2 + off, w.y2 + off, Math.max(w.t, cell) / 2);
	for (const o of openings) {
		const host = defaultThickness || cell;
		fillOrientedRect(grid, gw, gh, cell, o.x1 + off, o.y1 + off, o.x2 + off, o.y2 + off, Math.max(host, cell) / 2);
	}
	const labels = new Int32Array(gw * gh).fill(0);
	for (let i = 0; i < grid.length; i++) if (grid[i]) labels[i] = -2;
	const queue = new Int32Array(gw * gh);
	const flood = (seed, id) => {
		let head = 0, tail = 0;
		queue[tail++] = seed;
		labels[seed] = id;
		let count = 0;
		while (head < tail) {
			const i = queue[head++];
			count++;
			const x = i % gw, y = (i - x) / gw;
			if (x > 0 && labels[i - 1] === 0) { labels[i - 1] = id; queue[tail++] = i - 1; }
			if (x < gw - 1 && labels[i + 1] === 0) { labels[i + 1] = id; queue[tail++] = i + 1; }
			if (y > 0 && labels[i - gw] === 0) { labels[i - gw] = id; queue[tail++] = i - gw; }
			if (y < gh - 1 && labels[i + gw] === 0) { labels[i + gw] = id; queue[tail++] = i + gw; }
		}
		return count;
	};
	flood(0, -1);
	const rooms = [];
	let next = 1;
	for (let i = 0; i < labels.length; i++) {
		if (labels[i] !== 0) continue;
		const id = next++;
		const cells = flood(i, id);
		if (cells * cell * cell < minArea) continue;
		const loop = traceRegion(labels, gw, gh, id);
		if (loop.length < 4) continue;
		const poly = squarePolygon(simplifyClosed(loop, 1.5)).map(([x, y]) => [x * cell - off, y * cell - off]);
		if (poly.length < 3) continue;
		// A region much smaller than its own outline is a ring around other
		// regions (the margin inside a drawing frame), not a room.
		const area = polygonArea(poly);
		if (cells * cell * cell < area * 0.6) continue;
		const [cx, cy] = interiorPoint(poly.map(([x, y]) => [x + off, y + off]), labels, gw, id, cell);
		rooms.push({ id: `r${rooms.length + 1}`, polygon: poly, area, cx: cx - off, cy: cy - off });
	}
	return rooms;
}

// ── scale ────────────────────────────────────────────────────────────────────

/** Typical clear width of an interior door, metres. */
export const DOOR_WIDTH_M = 0.85;
/** Typical wall thickness across interior and exterior walls, metres. */
export const WALL_THICKNESS_M = 0.2;

/**
 * Pixels per metre from the drawing itself: median door width when there are
 * at least two doors, else the dominant wall thickness. Returns the source so
 * the UI can say how the scale was found and invite a calibration.
 */
export function estimateScale({ openings, wallT, mode }) {
	const doors = openings.filter((o) => o.type === 'door').map((o) => Math.hypot(o.x2 - o.x1, o.y2 - o.y1)).sort((a, b) => a - b);
	if (doors.length >= 2) return { pxPerM: doors[Math.floor(doors.length / 2)] / DOOR_WIDTH_M, source: 'doors' };
	if (mode === 'thick' && wallT > 0) return { pxPerM: wallT / WALL_THICKNESS_M, source: 'walls' };
	return null;
}

// ── orchestration ────────────────────────────────────────────────────────────

let idSeq = 0;
const nextId = (prefix) => `${prefix}${(++idSeq).toString(36)}`;

/**
 * Full pass: RGBA pixels -> plan geometry.
 * @returns {{ width, height, mode: 'thick'|'line', wallT: number, walls: Wall[], openings: Opening[], rooms: Room[], scale: {pxPerM:number, source:string}|null }}
 */
export function vectorizePlan(rgba, width, height) {
	const gray = toGray(rgba, width, height);
	const ink = inkMask(gray);
	const thick = strokeThickness(ink, width, height);
	const est = estimateWallThickness(thick, ink);
	const dim = Math.max(width, height);
	const mode = est.t >= 4 && est.share >= 0.12 ? 'thick' : 'line';

	let wallMask;
	let T;
	if (mode === 'thick') {
		T = est.t;
		const min = Math.max(3, Math.round(T * 0.55));
		wallMask = new Uint8Array(ink.length);
		for (let i = 0; i < ink.length; i++) wallMask[i] = ink[i] && thick[i] >= min ? 1 : 0;
		const r = Math.max(1, Math.floor(T * 0.25));
		wallMask = dilate(erode(wallMask, width, height, r), width, height, r);
	} else {
		// Sketch: every stroke is a candidate; length filters drop the lettering.
		T = Math.max(2, est.t || 2);
		wallMask = dilate(ink, width, height, 1);
	}

	const skel = skeletonize(wallMask, width, height);
	const polylines = traceSkeleton(skel, width);
	const eps = Math.max(1.5, T * 0.4);
	const minLen = mode === 'thick' ? Math.max(T * 1.5, 6) : dim * 0.035;
	let walls = [];
	for (const line of polylines) {
		const pts = simplify(line, eps);
		for (let k = 0; k < pts.length - 1; k++) {
			const [x1, y1] = pts[k];
			const [x2, y2] = pts[k + 1];
			walls.push({ id: '', x1, y1, x2, y2, t: T });
		}
	}

	// Measure each segment's own thickness from the stroke map (min run, corrected for angle).
	// Fragments shorter than a wall is thick sit inside a junction, where the
	// stroke map reads along the wall run (tens of px), so they keep T; and no
	// wall is taken as thicker than 3T, which is what keeps one bad sample from
	// widening mergeCollinear's offset tolerance across neighbouring walls.
	for (const w of walls) {
		const samples = [];
		const len = wallLength(w);
		if (len < T) {
			w.t = T;
			continue;
		}
		const steps = Math.max(1, Math.floor(len / 2));
		const a = angleOf(w);
		const corr = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
		for (let s = 0; s <= steps; s++) {
			const x = Math.round(w.x1 + ((w.x2 - w.x1) * s) / steps);
			const y = Math.round(w.y1 + ((w.y2 - w.y1) * s) / steps);
			const v = thick[y * width + x];
			if (v) samples.push(v * corr);
		}
		samples.sort((p, q) => p - q);
		if (samples.length) w.t = mode === 'thick' ? Math.min(T * 3, Math.max(3, samples[Math.floor(samples.length / 2)])) : T;
	}

	snapAxes(walls);
	walls = mergeCollinear(walls, { gap: Math.max(2, T * 0.8) });
	walls = walls.filter((w) => wallLength(w) >= minLen);
	if (mode === 'line') {
		walls = mergeParallelPairs(walls, { pairDistance: dim * 0.018 });
		walls = mergeCollinear(walls, { gap: dim * 0.01 });
		snapAxes(walls);
	}

	const doorMin = mode === 'thick' ? T * 2 : dim * 0.02;
	const doorMax = mode === 'thick' ? T * 10 : dim * 0.12;
	const resolved = resolveJunctions(walls, {
		closeGap: mode === 'thick' ? T * 1.2 : dim * 0.012,
		doorMin,
		doorMax,
		windowMax: mode === 'thick' ? T * 30 : dim * 0.3,
		ink,
		// Thick drawings only: in a line drawing the centreline of a merged
		// pair runs between its two strokes, so every point would read as a gap.
		solid: mode === 'thick' ? wallMask : null,
		width,
		height,
		endInset: mode === 'thick' ? T / 2 : 1,
	});
	walls = snapAxes(mergeCollinear(resolved.walls, { gap: Math.max(2, T * 0.8) }));
	walls.forEach((w) => (w.id = nextId('w')));
	const openings = dedupeOpenings(resolved.openings, T * 1.5).map((o) => ({ id: nextId('o'), ...o }));

	const scale = estimateScale({ openings, wallT: T, mode });
	const cell = Math.max(1, Math.round(T / 3));
	const minArea = scale ? scale.pxPerM * scale.pxPerM * 0.8 : Math.pow(dim * 0.03, 2);
	const rooms = detectRooms(walls, openings, width, height, { cell, minArea, defaultThickness: T });

	return { width, height, mode, wallT: T, walls, openings, rooms, scale };
}
