#!/usr/bin/env node
// Acceptance checks for a 2D sprite atlas: a PNG plus a TexturePacker
// "JSON Hash" file, the format the three.ws Asset Studio Sprites workspace
// exports (and Phaser, PixiJS and most engines read).
//
//   node check-sprite-pack.mjs <atlas.json> [atlas.png] [--json]
//
// The PNG defaults to meta.image next to the JSON. No dependencies: Node 18+.
// Measures instead of trusting the file: image size against meta.size, every
// frame inside the image and not overlapping another, the grid
// (width = columns x step, height = rows x step), empty frames, frames clipped
// at the cell edge, frozen duplicate frames in a moving animation, and how far
// the lowest opaque row (foot contact) drifts within each animation.
// Exits 1 when any error is found; warnings do not fail the run.
//
// Part of the make-a-2d-sprite-pack skill. The checks follow the acceptance
// list in fal-ai-community/skills game-asset-production (MIT, (c) 2026 fal.ai).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Decodes an 8-bit, non-interlaced PNG to RGBA. Returns { width, height, rgba }. */
export function decodePng(buf) {
	const sig = [137, 80, 78, 71, 13, 10, 26, 10];
	if (buf.length < 8 || sig.some((b, i) => buf[i] !== b)) throw new Error('not a PNG file');
	let off = 8;
	let ihdr = null;
	let palette = null;
	let trns = null;
	const idat = [];
	while (off + 8 <= buf.length) {
		const len = buf.readUInt32BE(off);
		const type = buf.toString('latin1', off + 4, off + 8);
		const data = buf.subarray(off + 8, off + 8 + len);
		if (type === 'IHDR') {
			ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
		} else if (type === 'PLTE') palette = data;
		else if (type === 'tRNS') trns = data;
		else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		off += 12 + len;
	}
	if (!ihdr) throw new Error('PNG has no IHDR chunk');
	const { width, height, depth, color, interlace } = ihdr;
	if (depth !== 8) throw new Error(`PNG bit depth ${depth} is not supported (8 only)`);
	if (interlace) throw new Error('interlaced PNGs are not supported');
	const ch = CHANNELS[color];
	if (!ch) throw new Error(`PNG colour type ${color} is not supported`);
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * ch;
	const px = Buffer.alloc(stride * height);
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		const out = px.subarray(y * stride, (y + 1) * stride);
		for (let i = 0; i < stride; i++) {
			const a = i >= ch ? out[i - ch] : 0;
			const b = prev[i];
			const c = i >= ch ? prev[i - ch] : 0;
			let v = line[i];
			if (filter === 1) v += a;
			else if (filter === 2) v += b;
			else if (filter === 3) v += (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			} else if (filter !== 0) throw new Error(`bad PNG filter ${filter} on row ${y}`);
			out[i] = v & 255;
		}
		prev = out;
	}
	const rgba = Buffer.alloc(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		const s = i * ch;
		let r, g, b, a;
		if (color === 6) [r, g, b, a] = [px[s], px[s + 1], px[s + 2], px[s + 3]];
		else if (color === 2) [r, g, b, a] = [px[s], px[s + 1], px[s + 2], 255];
		else if (color === 0) [r, g, b, a] = [px[s], px[s], px[s], 255];
		else if (color === 4) [r, g, b, a] = [px[s], px[s], px[s], px[s + 1]];
		else {
			const idx = px[s];
			if (!palette || idx * 3 + 2 >= palette.length) throw new Error('palette index out of range');
			[r, g, b] = [palette[idx * 3], palette[idx * 3 + 1], palette[idx * 3 + 2]];
			a = trns && idx < trns.length ? trns[idx] : 255;
		}
		rgba.set([r, g, b, a], i * 4);
	}
	return { width, height, rgba };
}

