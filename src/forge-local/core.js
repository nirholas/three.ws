// Pure steps of on-device photo to 3D (TripoSR). No DOM, no ONNX, no network:
// the worker supplies the two model calls and the tests drive this file in Node.
//
//   cutout RGBA -> frameCutout() -> image tensor
//   image tensor -> [triplane model] -> triplane features
//   triplane -> extractSurface() -> positions, normals, indices
//   mesh -> texture.js, or modelColors() on its vertices
//   mesh -> buildGlb() -> a binary glTF the rest of the site can open

import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';

export const INPUT_SIZE = 512;
// The share of the frame the subject fills. TripoSR reads scale off the picture,
// so a different framing gives a subject with the wrong proportions.
export const SUBJECT_SHARE = 0.85;
// Mid grey behind the subject. On white the encoder reads the bright field as
// surface and the mesh grows a sheet behind the subject.
const BACKDROP = 0.5;

export const TRIPLANE = Object.freeze({ planes: 3, channels: 40, size: 64 });
export const FEATURES = TRIPLANE.planes * TRIPLANE.channels;
export const DENSITY_THRESHOLD = 25;
// Half the side of the cube the model fills.
export const RADIUS = 0.87;

const COARSE_STEP = 4;
// A coarse cell whose corners all sit under this share of the threshold is empty
// space. Lower than 1 so a thin part that slips between corners is still refined.
const COARSE_KEEP = 0.1;
export const DECODE_BATCH = 65_536;
// Loose islands smaller than this share of the largest piece are noise.
const ISLAND_KEEP = 0.02;

export class EmptySurfaceError extends Error {
	constructor() {
		super('The model found no solid shape in this photo.');
		this.name = 'EmptySurfaceError';
		this.code = 'empty_surface';
	}
}

/** Smallest box holding every pixel more opaque than `cutoff`, or null. */
export function alphaBounds({ data, width, height }, cutoff = 12) {
	let x0 = width;
	let y0 = height;
	let x1 = -1;
	let y1 = -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (data[(y * width + x) * 4 + 3] <= cutoff) continue;
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
		}
	}
	return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The square of the source picture that puts the subject at SUBJECT_SHARE. */
export function framePlan(bounds) {
	const side = Math.max(bounds.w, bounds.h) / SUBJECT_SHARE;
	return {
		x: bounds.x + bounds.w / 2 - side / 2,
		y: bounds.y + bounds.h / 2 - side / 2,
		side,
	};
}

/**
 * Cutout RGBA to the model's [1,3,512,512] input, resampled with an area filter
 * on premultiplied colour so the backdrop never bleeds into the edge.
 */
export function frameCutout(image, size = INPUT_SIZE) {
	const bounds = alphaBounds(image);
	if (!bounds) throw new EmptySurfaceError();
	const { x: ox, y: oy, side } = framePlan(bounds);
	const { data, width, height } = image;
	const scale = side / size;
	const taps = Math.min(8, Math.max(2, Math.ceil(scale)));
	const out = new Float32Array(3 * size * size);
	const texel = [0, 0, 0, 0];
	const read = (fx, fy, weight) => {
		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		for (let j = 0; j < 2; j++) {
			for (let i = 0; i < 2; i++) {
				const x = x0 + i;
				const y = y0 + j;
				if (x < 0 || y < 0 || x >= width || y >= height) continue;
				const w = weight * (i ? fx - x0 : 1 - (fx - x0)) * (j ? fy - y0 : 1 - (fy - y0));
				const p = (y * width + x) * 4;
				const a = (data[p + 3] / 255) * w;
				texel[0] += (data[p] / 255) * a;
				texel[1] += (data[p + 1] / 255) * a;
				texel[2] += (data[p + 2] / 255) * a;
				texel[3] += a;
			}
		}
	};
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			texel.fill(0);
			for (let j = 0; j < taps; j++) {
				for (let i = 0; i < taps; i++) {
					read(
						ox + (x + (i + 0.5) / taps) * scale - 0.5,
						oy + (y + (j + 0.5) / taps) * scale - 0.5,
						1 / (taps * taps),
					);
				}
			}
			const at = y * size + x;
			for (let c = 0; c < 3; c++) out[c * size * size + at] = texel[c] + (1 - texel[3]) * BACKDROP;
		}
	}
	return out;
}

