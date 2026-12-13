// Noise for Foliage Studio: a seeded 3D gradient noise for growth wobble and
// terrain, and a periodic 2D value noise for bark and ground textures that
// must tile without seams.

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

function grad3(h, x, y, z) {
	const u = h < 8 ? x : y;
	const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
	return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** Classic improved Perlin noise in 3D, output roughly in [-1, 1]. */
export function createNoise3(seed) {
	const p = permutation(seed);
	return function noise3(x, y, z) {
		const X = Math.floor(x) & 255;
		const Y = Math.floor(y) & 255;
		const Z = Math.floor(z) & 255;
		x -= Math.floor(x);
		y -= Math.floor(y);
		z -= Math.floor(z);
		const u = fade(x);
		const v = fade(y);
		const w = fade(z);
		const A = p[X] + Y;
		const AA = p[A] + Z;
		const AB = p[A + 1] + Z;
		const B = p[X + 1] + Y;
		const BA = p[B] + Z;
		const BB = p[B + 1] + Z;
		const l = (a, b, t) => a + t * (b - a);
		return l(
			l(l(grad3(p[AA] & 15, x, y, z), grad3(p[BA] & 15, x - 1, y, z), u), l(grad3(p[AB] & 15, x, y - 1, z), grad3(p[BB] & 15, x - 1, y - 1, z), u), v),
			l(
				l(grad3(p[AA + 1] & 15, x, y, z - 1), grad3(p[BA + 1] & 15, x - 1, y, z - 1), u),
				l(grad3(p[AB + 1] & 15, x, y - 1, z - 1), grad3(p[BB + 1] & 15, x - 1, y - 1, z - 1), u),
				v,
			),
			w,
		);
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
 * Periodic 2D value noise: noise(x + period, y) === noise(x, y). Lattice
 * values come from a hash, so a texture built on it tiles exactly.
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

/** Tileable fBm in [0, 1] over a unit square sampled at (u, v) in [0, 1). */
export function tileFbm(tile, u, v, baseX, baseY, octaves = 4) {
	let amp = 0.5;
	let sum = 0;
	let norm = 0;
	let px = baseX;
	let py = baseY;
	for (let o = 0; o < octaves; o++) {
		sum += amp * tile(u * px, v * py, px, py);
		norm += amp;
		amp *= 0.5;
		px *= 2;
		py *= 2;
	}
	return sum / norm;
}
