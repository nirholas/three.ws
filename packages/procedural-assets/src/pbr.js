// Tileable PBR materials. Each family computes, per texel, a height, an albedo
// colour and a roughness on a periodic domain, so the result repeats without a
// seam. Normal and ambient-occlusion maps are derived from the height. A photo
// can also be made seamless and turned into the same set of maps.

import * as THREE from 'three';
import { createRng, clamp, lerp, smoothstep } from './rng.js';
import { createTileNoise, tileFbm } from './noise.js';
import { canvasToPng, makeCanvas } from './textures.js';

const r = (key, label, min, max, step) => ({ key, label, type: 'range', min, max, step });
const c = (key, label) => ({ key, label, type: 'color' });

/** Every family with its controls and defaults. */
export const MATERIAL_FAMILIES = Object.freeze([
	{
		id: 'bricks',
		label: 'Bricks',
		schema: [r('rows', 'Rows', 2, 24, 1), r('cols', 'Bricks per row', 1, 12, 1), r('mortar', 'Mortar width', 0.005, 0.15, 0.001), r('bevel', 'Bevel', 0, 0.2, 0.005), r('variance', 'Colour variance', 0, 1, 0.01), r('wear', 'Wear', 0, 1, 0.01), c('color', 'Brick'), c('color2', 'Mortar')],
		defaults: { rows: 8, cols: 4, mortar: 0.03, bevel: 0.04, variance: 0.35, wear: 0.35, color: '#9a4a32', color2: '#bdb5a6' },
	},
	{
		id: 'tiles',
		label: 'Tiles',
		schema: [r('rows', 'Tiles across', 1, 16, 1), r('mortar', 'Grout width', 0.005, 0.12, 0.001), r('bevel', 'Bevel', 0, 0.2, 0.005), r('variance', 'Colour variance', 0, 1, 0.01), r('wear', 'Chips', 0, 1, 0.01), r('gloss', 'Gloss', 0, 1, 0.01), c('color', 'Tile'), c('color2', 'Grout')],
		defaults: { rows: 4, mortar: 0.02, bevel: 0.05, variance: 0.12, wear: 0.15, gloss: 0.6, color: '#e9e4da', color2: '#7d776c' },
	},
	{
		id: 'planks',
		label: 'Wood planks',
		schema: [r('rows', 'Planks across', 1, 16, 1), r('cols', 'Plank lengths', 1, 6, 1), r('mortar', 'Gap', 0, 0.06, 0.001), r('grain', 'Grain', 0, 1, 0.01), r('variance', 'Colour variance', 0, 1, 0.01), r('wear', 'Wear', 0, 1, 0.01), c('color', 'Wood'), c('color2', 'Dark grain')],
		defaults: { rows: 5, cols: 2, mortar: 0.012, grain: 0.7, variance: 0.3, wear: 0.2, color: '#a87a4c', color2: '#5e3d22' },
	},
	{
		id: 'cobble',
		label: 'Cobblestone',
		schema: [r('rows', 'Stones across', 2, 20, 1), r('mortar', 'Gap', 0.01, 0.4, 0.005), r('bevel', 'Roundness', 0.05, 1, 0.01), r('variance', 'Colour variance', 0, 1, 0.01), r('wear', 'Moss', 0, 1, 0.01), c('color', 'Stone'), c('color2', 'Joints')],
		defaults: { rows: 7, mortar: 0.12, bevel: 0.55, variance: 0.4, wear: 0.15, color: '#8a857b', color2: '#4f4a40' },
	},
	{
		id: 'stone',
		label: 'Rock face',
		schema: [r('scale', 'Feature size', 1, 12, 1), r('cracks', 'Cracks', 0, 1, 0.01), r('strata', 'Layers', 0, 1, 0.01), r('variance', 'Colour variance', 0, 1, 0.01), c('color', 'Rock'), c('color2', 'Accent')],
		defaults: { scale: 4, cracks: 0.5, strata: 0.3, variance: 0.4, color: '#7d786f', color2: '#5a5249' },
	},
	{
		id: 'ground',
		label: 'Ground',
		schema: [r('scale', 'Feature size', 1, 12, 1), r('pebbles', 'Pebbles', 0, 1, 0.01), r('grass', 'Grass', 0, 1, 0.01), r('moisture', 'Moisture', 0, 1, 0.01), c('color', 'Soil'), c('color2', 'Grass')],
		defaults: { scale: 4, pebbles: 0.4, grass: 0.35, moisture: 0.3, color: '#6b5440', color2: '#5a7a34' },
	},
	{
		id: 'sand',
		label: 'Sand',
		schema: [r('scale', 'Ripple count', 2, 24, 1), r('ripples', 'Ripple depth', 0, 1, 0.01), r('variance', 'Colour variance', 0, 1, 0.01), c('color', 'Sand'), c('color2', 'Shade')],
		defaults: { scale: 9, ripples: 0.6, variance: 0.3, color: '#d9c08f', color2: '#b89a68' },
	},
	{
		id: 'metal',
		label: 'Metal plates',
		schema: [r('rows', 'Panels across', 1, 8, 1), r('mortar', 'Seam width', 0.002, 0.05, 0.001), r('rivets', 'Rivets', 0, 1, 1), r('wear', 'Scratches', 0, 1, 0.01), r('rust', 'Rust', 0, 1, 0.01), c('color', 'Metal'), c('color2', 'Rust')],
		defaults: { rows: 2, mortar: 0.008, rivets: 1, wear: 0.45, rust: 0.15, color: '#8e9399', color2: '#8a4a24' },
	},
	{
		id: 'shingles',
		label: 'Roof shingles',
		schema: [r('rows', 'Rows', 3, 24, 1), r('cols', 'Shingles per row', 2, 16, 1), r('bevel', 'Thickness', 0, 1, 0.01), r('variance', 'Colour variance', 0, 1, 0.01), r('wear', 'Weathering', 0, 1, 0.01), c('color', 'Shingle'), c('color2', 'Shadow')],
		defaults: { rows: 10, cols: 6, bevel: 0.6, variance: 0.3, wear: 0.3, color: '#5a3a30', color2: '#2a1d18' },
	},
	{
		id: 'concrete',
		label: 'Concrete',
		schema: [r('scale', 'Feature size', 1, 12, 1), r('pores', 'Pores', 0, 1, 0.01), r('stains', 'Stains', 0, 1, 0.01), r('rows', 'Form lines', 0, 8, 1), c('color', 'Concrete'), c('color2', 'Stain')],
		defaults: { scale: 5, pores: 0.4, stains: 0.35, rows: 0, color: '#a5a39d', color2: '#6f6a60' },
	},
	{
		id: 'fabric',
		label: 'Fabric weave',
		schema: [r('rows', 'Threads', 8, 96, 2), r('bevel', 'Weave depth', 0, 1, 0.01), r('variance', 'Fibre noise', 0, 1, 0.01), c('color', 'Warp'), c('color2', 'Weft')],
		defaults: { rows: 40, bevel: 0.6, variance: 0.3, color: '#3f5a8a', color2: '#2e4570' },
	},
]);