/**
 * Bilinear triplane lookup, matching grid_sample(align_corners=false, zeros).
 * `points` are xyz in -1..1; writes FEATURES floats per point into `out`.
 */
export function sampleTriplane(triplane, points, count, out) {
	const { channels: C, size: S } = TRIPLANE;
	const area = S * S;
	for (let n = 0; n < count; n++) {
		const px = points[n * 3];
		const py = points[n * 3 + 1];
		const pz = points[n * 3 + 2];
		for (let plane = 0; plane < 3; plane++) {
			const u = plane === 2 ? py : px;
			const v = plane === 0 ? py : pz;
			const fx = ((u + 1) * S - 1) / 2;
			const fy = ((v + 1) * S - 1) / 2;
			const x0 = Math.floor(fx);
			const y0 = Math.floor(fy);
			const tx = fx - x0;
			const ty = fy - y0;
			const inX0 = x0 >= 0 && x0 < S;
			const inX1 = x0 + 1 >= 0 && x0 + 1 < S;
			const inY0 = y0 >= 0 && y0 < S;
			const inY1 = y0 + 1 >= 0 && y0 + 1 < S;
			const w00 = inX0 && inY0 ? (1 - tx) * (1 - ty) : 0;
			const w10 = inX1 && inY0 ? tx * (1 - ty) : 0;
			const w01 = inX0 && inY1 ? (1 - tx) * ty : 0;
			const w11 = inX1 && inY1 ? tx * ty : 0;
			const cx0 = inX0 ? x0 : 0;
			const cx1 = inX1 ? x0 + 1 : 0;
			const cy0 = (inY0 ? y0 : 0) * S;
			const cy1 = (inY1 ? y0 + 1 : 0) * S;
			let base = plane * C * area;
			let at = n * FEATURES + plane * C;
			for (let c = 0; c < C; c++, base += area, at++) {
				out[at] =
					triplane[base + cy0 + cx0] * w00 +
					triplane[base + cy0 + cx1] * w10 +
					triplane[base + cy1 + cx0] * w01 +
					triplane[base + cy1 + cx1] * w11;
			}
		}
	}
}

// Runs the decoder over `count` points (xyz in -1..1) in batches.
async function decodePoints({ triplane, decode, points, count, want, onBatch }) {
	const density = want.density ? new Float32Array(count) : null;
	const color = want.color ? new Float32Array(count * 3) : null;
	for (let at = 0; at < count; at += DECODE_BATCH) {
		const n = Math.min(DECODE_BATCH, count - at);
		const features = new Float32Array(n * FEATURES);
		sampleTriplane(triplane, points.subarray(at * 3, (at + n) * 3), n, features);
		const res = await decode(features, n);
		if (density) density.set(res.density.subarray(0, n), at);
		if (color) color.set(res.color.subarray(0, n * 3), at * 3);
		onBatch?.(n);
	}
	return { density, color };
}

function gridPoints(indices, side) {
	const points = new Float32Array(indices.length * 3);
	const step = 2 / (side - 1);
	for (let i = 0; i < indices.length; i++) {
		const id = indices[i];
		points[i * 3] = (id % side) * step - 1;
		points[i * 3 + 1] = (Math.floor(id / side) % side) * step - 1;
		points[i * 3 + 2] = Math.floor(id / (side * side)) * step - 1;
	}
	return points;
}

/** Coarse cells that may hold surface, grown by one cell in every direction. */
export function activeCells(density, side) {
	const cells = side - 1;
	const seed = new Uint8Array(cells ** 3);
	const low = DENSITY_THRESHOLD * COARSE_KEEP;
	for (let z = 0; z < cells; z++) {
		for (let y = 0; y < cells; y++) {
			for (let x = 0; x < cells; x++) {
				let min = Infinity;
				let max = -Infinity;
				for (let k = 0; k < 8; k++) {
					const d = density[((z + (k >> 2)) * side + y + ((k >> 1) & 1)) * side + x + (k & 1)];
					if (d < min) min = d;
					if (d > max) max = d;
				}
				if (max > low && min < DENSITY_THRESHOLD) seed[(z * cells + y) * cells + x] = 1;
			}
		}
	}
	const grown = new Uint8Array(seed.length);
	for (let z = 0; z < cells; z++) {
		for (let y = 0; y < cells; y++) {
			for (let x = 0; x < cells; x++) {
				if (!seed[(z * cells + y) * cells + x]) continue;
				for (let c = Math.max(0, z - 1); c <= Math.min(cells - 1, z + 1); c++)
					for (let b = Math.max(0, y - 1); b <= Math.min(cells - 1, y + 1); b++)
						for (let a = Math.max(0, x - 1); a <= Math.min(cells - 1, x + 1); a++)
							grown[(c * cells + b) * cells + a] = 1;
			}
		}
	}
	return grown;
}

