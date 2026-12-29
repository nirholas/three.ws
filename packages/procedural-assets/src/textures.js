// Procedural textures: leaf, petal, frond and grass cards with matching normal
// maps, and tileable bark. The cards are painted on a 2D canvas, so they need
// a browser; bark is computed and works anywhere. Transparent texels next to
// a leaf get its colour, so filtering does not darken the edges.

import * as THREE from 'three';
import { createRng, clamp } from './rng.js';
import { leafOutline, veinStyle } from './leaf-shapes.js';
import { createTileNoise, tileFbm } from './noise.js';

/** A 2D canvas: an OffscreenCanvas in a worker, a normal one on a page. */
export function makeCanvas(w, h) {
	if (typeof document === 'undefined') {
		if (typeof OffscreenCanvas === 'undefined') throw new Error('Painting this texture needs a browser canvas.');
		return new OffscreenCanvas(w, h);
	}
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	return c;
}

/** Bottom-up RGBA bytes (the order WebGL reads and uploads) as an upright canvas. */
export function pixelsToCanvas(pixels, width, height) {
	const canvas = makeCanvas(width, height);
	const ctx = canvas.getContext('2d');
	const img = ctx.createImageData(width, height);
	const row = width * 4;
	for (let y = 0; y < height; y++) img.data.set(pixels.subarray(y * row, y * row + row), (height - 1 - y) * row);
	ctx.putImageData(img, 0, 0);
	return canvas;
}

/** A canvas encoded as PNG bytes. */
export async function canvasToPng(canvas) {
	const blob = canvas.convertToBlob
		? await canvas.convertToBlob({ type: 'image/png' })
		: await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode a texture.'))), 'image/png'));
	return new Uint8Array(await blob.arrayBuffer());
}

// ── Colour helpers ────────────────────────────────────────────────────────────

/** HSL of the colour as written, for painting on a canvas (which works in sRGB). */
export function hexToHsl(hex) {
	const c = new THREE.Color(hex);
	const hsl = { h: 0, s: 0, l: 0 };
	c.getHSL(hsl, THREE.SRGBColorSpace);
	return hsl;
}

function hsl(h, s, l, a = 1) {
	const hh = (((h % 1) + 1) % 1) * 360;
	return `hsla(${hh.toFixed(1)},${(clamp(s, 0, 1) * 100).toFixed(1)}%,${(clamp(l, 0, 1) * 100).toFixed(1)}%,${a})`;
}

/**
 * The colour one leaf gets for a season. Autumn picks per leaf from the
 * species' fall palette, so one card mixes yellows, oranges and reds the way
 * a real canopy does.
 */
export function seasonalLeafHsl(base, season, rng, autumn = ['#d9a21b', '#d4661c', '#a8321e']) {
	const b = hexToHsl(base);
	if (season === 'spring') return { h: b.h + 0.03, s: b.s * 0.95, l: Math.min(0.62, b.l * 1.25) };
	if (season === 'autumn') {
		const pick = hexToHsl(rng.pick(autumn));
		// A few leaves hang on to some green late into the season.
		if (rng.chance(0.12)) return { h: (pick.h + b.h) / 2, s: pick.s * 0.8, l: pick.l };
		return pick;
	}
	if (season === 'winter') return { h: b.h - 0.02, s: b.s * 0.55, l: b.l * 0.8 };
	return b;
}

// ── Height to normal ──────────────────────────────────────────────────────────

/** RGBA bytes, width and height of a canvas or of { data, width, height }. */
function readPixels(source) {
	if (typeof source.getContext !== 'function') return source;
	const { width, height } = source;
	const { data } = source.getContext('2d').getImageData(0, 0, width, height);
	return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height };
}

/**
 * Sobel normal map from the red channel of a height canvas or of
 * { data, width, height }. `wrap` samples across the edges, for tiles.
 */