/** The family with this id, or null. */
export function familyById(id) {
	return MATERIAL_FAMILIES.find((f) => f.id === id) || null;
}

function rgb(hex) {
	const col = new THREE.Color(hex);
	return [col.r, col.g, col.b]; // linear
}

function mix3(a, b, t) {
	return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function scale3(a, s) {
	return [a[0] * s, a[1] * s, a[2] * s];
}

/** Periodic Worley over an n x n grid: nearest and second distance plus the cell's id. */
function makeWorley(n, rng, jitter = 1) {
	const pts = new Float32Array(n * n * 2);
	for (let i = 0; i < n * n; i++) {
		pts[i * 2] = 0.5 + (rng.next() - 0.5) * jitter;
		pts[i * 2 + 1] = 0.5 + (rng.next() - 0.5) * jitter;
	}
	return (u, v) => {
		const gx = u * n;
		const gy = v * n;
		const ix = Math.floor(gx);
		const iy = Math.floor(gy);
		let f1 = 9;
		let f2 = 9;
		let id = 0;
		for (let oy = -1; oy <= 1; oy++) {
			for (let ox = -1; ox <= 1; ox++) {
				const cx = ix + ox;
				const cy = iy + oy;
				const wx = ((cx % n) + n) % n;
				const wy = ((cy % n) + n) % n;
				const k = wy * n + wx;
				const dx = cx + pts[k * 2] - gx;
				const dy = cy + pts[k * 2 + 1] - gy;
				const d = Math.hypot(dx, dy);
				if (d < f1) {
					f2 = f1;
					f1 = d;
					id = k;
				} else if (d < f2) f2 = d;
			}
		}
		return [f1, f2, id];
	};
}

const hash1 = (k, s) => {
	let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b) ^ s;
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** Distance to the edge of a running-bond brick cell, with the cell's id. */
function brickCell(u, v, rows, cols, offset = 0.5) {
	const row = Math.floor(v * rows);
	const wrow = ((row % rows) + rows) % rows;
	const sh = (wrow % 2) * offset;
	const x = u * cols + sh;
	const col = Math.floor(x);
	const fx = x - col;
	const fy = v * rows - row;
	const wcol = ((col % cols) + cols) % cols;
	// Edge distance in units of the brick's shorter side.
	const ex = Math.min(fx, 1 - fx) / cols;
	const ey = Math.min(fy, 1 - fy) / rows;
	return { edge: Math.min(ex, ey), id: wrow * 131 + wcol, fx, fy };
}

/**
 * One material as a function: (u, v) → [height, [r, g, b] linear, roughness].
 * It repeats every 1 in u and in v, whatever the parameters: every frequency
 * below is a whole number.
 */
export function materialSampler(familyId, params = {}, seed = 'material') {
	const fam = familyById(familyId);
	if (!fam) throw new RangeError(`Unknown material family: ${familyId}`);
	const p = { ...fam.defaults, ...params };
	const rng = createRng(`${seed}:${fam.id}`);
	const tile = createTileNoise(`${seed}:${fam.id}`);
	const col = rgb(p.color);
	const col2 = rgb(p.color2);
	const fbm = (u, v, f, o = 4) => tileFbm(tile, u, v, f, f, o);
	const worley = fam.id === 'cobble' ? makeWorley(Math.round(p.rows), rng, 0.85) : fam.id === 'stone' ? makeWorley(Math.max(2, Math.round(p.scale * 1.5)), rng, 1) : null;

	return (u, v) => {
		let h = 0.5;
		let a = col;
		let rough = 0.8;
		switch (fam.id) {
			case 'bricks':
			case 'tiles': {
				const isTile = fam.id === 'tiles';
				const rows = Math.round(p.rows);
				const cell = brickCell(u, v, rows, isTile ? rows : Math.round(p.cols), isTile ? 0 : 0.5);
				const m = p.mortar / 2;
				const bevel = Math.max(1e-4, p.bevel / Math.max(rows, 1));
				const inBrick = smoothstep(m, m + bevel * 0.5 + 0.0015, cell.edge);
				const tone = (hash1(cell.id, 7) - 0.5) * p.variance;
				const n = fbm(u, v, 16, 3);
				const chip = p.wear * smoothstep(0.62, 0.8, fbm(u + 0.37, v, 8, 4)) * smoothstep(m + bevel * 3, m, cell.edge - 0.002);
				h = inBrick * (0.75 + n * 0.12) - chip * 0.3 + 0.1;
				const brick = scale3(mix3(col, col2, isTile ? 0 : Math.max(0, tone) * 0.4), 1 + tone * 0.8 + (n - 0.5) * 0.25);
				const grout = scale3(col2, 0.85 + fbm(u, v, 32, 2) * 0.3);
				a = mix3(grout, brick, inBrick * (1 - chip * 0.6));
				rough = isTile ? lerp(0.95, lerp(0.75, 0.12, p.gloss), inBrick) : lerp(0.95, 0.82, inBrick);
				break;
			}
			case 'planks': {
				const rows = Math.round(p.rows);
				const lengths = Math.max(1, Math.round(p.cols));
				const cell = brickCell(v, u, rows, lengths, 0.37);
				const gap = smoothstep(p.mortar / 2, p.mortar / 2 + 0.003, cell.edge);
				const rnd = hash1(cell.id, 3);
				const grainU = u + rnd * 13.7;
				const rings = Math.sin((tileFbm(tile, grainU, v + rnd, 2, 1, 3) * 18 + v * 2 * Math.round(rows * 1.5)) * Math.PI);
				const fine = fbm(u, v, 64, 3);
				const g = smoothstep(0.2, 1, rings * 0.5 + 0.5) * p.grain;
				h = gap * (0.7 + fine * 0.08 - g * 0.06) + 0.05;
				a = scale3(mix3(col, col2, g * 0.75 + (fine - 0.5) * 0.2), 1 + (rnd - 0.5) * p.variance);
				a = mix3(scale3(col2, 0.4), a, gap);
				rough = lerp(0.9, 0.55 + p.wear * 0.3 + (1 - fine) * 0.1, gap);
				break;
			}
			case 'cobble': {
				const [f1, f2, id] = worley(u, v);
				const edge = f2 - f1;
				const inStone = smoothstep(p.mortar * 0.5, p.mortar * 0.5 + 0.12 * p.bevel + 0.01, edge);
				const dome = Math.pow(clamp(edge * 1.8, 0, 1), lerp(1, 0.35, p.bevel));
				const n = fbm(u, v, 24, 3);
				const moss = p.wear * smoothstep(0.55, 0.75, fbm(u + 0.6, v, 6, 4)) * (1 - inStone * 0.85);
				h = inStone * (0.45 + dome * 0.45 + n * 0.08);
				const tone = (hash1(id, 11) - 0.5) * p.variance;
				a = mix3(scale3(col2, 0.8 + n * 0.3), scale3(col, 1 + tone + (n - 0.5) * 0.2), inStone);
				a = mix3(a, [0.12, 0.2, 0.05], moss);
				rough = lerp(0.95, 0.7, inStone);
				break;
			}
			case 'stone': {
				const [f1, f2] = worley(u, v);
				const ridge = 1 - Math.abs(fbm(u, v, p.scale, 5) * 2 - 1);
				const crack = p.cracks * (1 - smoothstep(0, 0.05, f2 - f1));
				const strata = p.strata * Math.sin((v * 6 + fbm(u, v, 2, 3) * 2) * Math.PI * 2) * 0.5;
				const n = fbm(u, v, p.scale * 4, 4);
				h = ridge * 0.6 + n * 0.3 + strata * 0.1 - crack * 0.4 + 0.1;
				a = scale3(mix3(col, col2, clamp(n + (strata + 0.5) * 0.3 - 0.3, 0, 1) * p.variance), 0.75 + h * 0.5);
				a = mix3(a, scale3(col2, 0.35), crack);
				rough = 0.85 + (1 - n) * 0.1;
				break;
			}
			case 'ground': {
				const n = fbm(u, v, p.scale, 5);
				const fine = fbm(u, v, p.scale * 8, 3);
				const pw = p.pebbles > 0 ? makePebbles(u, v, tile) : 0;
				const pebble = p.pebbles * pw;
				const grass = p.grass * smoothstep(0.45, 0.7, fbm(u + 0.4, v, p.scale * 0.8, 4) + (fine - 0.5) * 0.4);
				h = n * 0.5 + fine * 0.2 + pebble * 0.35 + grass * 0.15;
				const wet = p.moisture * smoothstep(0.55, 0.35, n);
				a = scale3(col, (0.75 + n * 0.45) * (1 - wet * 0.35));
				a = mix3(a, [0.4, 0.38, 0.34], pebble);
				a = mix3(a, scale3(col2, 0.8 + fine * 0.4), grass);
				rough = lerp(0.95, 0.55, wet) - pebble * 0.1;
				break;
			}
			case 'sand': {
				const warp = fbm(u, v, 3, 3) * 0.6;
				const rip = Math.sin((v * Math.round(p.scale) + warp * 2 + fbm(u, v, 6, 2) * 0.3) * Math.PI * 2);
				const grain = tile(u * 256, v * 256, 256, 256);
				h = 0.5 + rip * 0.25 * p.ripples + grain * 0.05;
				a = scale3(mix3(col, col2, clamp(0.5 - rip * 0.3 * p.ripples + (fbm(u, v, 4, 3) - 0.5) * p.variance, 0, 1)), 0.92 + grain * 0.15);
				rough = 0.9;
				break;
			}
			case 'metal': {
				const rows = Math.round(p.rows);
				const cell = brickCell(u, v, rows, rows, 0);
				const seam = smoothstep(p.mortar / 2, p.mortar / 2 + 0.002, cell.edge);
				let rivet = 0;
				if (p.rivets >= 1) {
					// Rivets every 1/8 of the panel, inset from each edge.
					const inset = 0.06;
					const ex = Math.min(Math.abs(cell.fx - inset), Math.abs(cell.fx - (1 - inset)));
					const ey = Math.min(Math.abs(cell.fy - inset), Math.abs(cell.fy - (1 - inset)));
					const alongY = Math.abs(((cell.fy * 8) % 1) - 0.5) / 8;
					const alongX = Math.abs(((cell.fx * 8) % 1) - 0.5) / 8;
					const d = Math.min(Math.hypot(ex, alongY), Math.hypot(ey, alongX));
					rivet = smoothstep(0.02, 0.011, d);
				}
				const scratch = p.wear * smoothstep(0.8, 0.95, Math.abs(Math.sin(fbm(u, v, 3, 2) * 40 + u * 128 * Math.PI)) * fbm(u, v, 12, 3));
				const rust = p.rust * smoothstep(0.55, 0.8, fbm(u + 0.2, v, 5, 5) + (1 - seam) * 0.4);
				h = seam * 0.7 + rivet * 0.25 - scratch * 0.04 + rust * 0.05;
				a = mix3(scale3(col, 0.95 + fbm(u, v, 40, 2) * 0.1 + scratch * 0.3), scale3(col2, 0.7 + fbm(u, v, 30, 3) * 0.5), rust);
				a = mix3(scale3(col, 0.3), a, seam);
				rough = lerp(0.35, 0.9, rust) - scratch * 0.15;
				break;
			}
			case 'shingles': {
				const rows = Math.round(p.rows);
				const cell = brickCell(u, v, rows, Math.round(p.cols), 0.5);
				const along = 1 - cell.fy; // 0 at the exposed lower edge
				const gapX = smoothstep(0, 0.04, Math.min(cell.fx, 1 - cell.fx));
				const lip = smoothstep(0, 0.12, cell.fy);
				h = (0.35 + along * 0.5 * p.bevel) * gapX * lip + 0.05;
				const tone = (hash1(cell.id, 5) - 0.5) * p.variance;
				const n = fbm(u, v, 24, 3);
				a = scale3(mix3(col, col2, (1 - lip) * 0.8), (1 + tone) * (0.85 + n * 0.3) * (1 - p.wear * 0.25 * smoothstep(0.5, 0.8, fbm(u, v, 6, 4))));
				a = mix3(scale3(col2, 0.6), a, gapX);
				rough = 0.88;
				break;
			}
			case 'concrete': {
				const n = fbm(u, v, p.scale, 5);
				const pore = p.pores * smoothstep(0.82, 0.92, tile(u * 96, v * 96, 96, 96));
				const stain = p.stains * smoothstep(0.5, 0.8, tileFbm(tile, u + 0.3, v, 3, 2, 5));
				const rows = Math.round(p.rows);
				// 1 on a form line, 0 away from it.
				const line = Math.abs(v * rows - Math.round(v * rows)) / rows;
				const form = rows > 0 ? 1 - smoothstep(0, 0.006, line) : 0;
				h = 0.6 + n * 0.15 - pore * 0.3 - form * 0.2;
				a = scale3(mix3(col, col2, stain), 0.9 + n * 0.2 - pore * 0.4);
				rough = 0.9 - stain * 0.1;
				break;
			}
			case 'fabric': {
				// An odd thread count would break the over-under pattern at the seam.
				const t = 2 * Math.round(p.rows / 2);
				const gu = u * t;
				const gv = v * t;
				const over = (Math.floor(gu) + Math.floor(gv)) % 2 === 0;
				const fu = gu - Math.floor(gu);
				const fv = gv - Math.floor(gv);
				const warp = Math.sin(fu * Math.PI);
				const weft = Math.sin(fv * Math.PI);
				const fibre = fbm(u, v, t * 2, 2);
				h = (over ? warp * 0.6 + weft * 0.4 : weft * 0.6 + warp * 0.4) * p.bevel + fibre * p.variance * 0.2;
				a = scale3(over ? col : col2, 0.8 + h * 0.3 + (fibre - 0.5) * p.variance * 0.3);
				rough = 0.95;
				break;
			}
		}
		return [h, a, clamp(rough, 0.04, 1)];
	};
}

/**
 * Generates one material. Returns RGBA byte arrays (rows top-down) for
 * albedo (sRGB), normal, roughness, ambient occlusion and height.
 */
export function generatePbr(familyId, params, seed = 'material', size = 512) {
	checkSize(size);
	const sample = materialSampler(familyId, params, seed);
	const H = new Float32Array(size * size);
	const A = new Float32Array(size * size * 3);
	const R = new Float32Array(size * size);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			const [h, a, rough] = sample(x / size, y / size);
			H[i] = h;
			A.set(a, i * 3);
			R[i] = rough;
		}
	}
	return finishMaps(H, A, R, size, familyId === 'fabric' || familyId === 'sand' ? 2 : 4);
}