function frameStats(img, f) {
	const { x, y, w, h } = f;
	let opaque = 0;
	let edge = false;
	let lowest = -1;
	let hash = 2166136261;
	for (let yy = 0; yy < h; yy++) {
		for (let xx = 0; xx < w; xx++) {
			const i = ((y + yy) * img.width + (x + xx)) * 4;
			const a = img.rgba[i + 3];
			for (let k = 0; k < 4; k++) hash = Math.imul(hash ^ img.rgba[i + k], 16777619);
			if (a > 0) {
				opaque++;
				if (yy > lowest) lowest = yy;
				if (xx === 0 || yy === 0 || xx === w - 1 || yy === h - 1) edge = true;
			}
		}
	}
	return { coverage: opaque / (w * h), edge, lowest, hash: hash >>> 0 };
}

function regularStep(values) {
	const u = [...new Set(values)].sort((a, b) => a - b);
	if (u.length < 2) return { count: u.length, step: null, first: u[0] };
	const step = u[1] - u[0];
	const regular = u.every((v, i) => i === 0 || v - u[i - 1] === step);
	return { count: u.length, step: regular ? step : NaN, first: u[0] };
}

/** Runs every check. Returns { errors, warnings, summary }. */
export function checkAtlas(json, img) {
	const errors = [];
	const warnings = [];
	const frames = json?.frames && typeof json.frames === 'object' && !Array.isArray(json.frames) ? json.frames : null;
	if (!frames || !Object.keys(frames).length) return { errors: ['JSON has no "frames" map (TexturePacker JSON Hash)'], warnings, summary: null };

	const size = json.meta?.size;
	if (!size) warnings.push('meta.size is missing');
	else if (size.w !== img.width || size.h !== img.height) errors.push(`meta.size says ${size.w} x ${size.h} but the PNG is ${img.width} x ${img.height}`);

	const rects = [];
	const stats = new Map();
	for (const [name, entry] of Object.entries(frames)) {
		const f = entry?.frame;
		if (!f || ![f.x, f.y, f.w, f.h].every(Number.isInteger) || f.w <= 0 || f.h <= 0) {
			errors.push(`${name}: frame rectangle is missing or not whole pixels`);
			continue;
		}
		if (f.x < 0 || f.y < 0 || f.x + f.w > img.width || f.y + f.h > img.height) {
			errors.push(`${name}: frame ${f.x},${f.y} ${f.w}x${f.h} runs outside the ${img.width} x ${img.height} image`);
			continue;
		}
		if (json.meta?.frameSize && (f.w !== json.meta.frameSize || f.h !== json.meta.frameSize)) {
			errors.push(`${name}: frame is ${f.w}x${f.h} but meta.frameSize is ${json.meta.frameSize}`);
		}
		rects.push({ name, ...f });
		const s = frameStats(img, f);
		stats.set(name, s);
		if (s.coverage === 0) errors.push(`${name}: frame is fully transparent`);
		else if (s.edge) warnings.push(`${name}: opaque pixels touch the cell edge, so the sprite may be clipped`);
	}
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			const a = rects[i];
			const b = rects[j];
			if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) errors.push(`${a.name} and ${b.name} overlap`);
		}
	}

	let grid = null;
	const sameSize = rects.length && rects.every((r) => r.w === rects[0].w && r.h === rects[0].h);
	if (sameSize) {
		const cols = regularStep(rects.map((r) => r.x));
		const rows = regularStep(rects.map((r) => r.y));
		const stepX = cols.step ?? rects[0].w + 2 * cols.first;
		const stepY = rows.step ?? rects[0].h + 2 * rows.first;
		if (Number.isNaN(stepX) || Number.isNaN(stepY)) {
			warnings.push('frames are not on a regular grid, so the grid measurement was skipped');
		} else {
			grid = { columns: cols.count, rows: rows.count, cell: { w: rects[0].w, h: rects[0].h }, step: { x: stepX, y: stepY }, padding: { x: cols.first, y: rows.first } };
			if (cols.count * rows.count !== rects.length) errors.push(`grid is ${cols.count} x ${rows.count} = ${cols.count * rows.count} cells but there are ${rects.length} frames`);
			if (cols.count * stepX !== img.width) errors.push(`width ${img.width} != columns ${cols.count} x step ${stepX}`);
			if (rows.count * stepY !== img.height) errors.push(`height ${img.height} != rows ${rows.count} x step ${stepY}`);
		}
	} else if (rects.length) warnings.push('frames have different sizes, so the grid measurement was skipped');

	const animations = json.animations && typeof json.animations === 'object' ? json.animations : {};
	const lengths = new Set();
	const report = {};
	for (const [anim, names] of Object.entries(animations)) {
		if (!Array.isArray(names) || !names.length) {
			errors.push(`animation ${anim} lists no frames`);
			continue;
		}
		const missing = names.filter((n) => !stats.has(n));
		if (missing.length) {
			errors.push(`animation ${anim} names frames that do not exist: ${missing.join(', ')}`);
			continue;
		}
		lengths.add(names.length);
		const s = names.map((n) => stats.get(n));
		if (names.length > 1) {
			if (s.every((x) => x.hash === s[0].hash)) errors.push(`animation ${anim}: all ${names.length} frames are identical, so it does not move`);
			else
				for (let i = 1; i < s.length; i++) {
					if (s[i].hash === s[i - 1].hash) errors.push(`animation ${anim}: ${names[i]} is a frozen duplicate of ${names[i - 1]}`);
				}
		}
		const lows = s.filter((x) => x.lowest >= 0).map((x) => x.lowest);
		const drift = lows.length ? Math.max(...lows) - Math.min(...lows) : 0;
		const h = rects[0]?.h || 1;
		if (drift > Math.max(2, Math.round(h * 0.03))) warnings.push(`animation ${anim}: the lowest opaque row (foot contact) moves ${drift} px across frames`);
		report[anim] = { frames: names.length, footDriftPx: drift, minCoverage: Math.min(...s.map((x) => x.coverage)) };
	}
	if (lengths.size > 1) warnings.push(`animations have different frame counts: ${[...lengths].join(', ')}`);
	if (!Object.keys(animations).length) warnings.push('JSON has no "animations" map, so playback order was not checked');

	return { errors, warnings, summary: { image: { w: img.width, h: img.height }, frames: rects.length, grid, animations: report } };
}