export function heightToNormal(source, strength = 2, wrap = false) {
	const { data: src, width: w, height: h } = readPixels(source);
	const out = new Uint8Array(w * h * 4);
	const H = (x, y) => {
		if (wrap) {
			x = (x + w) % w;
			y = (y + h) % h;
		} else {
			x = x < 0 ? 0 : x >= w ? w - 1 : x;
			y = y < 0 ? 0 : y >= h ? h - 1 : y;
		}
		return src[(y * w + x) * 4] / 255;
	};
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const dx = H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x - 1, y) - H(x - 1, y + 1);
			const dy = H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x, y - 1) - H(x + 1, y - 1);
			let nx = -dx * strength;
			let ny = dy * strength; // canvas y runs down, texture v runs up
			let nz = 1;
			const len = Math.hypot(nx, ny, nz);
			nx /= len;
			ny /= len;
			nz /= len;
			const i = (y * w + x) * 4;
			out[i] = (nx * 0.5 + 0.5) * 255;
			out[i + 1] = (ny * 0.5 + 0.5) * 255;
			out[i + 2] = (nz * 0.5 + 0.5) * 255;
			out[i + 3] = 255;
		}
	}
	return { data: out, width: w, height: h };
}

/**
 * Gives transparent texels the colour of the nearest opaque ones, or their
 * average further away, so that mipmaps do not mix black into the leaves.
 */
export function dilateRgba(data, w, h, passes = 6) {
	const filled = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) filled[i] = data[i * 4 + 3] > 8 ? 1 : 0;
	for (let p = 0; p < passes; p++) {
		const next = filled.slice();
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const i = y * w + x;
				if (filled[i]) continue;
				let r = 0;
				let g = 0;
				let b = 0;
				let n = 0;
				for (let oy = -1; oy <= 1; oy++) {
					const yy = y + oy;
					if (yy < 0 || yy >= h) continue;
					for (let ox = -1; ox <= 1; ox++) {
						const xx = x + ox;
						if (xx < 0 || xx >= w) continue;
						const j = yy * w + xx;
						if (!filled[j]) continue;
						r += data[j * 4];
						g += data[j * 4 + 1];
						b += data[j * 4 + 2];
						n++;
					}
				}
				if (n) {
					data[i * 4] = r / n;
					data[i * 4 + 1] = g / n;
					data[i * 4 + 2] = b / n;
					next[i] = 1;
				}
			}
		}
		filled.set(next);
	}
	const mean = [0, 0, 0];
	let n = 0;
	for (let i = 0; i < data.length; i += 4) {
		if (!filled[i / 4]) continue;
		for (let k = 0; k < 3; k++) mean[k] += data[i + k];
		n++;
	}
	for (let i = 0; n && i < data.length; i += 4) if (!filled[i / 4]) for (let k = 0; k < 3; k++) data[i + k] = mean[k] / n;
	return data;
}

/** Wraps a canvas or { data, width, height } in a mipmapped three.js texture. */
export function toTexture(source, { srgb = true, repeat = false, dilate = false } = {}) {
	const { data, width, height } = readPixels(source);
	if (dilate) dilateRgba(data, width, height);
	// Canvas rows run top-down; flip into GL's bottom-up order once here so
	// the texture keeps flipY = false (DataTexture ignores flipY anyway).
	const flipped = new Uint8Array(data.length);
	const row = width * 4;
	for (let y = 0; y < height; y++) flipped.set(data.subarray(y * row, y * row + row), (height - 1 - y) * row);
	const tex = new THREE.DataTexture(flipped, width, height, THREE.RGBAFormat);
	tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	tex.generateMipmaps = true;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.anisotropy = 4;
	if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
	tex.needsUpdate = true;
	return tex;
}

// ── Blurred shapes and photo relief, without ctx.filter (Safari lacks it) ────

function drawBlurredShape(ctx, path, blur, fill) {
	ctx.save();
	ctx.shadowColor = fill;
	ctx.shadowBlur = blur;
	ctx.shadowOffsetX = 10000;
	ctx.translate(-10000, 0);
	ctx.fillStyle = fill;
	ctx.fill(path);
	ctx.restore();
}

/** A brightened grayscale copy of a leaf image, used as its height. */
function imageRelief(image) {
	const canvas = makeCanvas(image.width, image.height);
	const ctx = canvas.getContext('2d');
	ctx.drawImage(image, 0, 0);
	const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
	for (let i = 0; i < px.data.length; i += 4) {
		const luma = px.data[i] * 0.2126 + px.data[i + 1] * 0.7152 + px.data[i + 2] * 0.0722;
		px.data[i] = px.data[i + 1] = px.data[i + 2] = Math.min(255, luma * 1.4);
	}
	ctx.putImageData(px, 0, 0);
	return canvas;
}

