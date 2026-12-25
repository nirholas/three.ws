/**
 * Find the camera a photo was taken from, given the shape built from it.
 *
 * Pure math (no DOM, no three.js), shared by the server save step and the
 * on-device page. The photo arrives as a subject mask plus its luminance; the
 * mesh as flat position/index arrays in glTF space (+Y up, +Z toward a viewer
 * standing in front).
 *
 * The search renders surface samples as points, which is thousands of times
 * cheaper than rasterising triangles, and scores each candidate camera on two
 * things: how well the outlines overlap (IoU), and whether creases and depth
 * steps on the shape land where the photo has edges. The outline alone cannot
 * tell the front of a box from its back; the interior edges can.
 */

const DEG = Math.PI / 180;

/** Small deterministic generator, so one mesh always gives one answer. */
function lcg(seed) {
	let s = seed >>> 0;
	return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Bounding-sphere style frame: centre of the box and half of its diagonal. */
export function meshFrame(positions) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i += 3) {
		for (let k = 0; k < 3; k++) {
			const v = positions[i + k];
			if (v < lo[k]) lo[k] = v;
			if (v > hi[k]) hi[k] = v;
		}
	}
	const center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
	const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1;
	return { center, radius };
}

/** Area-weighted surface samples in the unit frame: positions and face normals. */
export function sampleSurface(positions, indices, count, frame = meshFrame(positions)) {
	const tris = indices.length / 3;
	const cdf = new Float64Array(tris);
	const { center, radius } = frame;
	let total = 0;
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
		const nx = uy * vz - uz * vy;
		const ny = uz * vx - ux * vz;
		const nz = ux * vy - uy * vx;
		total += Math.sqrt(nx * nx + ny * ny + nz * nz);
		cdf[t] = total;
	}
	const points = new Float32Array(count * 3);
	const normals = new Float32Array(count * 3);
	const rand = lcg(7);
	let t = 0;
	for (let i = 0; i < count; i++) {
		// Stratified along the area sum, so the walk over triangles is linear.
		const target = ((i + rand()) / count) * total;
		while (t < tris - 1 && cdf[t] < target) t++;
		let r1 = rand();
		let r2 = rand();
		if (r1 + r2 > 1) {
			r1 = 1 - r1;
			r2 = 1 - r2;
		}
		const a = indices[t * 3] * 3;
		const b = indices[t * 3 + 1] * 3;
		const c = indices[t * 3 + 2] * 3;
		const u = [0, 0, 0];
		const v = [0, 0, 0];
		for (let k = 0; k < 3; k++) {
			u[k] = positions[b + k] - positions[a + k];
			v[k] = positions[c + k] - positions[a + k];
			points[i * 3 + k] = (positions[a + k] + r1 * u[k] + r2 * v[k] - center[k]) / radius;
		}
		const nx = u[1] * v[2] - u[2] * v[1];
		const ny = u[2] * v[0] - u[0] * v[2];
		const nz = u[0] * v[1] - u[1] * v[0];
		const l = Math.hypot(nx, ny, nz) || 1;
		normals[i * 3] = nx / l;
		normals[i * 3 + 1] = ny / l;
		normals[i * 3 + 2] = nz / l;
	}
	return { points, normals, count };
}

/**
 * View rotation for a camera at `yaw` (turning around +Y, 0 = in front) and
 * `pitch` (positive = looking down), with `roll` around the view axis. Rows are
 * screen right, screen up and toward the camera.
 */
export function viewMatrix({ yaw = 0, pitch = 0, roll = 0 }) {
	const cy = Math.cos(yaw * DEG);
	const sy = Math.sin(yaw * DEG);
	const cp = Math.cos(pitch * DEG);
	const sp = Math.sin(pitch * DEG);
	const right = [cy, 0, -sy];
	const up = [-sy * sp, cp, -cy * sp];
	const back = [sy * cp, sp, cy * cp];
	if (!roll) return [...right, ...up, ...back];
	const cr = Math.cos(roll * DEG);
	const sr = Math.sin(roll * DEG);
	return [
		...right.map((v, i) => cr * v + sr * up[i]),
		...up.map((v, i) => -sr * right[i] + cr * v),
		...back,
	];
}