/** Texture sizes outside this range are a mistake, or would fill memory. */
function checkSize(size) {
	if (!Number.isInteger(size) || size < 4 || size > 4096) throw new RangeError('size must be a whole number from 4 to 4096.');
}

// Small pebbles: periodic cells, one pebble per cell, scattered sizes.
function makePebbles(u, v, tile) {
	const n = 24;
	const gx = u * n;
	const gy = v * n;
	const ix = Math.floor(gx);
	const iy = Math.floor(gy);
	const k = (((iy % n) + n) % n) * n + (((ix % n) + n) % n);
	if (hash1(k, 19) > 0.45) return 0;
	const cx = ix + 0.3 + hash1(k, 23) * 0.4;
	const cy = iy + 0.3 + hash1(k, 29) * 0.4;
	const rad = 0.18 + hash1(k, 31) * 0.22;
	const d = Math.hypot(gx - cx, (gy - cy) * 1.2) / rad;
	return d < 1 ? Math.sqrt(1 - d * d) * (0.85 + tile(gx * 4, gy * 4, n * 4, n * 4) * 0.3) : 0;
}

/** Height, linear albedo and roughness → the byte maps every exporter expects. */
export function finishMaps(H, A, R, size, normalStrength = 4) {
	const n = size * size;
	const albedo = new Uint8ClampedArray(n * 4);
	const normal = new Uint8ClampedArray(n * 4);
	const rough = new Uint8ClampedArray(n * 4);
	const ao = new Uint8ClampedArray(n * 4);
	const height = new Uint8ClampedArray(n * 4);
	let hmin = Infinity;
	let hmax = -Infinity;
	for (let i = 0; i < n; i++) {
		if (H[i] < hmin) hmin = H[i];
		if (H[i] > hmax) hmax = H[i];
	}
	const span = Math.max(1e-6, hmax - hmin);
	const h = (x, y) => (H[((y + size) % size) * size + ((x + size) % size)] - hmin) / span;
	// Cavity AO: how far each texel sits below the average of its wider neighbourhood.
	const blur = boxBlurWrap(H, size, Math.max(2, Math.round(size / 64)));
	const k = normalStrength * (size / 512);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			const o = i * 4;
			const dx = h(x + 1, y) - h(x - 1, y);
			const dy = h(x, y + 1) - h(x, y - 1);
			let nx = -dx * k;
			let ny = dy * k;
			const len = Math.hypot(nx, ny, 1);
			nx /= len;
			ny /= len;
			normal[o] = (nx * 0.5 + 0.5) * 255;
			normal[o + 1] = (ny * 0.5 + 0.5) * 255;
			normal[o + 2] = (0.5 / len + 0.5) * 255;
			normal[o + 3] = 255;
			for (let c3 = 0; c3 < 3; c3++) {
				const lin = clamp(A[i * 3 + c3], 0, 1);
				albedo[o + c3] = (lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055) * 255;
			}
			albedo[o + 3] = 255;
			const rv = R[i] * 255;
			rough[o] = rough[o + 1] = rough[o + 2] = rv;
			rough[o + 3] = 255;
			const cav = clamp(1 - ((blur[i] - H[i]) / span) * 3, 0.25, 1);
			ao[o] = ao[o + 1] = ao[o + 2] = cav * 255;
			ao[o + 3] = 255;
			const hv = ((H[i] - hmin) / span) * 255;
			height[o] = height[o + 1] = height[o + 2] = hv;
			height[o + 3] = 255;
		}
	}
	return { size, albedo, normal, roughness: rough, ao, height };
}