function outlinePath(pts, place) {
	const path = new Path2D();
	pts.forEach(([x, y], i) => {
		const [px, py] = place(x, y);
		if (i === 0) path.moveTo(px, py);
		else path.lineTo(px, py);
	});
	path.closePath();
	return path;
}

// ── Leaves ───────────────────────────────────────────────────────────────────

/**
 * Draws one leaf on both the colour and height canvases. (bx, by) is the
 * leaf's base in pixels, `angle` its direction (0 = up), `len` its length.
 */
function drawLeaf(color, height, opts) {
	const { profile, bx, by, angle, len, hslc, rng, image, relief, petalTip } = opts;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const place = (x, y) => {
		const lx = x * len;
		const ly = -y * len;
		return [bx + lx * cos - ly * sin, by + lx * sin + ly * cos];
	};
	const tip = place(0, 1);

	if (image) {
		// A custom leaf: draw the cut-out along the same base-to-tip frame.
		const aspect = image.width / image.height;
		for (const [ctx, picture] of [
			[color, image],
			[height, relief],
		]) {
			ctx.save();
			ctx.globalCompositeOperation = 'source-over';
			ctx.translate(bx, by);
			ctx.rotate(angle);
			ctx.drawImage(picture, (-len * aspect) / 2, -len, len * aspect, len);
			ctx.restore();
		}
		return;
	}

	const pts = leafOutline(profile, 48, rng.int(0, 1e9));
	const path = outlinePath(pts, place);
	const g = color.createLinearGradient(bx, by, tip[0], tip[1]);
	const { h, s, l } = hslc;
	if (petalTip) {
		g.addColorStop(0, hsl(petalTip.base.h, petalTip.base.s, petalTip.base.l));
		g.addColorStop(0.55, hsl(h, s, l));
		g.addColorStop(1, hsl(h, s, l * 1.05));
	} else {
		g.addColorStop(0, hsl(h, s * 0.9, l * 0.72));
		g.addColorStop(0.35, hsl(h, s, l));
		g.addColorStop(1, hsl(h + 0.012, s * 0.95, l * 1.12));
	}
	color.fillStyle = g;
	color.fill(path);

	// Mottling: a few soft blotches inside the leaf.
	color.save();
	color.clip(path);
	for (let i = 0; i < 6; i++) {
		const t = rng.range(0.1, 0.9);
		const p = place(rng.range(-0.15, 0.15), t);
		const r = len * rng.range(0.05, 0.16);
		const rg = color.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
		const dl = rng.range(-0.07, 0.06);
		rg.addColorStop(0, hsl(h + rng.range(-0.02, 0.02), s, l + dl, 0.5));
		rg.addColorStop(1, hsl(h, s, l + dl, 0));
		color.fillStyle = rg;
		color.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
	}
	color.restore();

	// Veins on colour (lighter) and height (grooves).
	const style = veinStyle(profile);
	const veinColor = hsl(h + 0.02, s * 0.6, Math.min(0.85, l * 1.45), petalTip ? 0.25 : 0.55);
	const strokeVein = (ctx, a, b, width, stroke) => {
		ctx.beginPath();
		ctx.moveTo(...place(...a));
		ctx.lineTo(...place(...b));
		ctx.lineWidth = width;
		ctx.strokeStyle = stroke;
		ctx.stroke();
	};

	// Height: domed body from a blurred mask, then vein grooves.
	height.save();
	drawBlurredShape(height, path, Math.max(2, len * 0.06), 'rgb(210,210,210)');
	height.fillStyle = 'rgba(255,255,255,0.35)';
	height.fill(path);
	height.restore();

	color.save();
	color.clip(path);
	height.save();
	height.clip(path);
	const mainW = Math.max(1, len * 0.018);
	if (style === 'pinnate') {
		strokeVein(color, [0, 0], [0, 0.97], mainW, veinColor);
		strokeVein(height, [0, 0], [0, 0.97], mainW * 1.6, 'rgba(70,70,70,0.9)');
		const n = 7;
		for (let i = 1; i <= n; i++) {
			const t = i / (n + 1);
			for (const side of [-1, 1]) {
				const end = [side * 0.45, t + 0.16];
				strokeVein(color, [0, t], end, mainW * 0.55, veinColor);
				strokeVein(height, [0, t], end, mainW, 'rgba(110,110,110,0.7)');
			}
		}
	} else if (style === 'palmate') {
		for (let i = -2; i <= 2; i++) {
			const a = i * 0.55;
			const end = [Math.sin(a) * 0.5, 0.5 + Math.cos(a) * 0.45];
			strokeVein(color, [0, 0.08], end, mainW * (i === 0 ? 1 : 0.7), veinColor);
			strokeVein(height, [0, 0.08], end, mainW * 1.3, 'rgba(80,80,80,0.85)');
		}
	} else {
		for (let i = -2; i <= 2; i++) {
			strokeVein(color, [i * 0.03, 0], [i * 0.015, 0.98], Math.max(0.6, mainW * 0.35), veinColor);
		}
	}
	height.restore();
	color.restore();

	// Edge: a hair of darker rim, the way real leaves read at a distance.
	color.lineWidth = Math.max(0.8, len * 0.008);
	color.strokeStyle = hsl(h, s, l * 0.6, 0.45);
	color.stroke(path);
}

