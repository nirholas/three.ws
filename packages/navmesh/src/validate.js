// Checks the bytes of a saved navmesh before Detour reads them. Detour trusts
// its input completely: one wrong count or index makes it read foreign memory
// or loop forever, so every number it follows is checked here first.
//
// Layout (little endian): a 40-byte set header, an 8-byte tile header, then
// one Detour tile: header, vertices, polygons, links, detail meshes, detail
// vertices, detail triangles, bounding-volume tree. Links are rebuilt on load.

const SET_MAGIC = 0x4d534554; // 'MSET'
const TILE_MAGIC = 0x444e4156; // 'DNAV'
const TILE_START = 48;
const HEADER = 100;
const POLY = 32;
const VERTS_PER_POLY = 6;
const MAX_POLYS = 0x7fff; // the 16th bit of a neighbour index is a flag
const MAX_COORD = 1e9;
const MAX_EDGES = 0xffff;

/**
 * True when Recast could link every polygon of a fresh bake to its neighbours.
 * It numbers the edges that run from a lower to a higher vertex in 16 bits and
 * polygons in 15, and past either it drops links without an error.
 */
export function allLinked(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const polys = view.getInt32(TILE_START + 24, true);
	const polysAt = TILE_START + HEADER + view.getInt32(TILE_START + 28, true) * 12;
	let edges = 0;
	for (let p = 0; p < polys; p++) {
		const at = polysAt + p * POLY;
		const count = bytes[at + 30];
		const vertex = (e) => view.getUint16(at + 4 + (e % count) * 2, true);
		for (let e = 0; e < count; e++) if (vertex(e) < vertex(e + 1)) edges++;
	}
	return polys <= MAX_POLYS && edges <= MAX_EDGES;
}

/** True when `bytes` is a complete, consistent single-tile navmesh. */
export function isValidNavmesh(bytes) {
	if (bytes.byteLength < TILE_START + HEADER) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const i32 = (o) => view.getInt32(o, true);
	const u16 = (o) => view.getUint16(o, true);
	const f32 = (o) => view.getFloat32(o, true);
	const coords = (start, count) => {
		for (let i = 0; i < count; i++) if (!(Math.abs(f32(start + i * 4)) <= MAX_COORD)) return false;
		return true;
	};

	if (i32(0) !== SET_MAGIC || i32(4) !== 1 || i32(8) !== 1) return false;
	if (i32(44) !== bytes.byteLength - TILE_START) return false;
	const h = TILE_START;
	if (i32(h) !== TILE_MAGIC || i32(h + 4) !== 7) return false;
	if (i32(h + 8) || i32(h + 12) || i32(h + 16)) return false; // tile x, y, layer
	const [polys, verts, links, details, detailVerts, detailTris, nodes, offMesh] = Array.from({ length: 8 }, (_, i) => i32(h + 24 + i * 4));
	if (polys < 1 || polys > MAX_POLYS || verts < 3 || verts > 0xffff) return false;
	if (links < 0 || detailVerts < 0 || detailTris < 0 || nodes < 0 || offMesh !== 0 || details !== polys) return false;
	if (i32(32) !== 1 || i32(36) !== polys) return false; // maxTiles, maxPolys
	// The tile reference: a version number above the bits that count polygons.
	// Without one Detour loads no tile, or one whose first polygon is invalid.
	if (!(view.getUint32(40, true) >>> (32 - Math.clz32(polys - 1)))) return false;

	// Tile size and origin repeat the bounds; a tiny size would make every
	// query visit billions of tiles.
	if (!coords(h + 60, 9)) return false; // agent size and bounds
	const [bmin, bmax] = [h + 72, h + 84];
	for (let k = 0; k < 3; k++) if (f32(12 + k * 4) !== f32(bmin + k * 4) || f32(bmax + k * 4) < f32(bmin + k * 4)) return false;
	const width = f32(24);
	const depth = f32(28);
	if (!(width > 0 && depth > 0)) return false;
	if (width !== Math.fround(f32(bmax) - f32(bmin)) || depth !== Math.fround(f32(bmax + 8) - f32(bmin + 8))) return false;
	const quant = f32(h + 96);
	if (!(quant > 0 && quant <= MAX_COORD)) return false;

	const vertsAt = h + HEADER;
	const polysAt = vertsAt + verts * 12;
	const detailsAt = polysAt + polys * POLY + links * 12;
	const detailVertsAt = detailsAt + polys * 12;
	const detailTrisAt = detailVertsAt + detailVerts * 12;
	const nodesAt = detailTrisAt + detailTris * 4;
	if (nodesAt + nodes * 16 !== bytes.byteLength) return false;
	if (!coords(vertsAt, verts * 3) || !coords(detailVertsAt, detailVerts * 3)) return false;

	let neighbours = 0;
	for (let p = 0; p < polys; p++) {
		const at = polysAt + p * POLY;
		const count = bytes[at + 30];
		if (count < 3 || count > VERTS_PER_POLY || bytes[at + 31] >> 6) return false; // ground polygons only
		for (let e = 0; e < count; e++) {
			if (u16(at + 4 + e * 2) >= verts || u16(at + 16 + e * 2) > polys) return false;
			if (u16(at + 16 + e * 2)) neighbours++;
		}
		const d = detailsAt + p * 12;
		const triBase = view.getUint32(d + 4, true);
		const own = bytes[d + 8];
		const tris = bytes[d + 9];
		if (view.getUint32(d, true) + own > detailVerts || triBase + tris > detailTris) return false;
		for (let t = 0; t < tris; t++) {
			for (let k = 0; k < 3; k++) if (bytes[detailTrisAt + (triBase + t) * 4 + k] >= count + own) return false;
		}
	}
	if (links < neighbours) return false; // Detour would leave some unconnected
	// A node holds a polygon, or (negative) how far to skip ahead.
	for (let n = 0; n < nodes; n++) {
		const i = i32(nodesAt + n * 16 + 12);
		if (i >= polys || (i < 0 && n - i > nodes)) return false;
	}
	return true;
}