function boxBlurWrap(src, size, radius) {
	const tmp = new Float32Array(src.length);
	const out = new Float32Array(src.length);
	const w = radius * 2 + 1;
	for (let y = 0; y < size; y++) {
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += src[y * size + ((k + size) % size)];
		for (let x = 0; x < size; x++) {
			tmp[y * size + x] = sum / w;
			sum += src[y * size + ((x + radius + 1) % size)] - src[y * size + ((x - radius + size) % size)];
		}
	}
	for (let x = 0; x < size; x++) {
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += tmp[((k + size) % size) * size + x];
		for (let y = 0; y < size; y++) {
			out[y * size + x] = sum / w;
			sum += tmp[((y + radius + 1) % size) * size + x] - tmp[((y - radius + size) % size) * size + x];
		}
	}
	return out;
}

/**
 * Makes a photo tile: crop the centre square, blend each edge with a copy
 * shifted by half a tile, then derive height from luminance and roughness
 * from inverted, contrast-stretched luminance.
 */
export function seamlessFromPixels(rgba, w, h, { size = 512, blend = 0.18, roughness = 0.8, depth = 0.6 } = {}) {
	checkSize(size);
	if (size % 2) throw new RangeError('size must be even.');
	if (!(w > 0 && h > 0) || rgba.length < w * h * 4) throw new RangeError('rgba must hold w * h RGBA pixels.');
	const side = Math.min(w, h);
	const ox = Math.floor((w - side) / 2);
	const oy = Math.floor((h - side) / 2);
	const sample = (sx, sy, c3) => {
		const x0 = Math.min(w - 1, Math.floor(ox + (sx / size) * side));
		const y0 = Math.min(h - 1, Math.floor(oy + (sy / size) * side));
		return rgba[(y0 * w + x0) * 4 + c3] / 255;
	};
	const A = new Float32Array(size * size * 3);
	const H = new Float32Array(size * size);
	const R = new Float32Array(size * size);
	const bw = Math.max(1, Math.round(size * blend));
	const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
	const lumW = [0.2126, 0.7152, 0.0722];
	let lmin = Infinity;
	let lmax = -Infinity;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			// The copy shifted by half a tile is used fully at each edge and
			// fades out over the blend band. Its own seam sits in the middle,
			// where it has no weight, so the result wraps cleanly.
			const wx = 1 - smoothstep(0, bw, Math.min(x, size - 1 - x));
			const wy = 1 - smoothstep(0, bw, Math.min(y, size - 1 - y));
			const xs = (x + size / 2) % size;
			const ys = (y + size / 2) % size;
			const i = y * size + x;
			let lum = 0;
			for (let c3 = 0; c3 < 3; c3++) {
				const v = lerp(lerp(sample(x, y, c3), sample(xs, y, c3), wx), lerp(sample(x, ys, c3), sample(xs, ys, c3), wx), wy);
				A[i * 3 + c3] = toLin(v);
				lum += v * lumW[c3];
			}
			H[i] = lum;
			if (lum < lmin) lmin = lum;
			if (lum > lmax) lmax = lum;
		}
	}
	const span = Math.max(1e-6, lmax - lmin);
	for (let i = 0; i < H.length; i++) {
		const t = (H[i] - lmin) / span;
		R[i] = clamp(roughness + (0.5 - t) * 0.3, 0.05, 1);
		H[i] = t * depth;
	}
	return finishMaps(H, A, R, size, 3 * depth + 0.5);
}