function drawStem(color, height, pts, width, stemHsl) {
	for (const [ctx, style] of [
		[color, hsl(stemHsl.h, stemHsl.s, stemHsl.l)],
		[height, 'rgb(190,190,190)'],
	]) {
		ctx.beginPath();
		pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
		ctx.lineWidth = width;
		ctx.lineCap = 'round';
		ctx.strokeStyle = style;
		ctx.stroke();
	}
}

/**
 * Paints a foliage card. Layouts:
 *  single   one leaf filling the card (petals, big tropical leaves)
 *  twig     a stem with alternate leaves (most broadleaf trees)
 *  cluster  leaves fanning from one point (compound and whorled leaves)
 *  needles  a twig bristling with needles (pines, firs)
 *  spray    many small leaves around short twigs (box, cypress, dense shrubs)
 *  blades   a tuft of grass blades
 * The card's base (where it attaches to the plant) is the bottom centre.
 * `image` (a canvas, image or ImageBitmap with a transparent background, stem
 * end down) replaces the painted leaf.
 */
export function paintFoliageCard(spec) {
	const size = spec.size || 512;
	const rng = createRng(`${spec.seed}:card`);
	const color = makeCanvas(size, size);
	const height = makeCanvas(size, size);
	const cx = color.getContext('2d');
	const hx = height.getContext('2d');
	hx.fillStyle = 'rgb(0,0,0)';
	hx.fillRect(0, 0, size, size);
	hx.globalCompositeOperation = 'lighten';
	const stemHsl = hexToHsl(spec.stemColor || '#5a4630');
	const leafHsl = () => seasonalLeafHsl(spec.leafColor, spec.season, rng, spec.autumn);
	const jitter = (c) => ({
		h: c.h + rng.range(-1, 1) * 0.015 * (spec.colorVariance ?? 1),
		s: c.s * (1 + rng.range(-1, 1) * 0.08 * (spec.colorVariance ?? 1)),
		l: c.l * (1 + rng.range(-1, 1) * 0.12 * (spec.colorVariance ?? 1)),
	});
	const profile = spec.profile || 'ovate';
	const image = spec.image || null;
	const relief = image ? imageRelief(image) : null;
	const layout = spec.layout || 'twig';
	const count = spec.count || 7;
	const baseX = size / 2;
	const baseY = size - 2;

	if (layout === 'single') {
		drawLeaf(cx, hx, { profile, bx: baseX, by: baseY, angle: 0, len: size * 0.98, hslc: jitter(leafHsl()), rng, image, relief, petalTip: spec.petalBase ? { base: hexToHsl(spec.petalBase) } : null });
	} else if (layout === 'twig' || layout === 'needles') {
		const stem = [];
		const bend = rng.range(-0.15, 0.15);
		for (let i = 0; i <= 12; i++) {
			const t = i / 12;
			stem.push([baseX + Math.sin(t * 2.2) * size * bend * t, baseY - t * size * 0.86]);
		}
		drawStem(cx, hx, stem, layout === 'needles' ? size * 0.018 : size * 0.012, stemHsl);
		const n = layout === 'needles' ? Math.max(24, count * 6) : count;
		for (let i = 0; i < n; i++) {
			const t = 0.12 + (i / n) * 0.82;
			const p = stem[Math.min(12, Math.round(t * 12))];
			const side = i % 2 ? 1 : -1;
			const taper = layout === 'needles' ? 1 - t * 0.35 : 1 - Math.pow(t, 2) * 0.45;
			const len = (layout === 'needles' ? size * 0.3 : size * 0.42) * taper * rng.range(0.85, 1.1);
			const angle = side * (layout === 'needles' ? rng.range(0.6, 1.05) : rng.range(0.55, 0.95));
			drawLeaf(cx, hx, { profile: layout === 'needles' ? 'needle' : profile, bx: p[0], by: p[1], angle, len, hslc: jitter(leafHsl()), rng, image, relief });
		}
		if (layout === 'twig') {
			const tip = stem[12];
			drawLeaf(cx, hx, { profile, bx: tip[0], by: tip[1] + size * 0.04, angle: rng.range(-0.15, 0.15), len: size * 0.3, hslc: jitter(leafHsl()), rng, image, relief });
		}
	} else if (layout === 'cluster') {
		for (let i = 0; i < count; i++) {
			const a = (count > 1 ? i / (count - 1) - 0.5 : 0) * 2.2 + rng.range(-0.08, 0.08);
			const len = size * 0.52 * (1 - Math.abs(a) * 0.18) * rng.range(0.9, 1.05);
			drawLeaf(cx, hx, { profile, bx: baseX, by: baseY - size * 0.18, angle: a, len, hslc: jitter(leafHsl()), rng, image, relief });
		}
		drawStem(cx, hx, [[baseX, baseY], [baseX, baseY - size * 0.19]], size * 0.014, stemHsl);
	} else if (layout === 'spray') {
		const twigs = 5;
		for (let k = 0; k < twigs; k++) {
			const a = (k / (twigs - 1) - 0.5) * 1.6;
			const end = [baseX + Math.sin(a) * size * 0.4, baseY - Math.cos(a) * size * 0.75];
			drawStem(cx, hx, [[baseX, baseY], end], size * 0.008, stemHsl);
			const leaves = Math.max(6, count);
			for (let i = 0; i < leaves; i++) {
				const t = 0.25 + (i / leaves) * 0.75;
				const px = baseX + (end[0] - baseX) * t;
				const py = baseY + (end[1] - baseY) * t;
				const side = i % 2 ? 1 : -1;
				drawLeaf(cx, hx, { profile, bx: px, by: py, angle: a + side * rng.range(0.5, 1.1), len: size * rng.range(0.1, 0.16), hslc: jitter(leafHsl()), rng, image, relief });
			}
		}
	} else if (layout === 'blades') {
		for (let i = 0; i < count; i++) {
			const a = rng.range(-0.35, 0.35);
			drawLeaf(cx, hx, { profile: 'blade', bx: baseX + rng.range(-1, 1) * size * 0.12, by: baseY, angle: a, len: size * rng.range(0.7, 0.98), hslc: jitter(leafHsl()), rng, image, relief });
		}
	}

	const normal = heightToNormal(height, 3.2, false);
	return {
		color,
		normal,
		map: toTexture(color, { dilate: true }),
		normalMap: toTexture(normal, { srgb: false }),
	};
}

