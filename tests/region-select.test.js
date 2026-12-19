// The face selection behind "Edit a part" (src/shared/region-select.js): the
// brush, the whole-part pick, grow, shrink and the wire form the server reads.

import { describe, it, expect } from 'vitest';
import {
	buildRegionIndex,
	createSelection,
	globalFace,
	brushAt,
	connectedFaces,
	grow,
	shrink,
	partsOf,
	partOfFace,
	toWire,
	selectedByPiece,
} from '../src/shared/region-select.js';

// A w x h grid of quads in the XZ plane, as positions and an index list.
function grid(w, h, { x0 = 0, y = 0, split = false } = {}) {
	const positions = [];
	const index = [];
	if (split) {
		// Every quad has its own four vertices, as a mesh split along UV seams has.
		for (let j = 0; j < h; j++) {
			for (let i = 0; i < w; i++) {
				const b = positions.length / 3;
				positions.push(x0 + i, y, j, x0 + i + 1, y, j, x0 + i, y, j + 1, x0 + i + 1, y, j + 1);
				index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
			}
		}
		return { positions: new Float32Array(positions), index: new Uint16Array(index) };
	}
	for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) positions.push(x0 + i, y, j);
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			const a = j * (w + 1) + i;
			index.push(a, a + w + 1, a + 1, a + 1, a + w + 1, a + w + 2);
		}
	}
	return { positions: new Float32Array(positions), index: new Uint16Array(index) };
}

describe('brush', () => {
	it('adds the faces whose centres are inside the sphere, and erases them again', () => {
		const idx = buildRegionIndex([{ node: 0, primitive: 0, ...grid(10, 10) }]);
		const sel = createSelection();
		expect(brushAt(idx, sel, [0.5, 0, 0.5], 0.6)).toBe(2);
		expect([...sel].sort((a, b) => a - b)).toEqual([0, 1]);
		expect(brushAt(idx, sel, [0.5, 0, 0.5], 0.6)).toBe(0);
		expect(brushAt(idx, sel, [5, 0, 5], 1.2)).toBeGreaterThan(4);
		const before = sel.size;
		expect(brushAt(idx, sel, [0.5, 0, 0.5], 0.6, { erase: true })).toBe(2);
		expect(sel.size).toBe(before - 2);
	});
});

describe('connectivity', () => {
	it('treats a mesh split along seams as one connected surface', () => {
		const idx = buildRegionIndex([{ node: 0, primitive: 0, ...grid(4, 4, { split: true }) }]);
		expect(connectedFaces(idx, 0).size).toBe(32);
	});

	it('grows by the faces that touch the selection and shrinks by its edge', () => {
		const idx = buildRegionIndex([{ node: 0, primitive: 0, ...grid(5, 5) }]);
		const sel = createSelection();
		brushAt(idx, sel, [2.5, 0, 2.5], 0.6); // the centre quad
		expect(sel.size).toBe(2);
		grow(idx, sel);
		// Every triangle sharing a vertex with the centre quad: the 3 x 3 block
		// of quads less the two corner triangles that only touch it diagonally.
		expect(sel.size).toBe(16);
		shrink(idx, sel);
		// Shrinking takes the ring off again, back to the centre quad.
		expect([...sel].sort((a, b) => a - b)).toEqual([24, 25]);
	});
});

describe('parts', () => {
	it('offers separate pieces of geometry when the nodes carry no names', () => {
		const idx = buildRegionIndex([
			{ node: 0, primitive: 0, ...grid(4, 4) },
			{ node: 1, primitive: 0, ...grid(2, 2, { x0: 10 }) },
		]);
		const parts = partsOf(idx);
		expect(parts.map((p) => [p.label, p.faces.size])).toEqual([
			['Piece 1', 32],
			['Piece 2', 8],
		]);
		expect(partOfFace(parts, globalFace(idx, 1, 0)).label).toBe('Piece 2');
	});

	it('offers named nodes when a segmented model names its parts', () => {
		const idx = buildRegionIndex([
			{ node: 0, primitive: 0, name: 'seat_back', ...grid(2, 2) },
			{ node: 1, primitive: 0, name: 'leg', ...grid(1, 1, { x0: 0.5 }) },
		]);
		expect(partsOf(idx).map((p) => p.label)).toEqual(['seat back', 'leg']);
	});

	it('offers nothing to pick for a model that is one piece', () => {
		const idx = buildRegionIndex([{ node: 0, primitive: 0, ...grid(3, 3) }]);
		expect(partsOf(idx)).toEqual([]);
	});
});

describe('wire form', () => {
	it('names node, primitive and the file face numbers, runs folded into ranges', () => {
		const idx = buildRegionIndex([
			{ node: 2, primitive: 0, ...grid(4, 1) },
			{ node: 5, primitive: 1, ...grid(4, 1, { x0: 10 }) },
		]);
		const sel = new Set([0, 1, 2, 5, globalFace(idx, 1, 3)]);
		expect(toWire(idx, sel)).toEqual([
			{ node: 2, primitive: 0, faces: [[0, 2], 5] },
			{ node: 5, primitive: 1, faces: [3] },
		]);
		expect(selectedByPiece(idx, sel).map((l) => l.sort((a, b) => a - b))).toEqual([[0, 1, 2, 5], [3]]);
	});

	it('numbers faces of a non-indexed piece by vertex triples', () => {
		const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1]);
		const idx = buildRegionIndex([{ node: 0, primitive: 0, positions, index: null }]);
		expect(idx.total).toBe(2);
		const sel = createSelection();
		brushAt(idx, sel, [0.67, 0, 0.67], 0.1);
		expect(toWire(idx, sel)).toEqual([{ node: 0, primitive: 0, faces: [1] }]);
	});
});