/** Camera distance in frame radii for a perspective strength (0 = orthographic). */
export const cameraDistance = (persp) => (persp > 0 ? 1 / persp : Infinity);

/** The photo resampled to a square search grid around its subject. */
export function photoGrid({ mask, gray, width, height }, size) {
	let x0 = width;
	let y0 = height;
	let x1 = -1;
	let y1 = -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (mask[y * width + x] < 128) continue;
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
		}
	}
	if (x1 < 0) return null;
	const bw = x1 - x0 + 1;
	const bh = y1 - y0 + 1;
	const side = Math.max(bw, bh) / 0.84;
	const ox = x0 + bw / 2 - side / 2;
	const oy = y0 + bh / 2 - side / 2;
	const on = new Uint8Array(size * size);
	const lum = new Float32Array(size * size);
	const step = side / size;
	const taps = Math.max(1, Math.min(6, Math.round(step)));
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			let m = 0;
			let g = 0;
			for (let j = 0; j < taps; j++) {
				for (let i = 0; i < taps; i++) {
					const px = Math.floor(ox + (x + (i + 0.5) / taps) * step);
					const py = Math.floor(oy + (y + (j + 0.5) / taps) * step);
					if (px < 0 || py < 0 || px >= width || py >= height) continue;
					const k = py * width + px;
					if (mask[k] < 128) continue;
					m++;
					g += gray[k];
				}
			}
			const at = y * size + x;
			on[at] = m * 2 >= taps * taps ? 1 : 0;
			lum[at] = m ? g / m / 255 : 0;
		}
	}
	return { size, on, lum, ox, oy, side, box: { x: x0, y: y0, w: bw, h: bh } };
}

/** Edge strength inside a mask: gradient magnitude, soft-clipped, lightly blurred. */
function edgeField(values, channels, on, size) {
	const out = new Float32Array(size * size);
	for (let y = 1; y < size - 1; y++) {
		for (let x = 1; x < size - 1; x++) {
			const i = y * size + x;
			if (!on[i] || !on[i - 1] || !on[i + 1] || !on[i - size] || !on[i + size]) continue;
			let g = 0;
			for (let c = 0; c < channels; c++) {
				const dx = values[(i + 1) * channels + c] - values[(i - 1) * channels + c];
				const dy = values[(i + size) * channels + c] - values[(i - size) * channels + c];
				g += dx * dx + dy * dy;
			}
			out[i] = Math.sqrt(g);
		}
	}
	return blur3(blur3(out, size), size);
}

function blur3(src, size) {
	const out = new Float32Array(src.length);
	for (let y = 1; y < size - 1; y++) {
		for (let x = 1; x < size - 1; x++) {
			const i = y * size + x;
			out[i] =
				(4 * src[i] +
					2 * (src[i - 1] + src[i + 1] + src[i - size] + src[i + size]) +
					src[i - size - 1] + src[i - size + 1] + src[i + size - 1] + src[i + size + 1]) / 16;
		}
	}
	return out;
}