/**
 * A fern or palm frond on a tall card (1:4): a rachis with pinnae that shrink
 * toward the tip. The card's base is the bottom centre.
 */
export function paintFrondCard(spec) {
	const w = 256;
	const h = 1024;
	const rng = createRng(`${spec.seed}:frond`);
	const color = makeCanvas(w, h);
	const height = makeCanvas(w, h);
	const cx = color.getContext('2d');
	const hx = height.getContext('2d');
	hx.fillStyle = '#000';
	hx.fillRect(0, 0, w, h);
	hx.globalCompositeOperation = 'lighten';
	const stemHsl = hexToHsl(spec.stemColor || '#4d5a2a');
	const rachis = [];
	for (let i = 0; i <= 24; i++) rachis.push([w / 2, h - 2 - (i / 24) * (h - 8)]);
	drawStem(cx, hx, rachis, 5, stemHsl);
	const pairs = spec.count || 22;
	const palm = spec.kind === 'palm';
	for (let i = 0; i < pairs; i++) {
		const t = 0.06 + (i / pairs) * 0.92;
		const p = rachis[Math.round(t * 24)];
		const envelope = palm ? 1 - Math.pow(t, 1.6) * 0.6 : Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12));
		const len = (w * 0.5) * envelope * rng.range(0.9, 1.05);
		for (const side of [-1, 1]) {
			const c = seasonalLeafHsl(spec.leafColor, spec.season, rng, spec.autumn);
			drawLeaf(cx, hx, {
				profile: palm ? 'willow' : spec.profile || 'pinna',
				bx: p[0],
				by: p[1],
				angle: side * (palm ? rng.range(1.05, 1.3) : rng.range(1.0, 1.25)),
				len,
				hslc: { h: c.h + rng.range(-0.01, 0.01), s: c.s, l: c.l * rng.range(0.9, 1.1) },
				rng,
			});
		}
	}
	const normal = heightToNormal(height, 3, false);
	return { color, normal, map: toTexture(color, { dilate: true }), normalMap: toTexture(normal, { srgb: false }) };
}

