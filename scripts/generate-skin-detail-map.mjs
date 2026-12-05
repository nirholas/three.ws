#!/usr/bin/env node
/**
 * Generates the tiling skin micro-detail map used by src/shared/realism/skin-detail.js.
 *
 * Output: src/shared/realism/assets/skin-micro-detail.webp (512x512, near-lossless).
 *   R, G  tangent-space normal X and Y, (n * 0.5 + 0.5). Z is rebuilt in the shader.
 *   B     cavity, 1 = open skin, 0 = bottom of a pore or crease.
 *
 * The height field is procedural and seamless: periodic Worley (cellular)
 * noise gives the pores (64 cells per tile, so a cell is 8 px) and the fine
 * wrinkle network (the F2-F1 cell borders of a coarser 14 cell Worley grid),
 * plus a little periodic value-noise fBm for micro roughness. Everything is
 * seeded (mulberry32), so the same script always writes the same bytes. No
 * external texture is used, so there is no licence to carry.
 *
 *   node scripts/generate-skin-detail-map.mjs            write the file
 *   node scripts/generate-skin-detail-map.mjs --check    exit 1 if the committed file differs
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SIZE = 512;
export const PORE_CELLS = 64;
export const WRINKLE_CELLS = 14;
const SEED = 0x7e57a11;

export const OUTPUT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	'../src/shared/realism/assets/skin-micro-detail.webp',
);

function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const smoothstep = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** Jittered feature points on an n x n periodic grid: [x, y, radius, depth, present]. */
function featurePoints(n, rand) {
	const pts = new Float32Array(n * n * 5);
	for (let i = 0; i < n * n; i++) {
		pts[i * 5] = rand();
		pts[i * 5 + 1] = rand();
		pts[i * 5 + 2] = 0.16 + rand() * 0.16;
		pts[i * 5 + 3] = 0.45 + rand() * 0.55;
		pts[i * 5 + 4] = rand() < 0.78 ? 1 : 0;
	}
	return pts;
}

/** Periodic value noise on an n x n lattice, smooth interpolation. */
function valueNoiseLattice(n, rand) {
	const v = new Float32Array(n * n);
	for (let i = 0; i < v.length; i++) v[i] = rand();
	return (u, w) => {
		const x = u * n;
		const y = w * n;
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const fx = x - x0;
		const fy = y - y0;
		const sx = fx * fx * (3 - 2 * fx);
		const sy = fy * fy * (3 - 2 * fy);
		const at = (i, j) => v[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
		const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
		const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
		return a + (b - a) * sy;
	};
}

/** The height field in [-1, 0.2]: pores and wrinkle valleys are negative. */
export function buildHeight(size = SIZE) {
	const rand = mulberry32(SEED);
	const pores = featurePoints(PORE_CELLS, rand);
	const wrinkles = featurePoints(WRINKLE_CELLS, rand);
	const fbmA = valueNoiseLattice(32, rand);
	const fbmB = valueNoiseLattice(96, rand);
	const h = new Float32Array(size * size);

	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			const u = (px + 0.5) / size;
			const w = (py + 0.5) / size;

			let pore = 0;
			{
				const gx = u * PORE_CELLS;
				const gy = w * PORE_CELLS;
				const cx = Math.floor(gx);
				const cy = Math.floor(gy);
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const ix = cx + dx;
						const iy = cy + dy;
						const k = ((((iy % PORE_CELLS) + PORE_CELLS) % PORE_CELLS) * PORE_CELLS + (((ix % PORE_CELLS) + PORE_CELLS) % PORE_CELLS)) * 5;
						if (!pores[k + 4]) continue;
						const ddx = ix + pores[k] - gx;
						const ddy = iy + pores[k + 1] - gy;
						const r = pores[k + 2];
						pore += pores[k + 3] * Math.exp(-(ddx * ddx + ddy * ddy) / (r * r));
					}
				}
			}

			let f1 = 9;
			let f2 = 9;
			{
				const gx = u * WRINKLE_CELLS;
				const gy = w * WRINKLE_CELLS;
				const cx = Math.floor(gx);
				const cy = Math.floor(gy);
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const ix = cx + dx;
						const iy = cy + dy;
						const k = ((((iy % WRINKLE_CELLS) + WRINKLE_CELLS) % WRINKLE_CELLS) * WRINKLE_CELLS + (((ix % WRINKLE_CELLS) + WRINKLE_CELLS) % WRINKLE_CELLS)) * 5;
						const ddx = ix + wrinkles[k] - gx;
						const ddy = iy + wrinkles[k + 1] - gy;
						const d = Math.hypot(ddx, ddy);
						if (d < f1) {
							f2 = f1;
							f1 = d;
						} else if (d < f2) f2 = d;
					}
				}
			}
			const crease = 1 - smoothstep(0, 0.14, f2 - f1);
			const fbm = (fbmA(u, w) - 0.5) * 0.18 + (fbmB(u, w) - 0.5) * 0.12;

			h[py * size + px] = -Math.min(1, pore) * 0.8 - crease * 0.3 + fbm;
		}
	}
	return h;
}

/** Height field -> RGB bytes (normal XY and cavity), periodic central differences. */
export function heightToRGB(h, size = SIZE, bump = 5) {
	const out = Buffer.alloc(size * size * 3);
	const at = (x, y) => h[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * bump;
			const dy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * bump;
			const inv = 1 / Math.hypot(dx, dy, 1);
			const nx = -dx * inv;
			// glTF tangent space has +Y up in the texture, image rows run down: flip Y.
			const ny = dy * inv;
			const cav = 1 - smoothstep(0, 0.85, -h[y * size + x]) * 0.92;
			const o = (y * size + x) * 3;
			out[o] = Math.round((nx * 0.5 + 0.5) * 255);
			out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
			out[o + 2] = Math.round(cav * 255);
		}
	}
	return out;
}

export async function renderMap() {
	const { default: sharp } = await import('sharp');
	const rgb = heightToRGB(buildHeight());
	return sharp(rgb, { raw: { width: SIZE, height: SIZE, channels: 3 } })
		.webp({ nearLossless: true, quality: 55, effort: 6 })
		.toBuffer();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const bytes = await renderMap();
	if (process.argv.includes('--check')) {
		const same = existsSync(OUTPUT) && readFileSync(OUTPUT).equals(bytes);
		console.log(same ? 'skin-micro-detail.webp is up to date' : 'skin-micro-detail.webp differs from the generator output');
		process.exit(same ? 0 : 1);
	}
	mkdirSync(dirname(OUTPUT), { recursive: true });
	writeFileSync(OUTPUT, bytes);
	console.log(`wrote ${OUTPUT} (${bytes.length} bytes)`);
}