function correlation(a, b, on) {
	let n = 0;
	let sa = 0;
	let sb = 0;
	for (let i = 0; i < on.length; i++) {
		if (!on[i]) continue;
		n++;
		sa += a[i];
		sb += b[i];
	}
	if (n < 16) return 0;
	sa /= n;
	sb /= n;
	let ab = 0;
	let aa = 0;
	let bb = 0;
	for (let i = 0; i < on.length; i++) {
		if (!on[i]) continue;
		const x = a[i] - sa;
		const y = b[i] - sb;
		ab += x * y;
		aa += x * x;
		bb += y * y;
	}
	return aa > 1e-9 && bb > 1e-9 ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * Score one camera. The subject's box fixes scale and position, so a candidate
 * is only a direction and a perspective strength; `dx`, `dy` and `zoom` are the
 * small corrections the refinement adds.
 */
export function scorePose(samples, grid, pose, scratch, withEdges = false) {
	const { size } = grid;
	const { points, normals, count } = samples;
	const m = viewMatrix(pose);
	const dist = cameraDistance(pose.persp || 0);
	const { px, py, pz, depth, normal, on } = scratch;
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (let i = 0; i < count; i++) {
		const x = points[i * 3];
		const y = points[i * 3 + 1];
		const z = points[i * 3 + 2];
		const vz = m[6] * x + m[7] * y + m[8] * z;
		const s = dist === Infinity ? 1 : dist / (dist - vz);
		const vx = (m[0] * x + m[1] * y + m[2] * z) * s;
		const vy = -(m[3] * x + m[4] * y + m[5] * z) * s;
		px[i] = vx;
		py[i] = vy;
		pz[i] = vz;
		if (vx < x0) x0 = vx;
		if (vx > x1) x1 = vx;
		if (vy < y0) y0 = vy;
		if (vy > y1) y1 = vy;
	}
	// Match the longer photo edge and the shorter one evenly, in log space, so a
	// wrong aspect ratio costs overlap instead of being hidden by one-axis fitting.
	const gw = (grid.box.w / grid.side) * size;
	const gh = (grid.box.h / grid.side) * size;
	const w = x1 - x0 || 1e-6;
	const h = y1 - y0 || 1e-6;
	const scale = Math.sqrt((gw / w) * (gh / h)) * (pose.zoom || 1);
	const cx = size / 2 - ((x0 + x1) / 2) * scale + (pose.dx || 0) * size;
	const cy = size / 2 - ((y0 + y1) / 2) * scale + (pose.dy || 0) * size;
	on.fill(0);
	depth.fill(-Infinity);
	for (let i = 0; i < count; i++) {
		const gx = Math.floor(px[i] * scale + cx);
		const gy = Math.floor(py[i] * scale + cy);
		if (gx < 0 || gy < 0 || gx >= size || gy >= size) continue;
		const k = gy * size + gx;
		on[k] = 1;
		if (pz[i] > depth[k]) {
			depth[k] = pz[i];
			if (withEdges) {
				const nx = normals[i * 3];
				const ny = normals[i * 3 + 1];
				const nz = normals[i * 3 + 2];
				normal[k * 4] = m[0] * nx + m[1] * ny + m[2] * nz;
				normal[k * 4 + 1] = m[3] * nx + m[4] * ny + m[5] * nz;
				normal[k * 4 + 2] = m[6] * nx + m[7] * ny + m[8] * nz;
				normal[k * 4 + 3] = pz[i] * 3;
			}
		}
	}
	let inter = 0;
	let union = 0;
	for (let k = 0; k < on.length; k++) {
		const a = on[k];
		const b = grid.on[k];
		if (a & b) inter++;
		if (a | b) union++;
	}
	const iou = union ? inter / union : 0;
	let edges = 0;
	if (withEdges) {
		const both = scratch.both;
		for (let k = 0; k < on.length; k++) both[k] = on[k] & grid.on[k];
		edges = correlation(edgeField(normal, 4, both, size), grid.edges, both);
	}
	return { iou, edges, scale, cx, cy };
}

export function poseScratch(count, size) {
	return {
		px: new Float32Array(count),
		py: new Float32Array(count),
		pz: new Float32Array(count),
		depth: new Float32Array(size * size),
		normal: new Float32Array(size * size * 4),
		on: new Uint8Array(size * size),
		both: new Uint8Array(size * size),
	};
}

export function prepareGrid(photo, size) {
	const grid = photoGrid(photo, size);
	if (grid) grid.edges = edgeField(grid.lum, 1, grid.on, size);
	return grid;
}

const total = (r, w) => r.iou + w * r.edges;

/** Scores closer than this do not say which side of the shape the camera was on. */
const TIE = 0.025;

/**
 * The best candidate, except that a near tie with the view from the opposite side
 * goes to whichever of the two looks at the front. Opposite views share an outline,
 * so a book's front and back score alike, and engines usually stand the pictured
 * side toward +Z. Only that one confusion is settled this way: applied to every
 * candidate, the same preference pulls correct side views off their answer.
 */
function pickPose(ranked) {
	const [best] = ranked;
	const front = (c) => Math.cos(c.pose.yaw * DEG);
	const opposite = ranked.find(
		(c) =>
			best.score - c.score < TIE &&
			Math.cos((c.pose.yaw - best.pose.yaw) * DEG) < -0.85 &&
			front(c) > Math.max(0, front(best)),
	);
	return opposite || best;
}

/**
 * Search every direction coarsely, then polish the best few.
 *
 * @param {{positions:Float32Array, indices:Uint32Array}} mesh
 * @param {{mask:Uint8Array, gray:Uint8Array, width:number, height:number}} photo
 * @param {{edgeWeight?:number, debug?:boolean}} [opts]
 */
export function fitPose({ positions, indices }, photo, { edgeWeight = 0.35, debug = false } = {}) {
	const frame = meshFrame(positions);
	const COARSE = 48;
	const FINE = 96;
	const coarse = sampleSurface(positions, indices, 6_000, frame);
	const grid = prepareGrid(photo, COARSE);
	if (!grid) return null;
	const scratch = poseScratch(coarse.count, COARSE);
	const outlines = [];
	for (let pitch = -20; pitch <= 70; pitch += 10) {
		for (let yaw = 0; yaw < 360; yaw += 10) {
			const pose = { yaw, pitch, roll: 0, persp: 0.2 };
			outlines.push({ pose, iou: scorePose(coarse, grid, pose, scratch).iou });
		}
	}
	outlines.sort((a, b) => b.iou - a.iou);
	const cands = outlines.slice(0, 90).map(({ pose }) => {
		const r = scorePose(coarse, grid, pose, scratch, true);
		return { pose, ...r, score: total(r, edgeWeight) };
	});
	cands.sort((a, b) => b.score - a.score);
	// Keep the best of each neighbourhood, so ten near-copies of one answer do not
	// crowd out a genuinely different one.
	const seeds = [];
	for (const c of cands) {
		const far = seeds.every((s) => {
			const d = Math.abs(((c.pose.yaw - s.pose.yaw + 540) % 360) - 180);
			return d > 25 || Math.abs(c.pose.pitch - s.pose.pitch) > 25;
		});
		if (far) seeds.push(c);
		if (seeds.length >= 8) break;
	}
	const fine = sampleSurface(positions, indices, 24_000, frame);
	const fgrid = prepareGrid(photo, FINE);
	const fscratch = poseScratch(fine.count, FINE);
	const evalFine = (pose) => {
		const r = scorePose(fine, fgrid, pose, fscratch, true);
		return { pose, ...r, score: total(r, edgeWeight) };
	};
	const polished = seeds.map((s) => {
		let best = evalFine({ ...s.pose, dx: 0, dy: 0, zoom: 1 });
		const step = { yaw: 6, pitch: 6, roll: 3, persp: 0.12, dx: 0.012, dy: 0.012, zoom: 0.03 };
		for (let round = 0; round < 5; round++) {
			for (const key of Object.keys(step)) {
				for (const sign of [1, -1]) {
					const pose = { ...best.pose, [key]: best.pose[key] + sign * step[key] };
					if (key === 'persp' && (pose.persp < 0 || pose.persp > 0.5)) continue;
					const r = evalFine(pose);
					if (r.score > best.score) {
						best = r;
						break;
					}
				}
			}
			for (const key of Object.keys(step)) step[key] *= 0.62;
		}
		return best;
	});
	polished.sort((a, b) => b.score - a.score);
	const best = pickPose(polished);
	// Grid units back to photo pixels: u = vx * scale + cx.
	const k = fgrid.side / FINE;
	return {
		...best,
		frame,
		project: { scale: best.scale * k, cx: best.cx * k + fgrid.ox, cy: best.cy * k + fgrid.oy },
		...(debug ? { alternatives: polished } : {}),
	};
}