// ── Bark ─────────────────────────────────────────────────────────────────────

/** Periodic Worley distances (F1, F2) on a jittered grid that wraps. */
function worley(u, v, cells, seedRng) {
	if (!seedRng.points) {
		seedRng.points = [];
		for (let i = 0; i < cells * cells; i++) seedRng.points.push([seedRng.next(), seedRng.next()]);
	}
	const gx = u * cells;
	const gy = v * cells;
	const ix = Math.floor(gx);
	const iy = Math.floor(gy);
	let f1 = 9;
	let f2 = 9;
	for (let oy = -1; oy <= 1; oy++) {
		for (let ox = -1; ox <= 1; ox++) {
			const cxI = ix + ox;
			const cyI = iy + oy;
			const p = seedRng.points[(((cyI % cells) + cells) % cells) * cells + (((cxI % cells) + cells) % cells)];
			const dx = cxI + p[0] - gx;
			const dy = cyI + p[1] - gy;
			const d = Math.hypot(dx, dy * 0.55);
			if (d < f1) {
				f2 = f1;
				f1 = d;
			} else if (d < f2) f2 = d;
		}
	}
	return [f1, f2];
}

/**
 * Tileable bark: colour + normal at `size` px. `tint` is the species' bark
 * colour; the type decides the relief.
 */
