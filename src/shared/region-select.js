// region-select.js: the face selection behind "Edit a part" on /forge
// (src/forge-region-edit.js). DOM-free and three.js-free, so the brush, the
// part pick, grow and shrink run under vitest exactly as in the page.
//
// The page hands in one "piece" per glTF node primitive it loaded: the node
// and primitive index (from GLTFLoader's parser.associations), the vertex
// positions already in world space, and the triangle index list as the file
// has it. Face numbers are the file's own triangle numbers, so the selection
// sent to POST /api/forge-region-edit names exactly the triangles the server
// cuts (api/_lib/glb-region-replace.js).
//
// Vertices are welded by position for connectivity: a generated model splits
// vertices along UV seams, and a part should not stop at a seam.

const CELLS_PER_SIDE = 48;

/**
 * @param {Array<{ node: number, primitive: number, name?: string,
 *   positions: Float32Array|number[], index?: Uint16Array|Uint32Array|number[]|null }>} pieces
 */
export function buildRegionIndex(pieces) {
	const offsets = [];
	let total = 0;
	for (const p of pieces) {
		offsets.push(total);
		total += Math.floor((p.index ? p.index.length : p.positions.length / 3) / 3);
	}
	const centroids = new Float32Array(total * 3);
	const faceVerts = new Int32Array(total * 3);
	const pieceOf = new Int32Array(total);

	let min = [Infinity, Infinity, Infinity];
	let max = [-Infinity, -Infinity, -Infinity];
	for (const p of pieces) {
		for (let i = 0; i < p.positions.length; i += 3) {
			for (let k = 0; k < 3; k++) {
				const v = p.positions[i + k];
				if (v < min[k]) min[k] = v;
				if (v > max[k]) max[k] = v;
			}
		}
	}
	if (!total) min = max = [0, 0, 0];
	const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
	const weldStep = diag * 1e-5;
	const weld = new Map();
	let welds = 0;
	const weldId = (x, y, z) => {
		const key = `${Math.round(x / weldStep)},${Math.round(y / weldStep)},${Math.round(z / weldStep)}`;
		let id = weld.get(key);
		if (id === undefined) {
			id = welds++;
			weld.set(key, id);
		}
		return id;
	};

	pieces.forEach((p, pi) => {
		const pos = p.positions;
		const ids = new Int32Array(pos.length / 3);
		for (let v = 0; v < ids.length; v++) ids[v] = weldId(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
		const n = Math.floor((p.index ? p.index.length : pos.length / 3) / 3);
		for (let f = 0; f < n; f++) {
			const g = offsets[pi] + f;
			pieceOf[g] = pi;
			let cx = 0;
			let cy = 0;
			let cz = 0;
			for (let c = 0; c < 3; c++) {
				const v = p.index ? p.index[f * 3 + c] : f * 3 + c;
				faceVerts[g * 3 + c] = ids[v];
				cx += pos[v * 3];
				cy += pos[v * 3 + 1];
				cz += pos[v * 3 + 2];
			}
			centroids[g * 3] = cx / 3;
			centroids[g * 3 + 1] = cy / 3;
			centroids[g * 3 + 2] = cz / 3;
		}
	});

	// Faces around each welded vertex (CSR), for growing, shrinking and parts.
	const counts = new Int32Array(welds + 1);
	for (let i = 0; i < faceVerts.length; i++) counts[faceVerts[i] + 1]++;
	for (let i = 0; i < welds; i++) counts[i + 1] += counts[i];
	const around = new Int32Array(faceVerts.length);
	const fill = counts.slice(0, welds);
	for (let g = 0; g < total; g++) for (let c = 0; c < 3; c++) around[fill[faceVerts[g * 3 + c]]++] = g;

	// A uniform grid of face centres for the brush.
	const cell = diag / CELLS_PER_SIDE;
	const grid = new Map();
	const cellKey = (i, j, k) => `${i},${j},${k}`;
	for (let g = 0; g < total; g++) {
		const key = cellKey(
			Math.floor((centroids[g * 3] - min[0]) / cell),
			Math.floor((centroids[g * 3 + 1] - min[1]) / cell),
			Math.floor((centroids[g * 3 + 2] - min[2]) / cell),
		);
		const list = grid.get(key);
		if (list) list.push(g);
		else grid.set(key, [g]);
	}

	return { pieces, offsets, total, centroids, faceVerts, pieceOf, vertFaceStart: counts, vertFaces: around, grid, cell, min, diag, cellKey };
}

// ── selection: a Set of global face numbers ─────────────────────────────────

export const createSelection = () => new Set();

/** Global face number of face `face` in the piece at `pieceIndex`. */
export const globalFace = (index, pieceIndex, face) => index.offsets[pieceIndex] + face;

function neighbours(index, g, visit) {
	const { faceVerts, vertFaceStart, vertFaces } = index;
	for (let c = 0; c < 3; c++) {
		const v = faceVerts[g * 3 + c];
		for (let i = vertFaceStart[v]; i < vertFaceStart[v + 1]; i++) if (vertFaces[i] !== g) visit(vertFaces[i]);
	}
}

/**
 * Add (or with `erase`, remove) every face whose centre lies within `radius`
 * of the world-space point `center`. Returns how many faces changed.
 */
export function brushAt(index, selection, center, radius, { erase = false } = {}) {
	const { centroids, min, cell, grid, cellKey } = index;
	const r2 = radius * radius;
	const lo = [0, 1, 2].map((k) => Math.floor((center[k] - radius - min[k]) / cell));
	const hi = [0, 1, 2].map((k) => Math.floor((center[k] + radius - min[k]) / cell));
	let changed = 0;
	for (let i = lo[0]; i <= hi[0]; i++) {
		for (let j = lo[1]; j <= hi[1]; j++) {
			for (let k = lo[2]; k <= hi[2]; k++) {
				const list = grid.get(cellKey(i, j, k));
				if (!list) continue;
				for (const g of list) {
					const dx = centroids[g * 3] - center[0];
					const dy = centroids[g * 3 + 1] - center[1];
					const dz = centroids[g * 3 + 2] - center[2];
					if (dx * dx + dy * dy + dz * dz > r2) continue;
					if (erase ? selection.delete(g) : !selection.has(g) && selection.add(g)) changed++;
				}
			}
		}
	}
	return changed;
}

/** Every face connected to global face `g` through shared (welded) vertices. */
export function connectedFaces(index, g) {
	const out = new Set([g]);
	const stack = [g];
	while (stack.length) {
		neighbours(index, stack.pop(), (n) => {
			if (!out.has(n)) {
				out.add(n);
				stack.push(n);
			}
		});
	}
	return out;
}

/** Add every face that touches the selection. */
export function grow(index, selection) {
	const add = [];
	for (const g of selection) neighbours(index, g, (n) => !selection.has(n) && add.push(n));
	for (const g of add) selection.add(g);
	return add.length;
}

/** Remove every selected face that touches an unselected one. */
export function shrink(index, selection) {
	const drop = [];
	for (const g of selection) {
		let edge = false;
		neighbours(index, g, (n) => {
			if (!selection.has(n)) edge = true;
		});
		if (edge) drop.push(g);
	}
	for (const g of drop) selection.delete(g);
	return drop.length;
}

/**
 * The parts a person can pick whole: the model's named nodes when it has two
 * or more (a segmented model names its parts), otherwise its separate pieces
 * of geometry. Each part: { id, label, faces: Set }. Empty when the model is
 * one piece, which the page says in words.
 */
export function partsOf(index, { max = 24 } = {}) {
	const byName = new Map();
	index.pieces.forEach((p, pi) => {
		if (!p.name) return;
		const set = byName.get(p.name) || new Set();
		const n = (index.offsets[pi + 1] ?? index.total) - index.offsets[pi];
		for (let f = 0; f < n; f++) set.add(index.offsets[pi] + f);
		byName.set(p.name, set);
	});
	if (byName.size >= 2) {
		return [...byName]
			.slice(0, max)
			.map(([name, faces], i) => ({ id: `name:${i}`, label: name.replace(/[_-]+/g, ' '), faces }));
	}
	const seen = new Uint8Array(index.total);
	const pieces = [];
	for (let g = 0; g < index.total; g++) {
		if (seen[g]) continue;
		const faces = connectedFaces(index, g);
		for (const f of faces) seen[f] = 1;
		pieces.push(faces);
	}
	if (pieces.length < 2) return [];
	const floor = Math.max(1, Math.floor(index.total * 0.002));
	return pieces
		.filter((faces) => faces.size >= floor)
		.sort((a, b) => b.size - a.size)
		.slice(0, max)
		.map((faces, i) => ({ id: `piece:${i}`, label: `Piece ${i + 1}`, faces }));
}

/** The part a global face belongs to, or null. */
export function partOfFace(parts, g) {
	return parts.find((p) => p.faces.has(g)) || null;
}

/** The wire form for POST /api/forge-region-edit: runs folded into ranges. */
export function toWire(index, selection) {
	const byPiece = new Map();
	for (const g of selection) {
		const pi = index.pieceOf[g];
		const list = byPiece.get(pi) || [];
		list.push(g - index.offsets[pi]);
		byPiece.set(pi, list);
	}
	const out = [];
	for (const [pi, list] of [...byPiece].sort((a, b) => a[0] - b[0])) {
		list.sort((a, b) => a - b);
		const faces = [];
		for (let i = 0; i < list.length; ) {
			let j = i;
			while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
			faces.push(i === j ? list[i] : [list[i], list[j]]);
			i = j + 1;
		}
		out.push({ node: index.pieces[pi].node, primitive: index.pieces[pi].primitive, faces });
	}
	return out;
}

/** Per-piece local face numbers of the selection, for drawing the highlight. */
export function selectedByPiece(index, selection) {
	const out = index.pieces.map(() => []);
	for (const g of selection) out[index.pieceOf[g]].push(g - index.offsets[index.pieceOf[g]]);
	return out;
}