function main(argv) {
	const args = argv.filter((a) => !a.startsWith('--'));
	const asJson = argv.includes('--json');
	if (!args[0]) {
		console.error('usage: node check-sprite-pack.mjs <atlas.json> [atlas.png] [--json]');
		return 2;
	}
	const jsonPath = resolve(args[0]);
	const json = JSON.parse(readFileSync(jsonPath, 'utf8'));
	const pngPath = args[1] ? resolve(args[1]) : join(dirname(jsonPath), json.meta?.image || jsonPath.replace(/\.json$/i, '.png'));
	const result = checkAtlas(json, decodePng(readFileSync(pngPath)));
	if (asJson) console.log(JSON.stringify(result, null, 2));
	else {
		const s = result.summary;
		if (s) {
			console.log(`${pngPath}: ${s.image.w} x ${s.image.h} px, ${s.frames} frames`);
			if (s.grid) console.log(`grid: ${s.grid.columns} columns x ${s.grid.rows} rows, cell ${s.grid.cell.w}x${s.grid.cell.h}, step ${s.grid.step.x}x${s.grid.step.y}, padding ${s.grid.padding.x}`);
			for (const [name, a] of Object.entries(s.animations)) console.log(`  ${name}: ${a.frames} frames, foot drift ${a.footDriftPx} px, min alpha coverage ${(a.minCoverage * 100).toFixed(1)}%`);
		}
		for (const w of result.warnings) console.log(`warning: ${w}`);
		for (const e of result.errors) console.log(`error: ${e}`);
		console.log(result.errors.length ? `FAIL (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})` : 'PASS');
	}
	return result.errors.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