function dataTex(bytes, size, srgb, repeat = true) {
	// Rows are top-down; flip into GL order once here.
	const flipped = new Uint8Array(bytes.length);
	const row = size * 4;
	for (let y = 0; y < size; y++) flipped.set(bytes.subarray(y * row, y * row + row), (size - 1 - y) * row);
	const t = new THREE.DataTexture(flipped, size, size, THREE.RGBAFormat);
	t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.anisotropy = 8;
	t.needsUpdate = true;
	return t;
}

/** A MeshStandardMaterial from generated maps. `tiling` repeats per UV unit. */
export function pbrMaterial(maps, { tiling = 1, metalness = 0, name = 'material' } = {}) {
	const m = new THREE.MeshStandardMaterial({
		map: dataTex(maps.albedo, maps.size, true),
		normalMap: dataTex(maps.normal, maps.size, false),
		roughnessMap: dataTex(maps.roughness, maps.size, false),
		aoMap: dataTex(maps.ao, maps.size, false),
		roughness: 1,
		metalness,
	});
	for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap]) t.repeat.set(tiling, tiling);
	m.name = name;
	return m;
}

export function disposePbrMaterial(m) {
	for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap']) m[k]?.dispose();
	m.dispose();
}

/** One generated map as PNG bytes. */
export function mapToPng(bytes, size) {
	// Unlike WebGL pixels, generated maps have their top row first.
	const canvas = makeCanvas(size, size);
	const ctx = canvas.getContext('2d');
	const img = ctx.createImageData(size, size);
	img.data.set(bytes);
	ctx.putImageData(img, 0, 0);
	return canvasToPng(canvas);
}
