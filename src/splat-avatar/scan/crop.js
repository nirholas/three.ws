// Crop a raw scan down to the subject: box clip, floor removal, opacity floor,
// and removal of splat clusters that are not connected to the body (furniture
// edges inside the box, floaters, the far-field shell).
//
// Works in the canonical frame from orient.js (+Y up, floor at y = 0). The
// result is a keep mask over the ORIGINAL splats, so the payload is filtered by
// index and keeps its spherical harmonics untouched (no re-encoding in a rotated
// frame); the frame transform travels separately as the avatar's splatMatrix.

/**
 * Default crop box around the subject column, in canonical units.
 * @param {{ height: number, radius: number }} frame
 */
export function defaultCropBox(frame) {
	const r = Math.max(frame.radius, frame.height * 0.35);
	return { min: [-r, 0, -r], max: [r, frame.height * 1.06, r] };
}

/**
 * @param {object} p
 * @param {Float32Array} p.positions payload-space centres (flat xyz)
 * @param {Float32Array} [p.opacities] linear opacity per splat
 * @param {number[]} p.matrix payload to canonical (column-major 4x4)
 * @param {{min:number[], max:number[]}} p.box canonical crop box
 * @param {number} p.height subject height in canonical units
 * @param {boolean} [p.removeFloor=true]
 * @param {number} [p.floorBand] height above y = 0 treated as floor (default 1.2% of height)
 * @param {number} [p.minOpacity=0.04]
 * @param {number[][]} [p.seeds] canonical points known to be on the body (landmarks)
 * @returns {{ keep: Uint8Array, kept: number, removed: { box: number, floor: number, opacity: number, detached: number }, bounds: {min:number[], max:number[]} }}
 */
export function computeKeepMask({ positions, opacities = null, matrix: m, box, height, removeFloor = true, floorBand = null, minOpacity = 0.04, seeds = null }) {
	const n = positions.length / 3;
	const keep = new Uint8Array(n);
	const canon = new Float32Array(n * 3);
	const removed = { box: 0, floor: 0, opacity: 0, detached: 0 };
	const band = floorBand ?? height * 0.012;
	for (let i = 0; i < n; i++) {
		const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
		const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
		const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
		const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
		canon[i * 3] = cx; canon[i * 3 + 1] = cy; canon[i * 3 + 2] = cz;
		if (opacities && opacities[i] < minOpacity) { removed.opacity++; continue; }
		if (cx < box.min[0] || cx > box.max[0] || cy < box.min[1] || cy > box.max[1] || cz < box.min[2] || cz > box.max[2]) { removed.box++; continue; }
		if (removeFloor && cy < band) { removed.floor++; continue; }
		keep[i] = 1;
	}

	// Connectivity on a voxel grid. Voxel edge ~1.25% of height (2 cm on a 1.7 m person):
	// fine enough that a chair 5 cm away stays separate, coarse enough that sparse
	// hair and fingers stay attached.
	const voxel = height / 80;
	const gx = Math.max(1, Math.ceil((box.max[0] - box.min[0]) / voxel));
	const gy = Math.max(1, Math.ceil((box.max[1] - box.min[1]) / voxel));
	const gz = Math.max(1, Math.ceil((box.max[2] - box.min[2]) / voxel));
	const cellOf = (cx, cy, cz) => {
		const ix = Math.min(gx - 1, Math.max(0, Math.floor((cx - box.min[0]) / voxel)));
		const iy = Math.min(gy - 1, Math.max(0, Math.floor((cy - box.min[1]) / voxel)));
		const iz = Math.min(gz - 1, Math.max(0, Math.floor((cz - box.min[2]) / voxel)));
		return (iy * gz + iz) * gx + ix;
	};
	const occupancy = new Uint16Array(gx * gy * gz);
	const cellIndex = new Int32Array(n).fill(-1);
	for (let i = 0; i < n; i++) {
		if (!keep[i]) continue;
		const c = cellOf(canon[i * 3], canon[i * 3 + 1], canon[i * 3 + 2]);
		cellIndex[i] = c;
		// Only reasonably opaque splats make a cell solid, so translucent haze cannot bridge gaps.
		if (!opacities || opacities[i] >= 0.15) occupancy[c] = Math.min(65535, occupancy[c] + 1);
	}
	const label = new Int32Array(gx * gy * gz).fill(-1);
	const sizes = [];
	const stack = new Int32Array(gx * gy * gz);
	for (let start = 0; start < occupancy.length; start++) {
		if (!occupancy[start] || label[start] >= 0) continue;
		const id = sizes.length;
		let size = 0, top = 0;
		stack[top++] = start;
		label[start] = id;
		while (top) {
			const c = stack[--top];
			size += occupancy[c];
			const ix = c % gx, iz = Math.floor(c / gx) % gz, iy = Math.floor(c / (gx * gz));
			for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
				const x = ix + dx, y = iy + dy, z = iz + dz;
				if (x < 0 || y < 0 || z < 0 || x >= gx || y >= gy || z >= gz) continue;
				const nc = (y * gz + z) * gx + x;
				if (occupancy[nc] && label[nc] < 0) { label[nc] = id; stack[top++] = nc; }
			}
		}
		sizes.push(size);
	}
	const body = new Set();
	if (seeds?.length) {
		for (const s of seeds) {
			// A landmark sits inside the body; look in a small neighbourhood for its component.
			const c0 = cellOf(s[0], s[1], s[2]);
			const ix = c0 % gx, iz = Math.floor(c0 / gx) % gz, iy = Math.floor(c0 / (gx * gz));
			let bestId = -1, bestSize = 0;
			for (let dy = -3; dy <= 3; dy++) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
				const x = ix + dx, y = iy + dy, z = iz + dz;
				if (x < 0 || y < 0 || z < 0 || x >= gx || y >= gy || z >= gz) continue;
				const id = label[(y * gz + z) * gx + x];
				if (id >= 0 && sizes[id] > bestSize) { bestId = id; bestSize = sizes[id]; }
			}
			if (bestId >= 0) body.add(bestId);
		}
	}
	if (!body.size && sizes.length) {
		let best = 0;
		for (let k = 1; k < sizes.length; k++) if (sizes[k] > sizes[best]) best = k;
		body.add(best);
	}
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	let kept = 0;
	for (let i = 0; i < n; i++) {
		if (!keep[i]) continue;
		const c = cellIndex[i];
		// Translucent splats in cells with no solid neighbour inherit nothing: drop them.
		const id = label[c];
		if (id < 0 || !body.has(id)) { keep[i] = 0; removed.detached++; continue; }
		kept++;
		for (let a = 0; a < 3; a++) {
			const v = canon[i * 3 + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
	}
	return { keep, kept, removed, bounds: { min, max } };
}

/** Canonical centres of the kept splats (for proxy fitting and binding). */
export function keptCanonicalCenters(positions, keep, m) {
	let kept = 0;
	for (let i = 0; i < keep.length; i++) kept += keep[i];
	const out = new Float32Array(kept * 3);
	let k = 0;
	for (let i = 0; i < keep.length; i++) {
		if (!keep[i]) continue;
		const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
		out[k++] = m[0] * x + m[4] * y + m[8] * z + m[12];
		out[k++] = m[1] * x + m[5] * y + m[9] * z + m[13];
		out[k++] = m[2] * x + m[6] * y + m[10] * z + m[14];
	}
	return out;
}
