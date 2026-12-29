// Seeded noise: 3D gradient noise for growth wobble and terrain, and a
// periodic 2D value noise for textures that must tile without seams.

import { hashSeed } from './rng.js';

function permutation(seed) {
	const p = new Uint8Array(512);
	const base = new Uint8Array(256);
	for (let i = 0; i < 256; i++) base[i] = i;
	let s = hashSeed(seed) || 1;
	for (let i = 255; i > 0; i--) {
		s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39;
		s >>>= 0;
		const j = s % (i + 1);
		const t = base[i];
		base[i] = base[j];
		base[j] = t;
	}
	for (let i = 0; i < 512; i++) p[i] = base[i & 255];
	return p;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Gradient directions: the twelve cube edges, four of them repeated to fill 16.
// prettier-ignore
const GRADIENTS = new Int8Array([
	1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
	1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
	0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
	1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
]);

const mix = (a, b, t) => a + t * (b - a);

/**
 * 3D gradient noise, output roughly in [-1, 1]. The algorithm is Ken Perlin's
 * improved noise (SIGGRAPH 2002): https://mrl.cs.nyu.edu/~perlin/noise/
 */
export function createNoise3(seed) {
	const perm = permutation(seed);
	return function noise3(x, y, z) {
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const z0 = Math.floor(z);
		const fx = x - x0;
		const fy = y - y0;
		const fz = z - z0;
		// Dot product of the offset from one cell corner with that corner's gradient.
		const corner = (i, j, k) => {
			const g = (perm[perm[perm[(x0 & 255) + i] + (y0 & 255) + j] + (z0 & 255) + k] & 15) * 3;
			return GRADIENTS[g] * (fx - i) + GRADIENTS[g + 1] * (fy - j) + GRADIENTS[g + 2] * (fz - k);
		};
		const u = fade(fx);
		const v = fade(fy);
		const edge = (j, k) => mix(corner(0, j, k), corner(1, j, k), u);
		const face = (k) => mix(edge(0, k), edge(1, k), v);
		return mix(face(0), face(1), fade(fz));
	};
}

/** Fractal sum of noise3 octaves, normalised to roughly [-1, 1]. */
export function fbm3(noise3, x, y, z, octaves = 4, lacunarity = 2, gain = 0.5) {
	let amp = 1;
	let freq = 1;
	let sum = 0;
	let norm = 0;
	for (let o = 0; o < octaves; o++) {
		sum += amp * noise3(x * freq, y * freq, z * freq);
		norm += amp;
		amp *= gain;
		freq *= lacunarity;
	}
	return sum / norm;
}

/**
 * Periodic 2D value noise: tile(x + px, y, px, py) equals tile(x, y, px, py),
 * and the same for py. The periods must be whole numbers.
 */
export function createTileNoise(seed) {
	const s = hashSeed(seed);
	const hash = (ix, iy) => {
		let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + s;
		h = Math.imul(h ^ (h >>> 13), 1274126177);
		return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
	};
	return function tile(x, y, px, py) {
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const fx = fade(x - x0);
		const fy = fade(y - y0);
		const wrap = (v, p) => ((v % p) + p) % p;
		const a = hash(wrap(x0, px), wrap(y0, py));
		const b = hash(wrap(x0 + 1, px), wrap(y0, py));
		const c = hash(wrap(x0, px), wrap(y0 + 1, py));
		const d = hash(wrap(x0 + 1, px), wrap(y0 + 1, py));
		return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
	};
}

/**
 * Fractal sum of tile noise in [0, 1] that repeats every 1 in u and v. The
 * base frequencies are rounded, because only whole numbers of cells tile.
 */
export function tileFbm(tile, u, v, baseX, baseY, octaves = 4) {
	let amp = 0.5;
	let sum = 0;
	let norm = 0;
	let px = Math.max(1, Math.round(baseX));
	let py = Math.max(1, Math.round(baseY));
	for (let o = 0; o < octaves; o++) {
		sum += amp * tile(u * px, v * py, px, py);
		norm += amp;
		amp *= 0.5;
		px *= 2;
		py *= 2;
	}
	return sum / norm;
}