export function paintBark(type, tint, seed, size = 512) {
	const rng = createRng(`${seed}:bark:${type}`);
	const tile = createTileNoise(`${seed}:bark`);
	const base = new THREE.Color(tint || '#6b5440');
	const heightData = new Float32Array(size * size);
	const colorData = new Uint8Array(size * size * 4);
	const worleyRng = { ...rng, points: null, next: rng.next };
	for (let y = 0; y < size; y++) {
		const v = y / size;
		for (let x = 0; x < size; x++) {
			const u = x / size;
			let hgt;
			let shade;
			let mark = 0;
			switch (type) {
				case 'plated': {
					const [f1, f2] = worley(u, v, 7, worleyRng);
					const edge = clamp((f2 - f1) * 4, 0, 1);
					hgt = edge * 0.8 + tileFbm(tile, u, v, 16, 16, 3) * 0.2;
					shade = 0.45 + hgt * 0.6;
					break;
				}
				case 'smooth': {
					hgt = tileFbm(tile, u, v, 4, 8, 4) * 0.5 + 0.25;
					shade = 0.85 + (tileFbm(tile, u, v, 8, 8, 3) - 0.5) * 0.3;
					break;
				}
				case 'birch': {
					const n = tileFbm(tile, u, v, 6, 3, 4);
					const dash = tile(u * 24, v * 64, 24, 64);
					mark = dash > 0.8 && tile(u * 6, v * 64, 6, 64) > 0.55 ? 1 : 0;
					const patch = tileFbm(tile, u + 0.3, v, 3, 2, 3) > 0.68 ? 1 : 0;
					hgt = 0.6 + n * 0.2 - mark * 0.4;
					shade = mark || patch ? 0.18 : 0.9 + n * 0.12;
					break;
				}
				case 'cherry': {
					const band = tile(u * 4, v * 48, 4, 48);
					mark = band > 0.78 ? 1 : 0;
					hgt = 0.5 + tileFbm(tile, u, v, 4, 6, 3) * 0.3 - mark * 0.3;
					shade = 0.75 - mark * 0.3 + (tileFbm(tile, u, v, 6, 6, 3) - 0.5) * 0.25;
					break;
				}
				case 'fibrous': {
					const s = tileFbm(tile, u, v, 48, 3, 4);
					hgt = Math.pow(s, 1.4);
					shade = 0.5 + hgt * 0.7;
					break;
				}
				case 'palm': {
					const ring = Math.abs(((v * 10 + tile(u * 4, v * 10, 4, 10) * 0.6) % 1) - 0.5) * 2;
					hgt = Math.pow(ring, 0.6) * 0.8 + tileFbm(tile, u, v, 24, 8, 3) * 0.2;
					shade = 0.55 + hgt * 0.5;
					break;
				}
				case 'cactus': {
					const ax = (u * 8) % 1;
					const ay = (v * 12) % 1;
					const d = Math.hypot(ax - 0.5, (ay - 0.5) * 0.8);
					mark = d < 0.08 ? 1 : 0;
					hgt = 0.6 + tileFbm(tile, u, v, 8, 8, 3) * 0.15 + (d < 0.12 ? 0.3 : 0);
					shade = mark ? 1.6 : 0.9 + (tileFbm(tile, u, v, 4, 16, 3) - 0.5) * 0.2;
					break;
				}
				case 'stem': {
					hgt = 0.5 + tileFbm(tile, u, v, 8, 32, 3) * 0.2;
					shade = 0.9 + (tileFbm(tile, u, v, 8, 32, 3) - 0.5) * 0.25;
					break;
				}
				case 'flesh': {
					hgt = 0.5 + tileFbm(tile, u, v, 6, 6, 3) * 0.15;
					shade = 0.95 + (tileFbm(tile, u, v, 6, 6, 4) - 0.5) * 0.15;
					break;
				}
				default: {
					// Furrowed: deep vertical ridges that wander and split.
					const warp = tileFbm(tile, u, v, 4, 2, 3) * 0.12;
					const ridge = 1 - Math.abs(tileFbm(tile, u + warp, v, 10, 2, 4) * 2 - 1);
					hgt = Math.pow(ridge, 1.8);
					shade = 0.35 + hgt * 0.8 + (tileFbm(tile, u, v, 32, 32, 2) - 0.5) * 0.15;
				}
			}
			heightData[y * size + x] = hgt;
			const i = (y * size + x) * 4;
			let r = base.r * shade;
			let g = base.g * shade;
			let b = base.b * shade;
			if (type === 'birch' && !mark && shade > 0.5) {
				r = g = b = shade * 0.92;
				b *= 0.95;
			}
			if (type === 'cactus' && mark) {
				r = 0.92;
				g = 0.88;
				b = 0.72;
			}
			colorData[i] = clamp(Math.pow(r, 1 / 2.2) * 255, 0, 255);
			colorData[i + 1] = clamp(Math.pow(g, 1 / 2.2) * 255, 0, 255);
			colorData[i + 2] = clamp(Math.pow(b, 1 / 2.2) * 255, 0, 255);
			colorData[i + 3] = 255;
		}
	}
	const heights = new Uint8Array(size * size * 4);
	for (let i = 0; i < size * size; i++) heights[i * 4] = clamp(heightData[i] * 255, 0, 255);
	const normal = heightToNormal({ data: heights, width: size, height: size }, type === 'smooth' || type === 'stem' || type === 'flesh' ? 1.5 : 4, true);
	return {
		map: toTexture({ data: colorData, width: size, height: size }, { repeat: true }),
		normalMap: toTexture(normal, { srgb: false, repeat: true }),
	};
}

/** A small tileable speckled card, for flower centres and mushroom caps. */
export function paintSpotCard(colorHex, seed, spots = 0, spotColor = '#ffffff') {
	const size = 128;
	const rng = createRng(`${seed}:spots`);
	const c = makeCanvas(size, size);
	const ctx = c.getContext('2d');
	ctx.fillStyle = colorHex;
	ctx.fillRect(0, 0, size, size);
	const tint = hexToHsl(colorHex);
	// A dot near an edge is drawn again on the other side, so the card tiles.
	const dot = (x, y, r) => {
		for (const ox of [-size, 0, size]) {
			for (const oy of [-size, 0, size]) {
				ctx.beginPath();
				ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
				ctx.fill();
			}
		}
	};
	for (let i = 0; i < 160; i++) {
		ctx.fillStyle = hsl(tint.h, tint.s, tint.l * rng.range(0.75, 1.2), 0.5);
		dot(rng.range(0, size), rng.range(0, size), rng.range(1, 3));
	}
	for (let i = 0; i < spots; i++) {
		ctx.fillStyle = spotColor;
		dot(rng.range(0, size), rng.range(0, size), rng.range(3, 8));
	}
	return toTexture(c, { repeat: true });
}
