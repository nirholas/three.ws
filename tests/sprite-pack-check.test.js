// The make-a-2d-sprite-pack skill ships check-sprite-pack.mjs, a dependency-free
// checker for an Asset Studio sprite atlas (PNG + TexturePacker JSON Hash). These
// tests build atlases in memory with the exact layout ws-sprites.js writes
// (x = frame * (cell + 2 * pad) + pad), encode them as real PNGs with every
// filter type, and assert what the checker passes and fails.

import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkAtlas, decodePng } from '../.agents/skills/make-a-2d-sprite-pack/check-sprite-pack.mjs';

function crc32(buf) {
	let c = ~0;
	for (const b of buf) {
		c ^= b;
		for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
	}
	return ~c >>> 0;
}

function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
}

/** RGBA8 PNG; row y uses filter y % 5 so the decoder sees all five filters. */
function encodePng(width, height, rgba) {
	const stride = width * 4;
	const rows = [];
	for (let y = 0; y < height; y++) {
		const f = y % 5;
		const cur = rgba.subarray(y * stride, (y + 1) * stride);
		const prev = y ? rgba.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
		const out = Buffer.alloc(stride + 1);
		out[0] = f;
		for (let i = 0; i < stride; i++) {
			const a = i >= 4 ? cur[i - 4] : 0;
			const b = prev[i];
			const c = i >= 4 ? prev[i - 4] : 0;
			let pred = 0;
			if (f === 1) pred = a;
			else if (f === 2) pred = b;
			else if (f === 3) pred = (a + b) >> 1;
			else if (f === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			out[i + 1] = (cur[i] - pred) & 255;
		}
		rows.push(out);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * An atlas laid out like ws-sprites.js. `draw(dir, frame)` returns the opaque box
 * { x, y, w, h } inside the cell (or null for an empty frame).
 */
function makeAtlas({ dirs = 2, frames = 3, cell = 8, pad = 1, draw, extraWidth = 0 }) {
	const step = cell + pad * 2;
	const W = frames * step + extraWidth;
	const H = dirs * step;
	const rgba = Buffer.alloc(W * H * 4);
	const labels = ['S', 'N', 'E', 'W'];
	const json = { frames: {}, animations: {}, meta: { image: 'a.png', size: { w: W, h: H }, frameSize: cell } };
	for (let d = 0; d < dirs; d++) {
		json.animations[labels[d]] = [];
		for (let f = 0; f < frames; f++) {
			const x = f * step + pad;
			const y = d * step + pad;
			const name = `${labels[d]}_${String(f).padStart(2, '0')}`;
			json.frames[name] = { frame: { x, y, w: cell, h: cell } };
			json.animations[labels[d]].push(name);
			const box = draw(d, f);
			if (!box) continue;
			for (let yy = box.y; yy < box.y + box.h; yy++) {
				for (let xx = box.x; xx < box.x + box.w; xx++) {
					const i = ((y + yy) * W + (x + xx)) * 4;
					rgba.set([200, 40 * d, 90, 255], i);
				}
			}
		}
	}
	return { json, png: encodePng(W, H, rgba), W, H };
}

// A walk cycle: the body moves sideways each frame, feet always on row 6.
const walking = (d, f) => ({ x: 1 + f, y: 2, w: 3, h: 5 });

describe('decodePng', () => {
	it('round-trips an RGBA image through all five PNG filters', () => {
		const W = 7;
		const H = 6;
		const rgba = Buffer.alloc(W * H * 4);
		for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + 11) & 255;
		const img = decodePng(encodePng(W, H, rgba));
		expect(img.width).toBe(W);
		expect(img.height).toBe(H);
		expect(Buffer.compare(img.rgba, rgba)).toBe(0);
	});

	it('rejects a file that is not a PNG', () => {
		expect(() => decodePng(Buffer.from('GIF89a not a png at all'))).toThrow(/not a PNG/);
	});
});

describe('checkAtlas', () => {
	it('passes a well-formed Asset Studio atlas and measures its grid', () => {
		const { json, png } = makeAtlas({ draw: walking });
		const r = checkAtlas(json, decodePng(png));
		expect(r.errors).toEqual([]);
		expect(r.summary.grid).toEqual({ columns: 3, rows: 2, cell: { w: 8, h: 8 }, step: { x: 10, y: 10 }, padding: { x: 1, y: 1 } });
		expect(r.summary.animations.S).toMatchObject({ frames: 3, footDriftPx: 0 });
	});

	it('fails when meta.size disagrees with the PNG', () => {
		const { json, png } = makeAtlas({ draw: walking });
		json.meta.size = { w: 999, h: 20 };
		expect(checkAtlas(json, decodePng(png)).errors.join('\n')).toMatch(/meta\.size says 999 x 20/);
	});

	it('fails a grid whose width is not columns x step, instead of padding it silently', () => {
		const { json, png } = makeAtlas({ draw: walking, extraWidth: 4 });
		const errors = checkAtlas(json, decodePng(png)).errors.join('\n');
		expect(errors).toMatch(/width 34 != columns 3 x step 10/);
	});

	it('fails a fully transparent frame', () => {
		const { json, png } = makeAtlas({ draw: (d, f) => (d === 1 && f === 2 ? null : walking(d, f)) });
		expect(checkAtlas(json, decodePng(png)).errors).toContain('N_02: frame is fully transparent');
	});

	it('fails a frozen duplicate frame and an animation that never moves', () => {
		const frozen = makeAtlas({ draw: (d, f) => (d === 0 && f === 2 ? walking(d, 1) : walking(d, f)) });
		expect(checkAtlas(frozen.json, decodePng(frozen.png)).errors).toContain('animation S: S_02 is a frozen duplicate of S_01');
		const still = makeAtlas({ draw: () => ({ x: 2, y: 2, w: 3, h: 5 }) });
		const errors = checkAtlas(still.json, decodePng(still.png)).errors;
		expect(errors).toContain('animation S: all 3 frames are identical, so it does not move');
	});

	it('fails frames outside the image or overlapping each other', () => {
		const { json, png } = makeAtlas({ draw: walking });
		json.frames.S_01.frame.x = 25;
		json.frames.N_00.frame = { x: 1, y: 1, w: 8, h: 8 };
		const errors = checkAtlas(json, decodePng(png)).errors.join('\n');
		expect(errors).toMatch(/S_01: frame 25,1 8x8 runs outside/);
		expect(errors).toMatch(/S_00 and N_00 overlap/);
	});

	it('warns when the foot contact drifts or the sprite touches the cell edge', () => {
		const { json, png } = makeAtlas({ cell: 12, draw: (d, f) => ({ x: 2, y: 1, w: 4, h: 4 + f * 3 }) });
		const r = checkAtlas(json, decodePng(png));
		expect(r.errors).toEqual([]);
		expect(r.warnings.join('\n')).toMatch(/animation S: the lowest opaque row \(foot contact\) moves 6 px/);
		const edge = makeAtlas({ draw: (d, f) => ({ x: 0, y: 2, w: 3 + f, h: 5 }) });
		expect(checkAtlas(edge.json, decodePng(edge.png)).warnings.join('\n')).toMatch(/S_00: opaque pixels touch the cell edge/);
	});

	it('names an animation that lists a frame the atlas does not have', () => {
		const { json, png } = makeAtlas({ draw: walking });
		json.animations.S.push('S_99');
		expect(checkAtlas(json, decodePng(png)).errors).toContain('animation S names frames that do not exist: S_99');
	});
});