// Corner order of the lookup tables: 0..7 around the bottom face, then the top.
const CORNERS = [
	[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
	[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
// Which two corners each of the twelve table edges joins, in this corner order.
const EDGES = [
	[0, 1], [1, 3], [2, 3], [0, 2],
	[4, 5], [5, 7], [6, 7], [4, 6],
	[0, 4], [1, 5], [3, 7], [2, 6],
];
// The bit each corner sets in the table index (three.js order: 1,2,8,4,16,32,128,64).
const CORNER_BITS = [1, 2, 8, 4, 16, 32, 128, 64];

/**
 * Marching cubes over the fine grid. Cells with an unevaluated (NaN) corner are
 * skipped: the coarse pass already proved they hold no surface.
 * Returns vertex positions in -1..1 and an indexed triangle list.
 */
export function marchGrid(density, side) {
	const positions = [];
	const indices = [];
	const seen = new Map();
	const step = 2 / (side - 1);
	const offsets = CORNERS.map(([x, y, z]) => (z * side + y) * side + x);
	const d = new Float32Array(8);
	const cell = new Int32Array(12);
	for (let z = 0; z < side - 1; z++) {
		for (let y = 0; y < side - 1; y++) {
			for (let x = 0; x < side - 1; x++) {
				const base = (z * side + y) * side + x;
				let bits = 0;
				let known = true;
				for (let k = 0; k < 8; k++) {
					d[k] = density[base + offsets[k]];
					if (d[k] !== d[k]) { known = false; break; }
					if (d[k] < DENSITY_THRESHOLD) bits |= CORNER_BITS[k];
				}
				if (!known) continue;
				const mask = edgeTable[bits];
				if (!mask) continue;
				for (let e = 0; e < 12; e++) {
					if (!(mask & (1 << e))) continue;
					const [a, b] = EDGES[e];
					const axis = CORNERS[a][0] !== CORNERS[b][0] ? 0 : CORNERS[a][1] !== CORNERS[b][1] ? 1 : 2;
					const key = (base + offsets[a]) * 3 + axis;
					let id = seen.get(key);
					if (id === undefined) {
						const t = (DENSITY_THRESHOLD - d[a]) / (d[b] - d[a]);
						const [ax, ay, az] = CORNERS[a];
						id = positions.length / 3;
						positions.push(
							(x + ax + (axis === 0 ? t : 0)) * step - 1,
							(y + ay + (axis === 1 ? t : 0)) * step - 1,
							(z + az + (axis === 2 ? t : 0)) * step - 1,
						);
						seen.set(key, id);
					}
					cell[e] = id;
				}
				for (let i = bits * 16; triTable[i] !== -1; i += 3) {
					const a = cell[triTable[i]];
					const b = cell[triTable[i + 1]];
					const c = cell[triTable[i + 2]];
					if (a !== b && b !== c && a !== c) indices.push(a, b, c);
				}
			}
		}
	}
	return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Drops loose islands and the vertices only they used. */
export function dropIslands({ positions, indices }) {
	const count = positions.length / 3;
	const parent = new Uint32Array(count);
	for (let i = 0; i < count; i++) parent[i] = i;
	const find = (i) => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	for (let i = 0; i < indices.length; i += 3) {
		const a = find(indices[i]);
		parent[find(indices[i + 1])] = a;
		parent[find(indices[i + 2])] = a;
	}
	const faces = new Map();
	for (let i = 0; i < indices.length; i += 3) {
		const root = find(indices[i]);
		faces.set(root, (faces.get(root) || 0) + 1);
	}
	const largest = Math.max(0, ...faces.values());
	const remap = new Int32Array(count).fill(-1);
	const keptPositions = [];
	const keptIndices = [];
	for (let i = 0; i < indices.length; i += 3) {
		if (faces.get(find(indices[i])) < largest * ISLAND_KEEP) continue;
		for (let k = 0; k < 3; k++) {
			const v = indices[i + k];
			if (remap[v] < 0) {
				remap[v] = keptPositions.length / 3;
				keptPositions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
			}
			keptIndices.push(remap[v]);
		}
	}
	return { positions: new Float32Array(keptPositions), indices: new Uint32Array(keptIndices) };
}

/** Area-weighted vertex normals. */
export function vertexNormals(positions, indices) {
	const normals = new Float32Array(positions.length);
	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i] * 3;
		const b = indices[i + 1] * 3;
		const c = indices[i + 2] * 3;
		const ux = positions[b] - positions[a];
		const uy = positions[b + 1] - positions[a + 1];
		const uz = positions[b + 2] - positions[a + 2];
		const vx = positions[c] - positions[a];
		const vy = positions[c + 1] - positions[a + 1];
		const vz = positions[c + 2] - positions[a + 2];
		const nx = uy * vz - uz * vy;
		const ny = uz * vx - ux * vz;
		const nz = ux * vy - uy * vx;
		for (const v of [a, b, c]) {
			normals[v] += nx;
			normals[v + 1] += ny;
			normals[v + 2] += nz;
		}
	}
	for (let i = 0; i < normals.length; i += 3) {
		const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
		normals[i] /= len;
		normals[i + 1] /= len;
		normals[i + 2] /= len;
	}
	return normals;
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Triplane to a mesh. A coarse pass finds where the surface can be, and
 * only those cells are evaluated at full resolution.
 * `decode(features, n)` resolves { density: Float32Array(n), color: Float32Array(3n) }.
 */
export async function extractSurface({ triplane, decode, resolution = 256, onProgress }) {
	const fineSide = resolution + 1;
	const coarseSide = resolution / COARSE_STEP + 1;
	const coarseIds = Uint32Array.from({ length: coarseSide ** 3 }, (_, i) => i);
	const coarse = await decodePoints({
		triplane,
		decode,
		points: gridPoints(coarseIds, coarseSide),
		count: coarseIds.length,
		want: { density: true },
	});
	const active = activeCells(coarse.density, coarseSide);

	const wanted = new Uint8Array(fineSide ** 3);
	const cells = coarseSide - 1;
	let total = 0;
	for (let i = 0; i < active.length; i++) {
		if (!active[i]) continue;
		const cx = (i % cells) * COARSE_STEP;
		const cy = (Math.floor(i / cells) % cells) * COARSE_STEP;
		const cz = Math.floor(i / (cells * cells)) * COARSE_STEP;
		for (let z = cz; z <= cz + COARSE_STEP; z++)
			for (let y = cy; y <= cy + COARSE_STEP; y++)
				for (let x = cx; x <= cx + COARSE_STEP; x++) {
					const id = (z * fineSide + y) * fineSide + x;
					if (!wanted[id]) { wanted[id] = 1; total++; }
				}
	}
	if (!total) throw new EmptySurfaceError();
	const ids = new Uint32Array(total);
	for (let i = 0, n = 0; i < wanted.length; i++) if (wanted[i]) ids[n++] = i;

	let done = 0;
	const fine = await decodePoints({
		triplane,
		decode,
		points: gridPoints(ids, fineSide),
		count: total,
		want: { density: true },
		onBatch: (n) => onProgress?.((done += n) / total),
	});
	const grid = new Float32Array(fineSide ** 3).fill(NaN);
	for (let i = 0; i < total; i++) grid[ids[i]] = fine.density[i];

	const { positions, indices } = dropIslands(marchGrid(grid, fineSide));
	if (!indices.length) throw new EmptySurfaceError();

	// The model is z-up and looks down +x. glTF is y-up and faces +z.
	const world = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		world[i] = positions[i + 1] * RADIUS;
		world[i + 1] = positions[i + 2] * RADIUS;
		world[i + 2] = positions[i] * RADIUS;
	}
	return { positions: world, normals: vertexNormals(world, indices), indices };
}

/** The model's own colour (sRGB, 0..1) at positions on the finished mesh. */
export async function modelColors({ triplane, decode, positions, onProgress }) {
	const count = positions.length / 3;
	const points = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		points[i] = positions[i + 2] / RADIUS;
		points[i + 1] = positions[i] / RADIUS;
		points[i + 2] = positions[i + 1] / RADIUS;
	}
	let done = 0;
	const { color } = await decodePoints({
		triplane,
		decode,
		points,
		count,
		want: { color: true },
		onBatch: (n) => onProgress?.((done += n) / count),
	});
	return color;
}

/** sRGB 0..1 to the linear RGBA bytes glTF wants on vertices. */
export function vertexColors(color) {
	const colors = new Uint8Array((color.length / 3) * 4);
	for (let i = 0; i < color.length / 3; i++) {
		for (let c = 0; c < 3; c++) {
			colors[i * 4 + c] = Math.round(toLinear(Math.min(1, Math.max(0, color[i * 3 + c]))) * 255);
		}
		colors[i * 4 + 3] = 255;
	}
	return colors;
}

/**
 * Binary glTF 2.0 with one mesh, coloured by an image (`uvs` with
 * `texture: { bytes, mimeType }`) or by its vertices (`colors`).
 */
export function buildGlb({ positions, normals, colors, uvs, texture, indices }, { name = 'model' } = {}) {
	const count = positions.length / 3;
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < positions.length; i++) {
		const axis = i % 3;
		if (positions[i] < min[axis]) min[axis] = positions[i];
		if (positions[i] > max[axis]) max[axis] = positions[i];
	}
	const views = [];
	const accessors = [];
	const parts = [];
	let offset = 0;
	const addView = (part, target) => {
		views.push({ buffer: 0, byteOffset: offset, byteLength: part.byteLength, ...(target ? { target } : {}) });
		parts.push({ part, offset });
		offset += Math.ceil(part.byteLength / 4) * 4;
		return views.length - 1;
	};
	const addAccessor = (part, target, accessor) => {
		accessors.push({ bufferView: addView(part, target), ...accessor });
		return accessors.length - 1;
	};
	const attributes = {
		POSITION: addAccessor(positions, 34962, { componentType: 5126, count, type: 'VEC3', min, max }),
		NORMAL: addAccessor(normals, 34962, { componentType: 5126, count, type: 'VEC3' }),
	};
	if (texture) attributes.TEXCOORD_0 = addAccessor(uvs, 34962, { componentType: 5126, count, type: 'VEC2' });
	else attributes.COLOR_0 = addAccessor(colors, 34962, { componentType: 5121, normalized: true, count, type: 'VEC4' });
	const faces = addAccessor(indices, 34963, { componentType: 5125, count: indices.length, type: 'SCALAR' });
	const pbrMetallicRoughness = { metallicFactor: 0, roughnessFactor: 0.85 };
	const pictures = {};
	if (texture) {
		pbrMetallicRoughness.baseColorTexture = { index: 0 };
		pictures.images = [{ bufferView: addView(texture.bytes), mimeType: texture.mimeType }];
		pictures.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
		pictures.textures = [{ source: 0, sampler: 0 }];
	}
	const json = {
		asset: { version: '2.0', generator: 'three.ws on-device (TripoSR)' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, name }],
		meshes: [{ name, primitives: [{ attributes, indices: faces, material: 0 }] }],
		materials: [{ name, pbrMetallicRoughness }],
		...pictures,
		accessors,
		bufferViews: views,
		buffers: [{ byteLength: offset }],
	};
	const text = new TextEncoder().encode(JSON.stringify(json));
	const jsonLength = Math.ceil(text.length / 4) * 4;
	const start = 28 + jsonLength;
	const glb = new Uint8Array(start + offset);
	const head = new DataView(glb.buffer);
	head.setUint32(0, 0x46546c67, true);
	head.setUint32(4, 2, true);
	head.setUint32(8, glb.length, true);
	head.setUint32(12, jsonLength, true);
	head.setUint32(16, 0x4e4f534a, true);
	glb.fill(0x20, 20, 20 + jsonLength);
	glb.set(text, 20);
	head.setUint32(20 + jsonLength, offset, true);
	head.setUint32(24 + jsonLength, 0x004e4942, true);
	for (const { part, offset: at } of parts) glb.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), start + at);
	return glb;
}
