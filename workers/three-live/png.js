// Re-deflate the PNGs three-live-cli writes.
//
// The CLI's software renderer emits PNGs whose IDAT data is stored with
// uncompressed deflate blocks: a 1024x1024 contact sheet comes out near 4 MB.
// The pixels are fine; only the zlib stream is wasteful. Inflating the joined
// IDAT payload and deflating it again at level 9 gives the same image, byte
// for byte once decoded, at a fraction of the size, with no image library.

import { deflateSync, inflateSync, crc32 } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const typeBuf = Buffer.from(type, 'latin1');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0);
	return Buffer.concat([len, typeBuf, data, crc]);
}

/**
 * Return `png` with its image data recompressed, or `png` unchanged when it is
 * not a PNG or recompressing would not make it smaller.
 * @param {Buffer} png
 * @returns {Buffer}
 */
export function compactPng(png) {
	if (!Buffer.isBuffer(png) || png.length < 8 || !png.subarray(0, 8).equals(SIGNATURE)) return png;
	const before = [];
	const after = [];
	const idat = [];
	let off = 8;
	while (off + 12 <= png.length) {
		const len = png.readUInt32BE(off);
		const type = png.toString('latin1', off + 4, off + 8);
		const end = off + 12 + len;
		if (end > png.length) return png;
		const raw = png.subarray(off, end);
		if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
		else if (idat.length) after.push(raw);
		else before.push(raw);
		off = end;
		if (type === 'IEND') break;
	}
	if (!idat.length) return png;
	let pixels;
	try {
		pixels = inflateSync(Buffer.concat(idat));
	} catch {
		return png;
	}
	const packed = deflateSync(pixels, { level: 9 });
	const out = Buffer.concat([SIGNATURE, ...before, chunk('IDAT', packed), ...after]);
	return out.length < png.length ? out : png;
}

const BYTES_PER_PIXEL = { 2: 3, 6: 4 };

function paeth(a, b, c) {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	return pb <= pc ? b : c;
}

/**
 * Decode an 8-bit, non-interlaced RGB or RGBA PNG (what three-live-cli writes)
 * into unfiltered scanlines. Returns null for anything else.
 * @param {Buffer} png
 */
export function decodePng(png) {
	if (!Buffer.isBuffer(png) || png.length < 8 || !png.subarray(0, 8).equals(SIGNATURE)) return null;
	let ihdr = null;
	const idat = [];
	const extra = [];
	let off = 8;
	while (off + 12 <= png.length) {
		const len = png.readUInt32BE(off);
		const type = png.toString('latin1', off + 4, off + 8);
		const end = off + 12 + len;
		if (end > png.length) return null;
		const data = png.subarray(off + 8, off + 8 + len);
		if (type === 'IHDR') ihdr = data;
		else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		else if (!idat.length) extra.push({ type, data });
		off = end;
	}
	if (!ihdr || !idat.length) return null;
	const width = ihdr.readUInt32BE(0);
	const height = ihdr.readUInt32BE(4);
	const bitDepth = ihdr[8];
	const colorType = ihdr[9];
	const interlace = ihdr[12];
	const bpp = BYTES_PER_PIXEL[colorType];
	if (bitDepth !== 8 || interlace !== 0 || !bpp) return null;
	let raw;
	try {
		raw = inflateSync(Buffer.concat(idat));
	} catch {
		return null;
	}
	const stride = width * bpp;
	if (raw.length < height * (stride + 1)) return null;
	const rows = [];
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		const row = Buffer.alloc(stride);
		for (let i = 0; i < stride; i++) {
			const a = i >= bpp ? row[i - bpp] : 0;
			const b = prev[i];
			const c = i >= bpp ? prev[i - bpp] : 0;
			let v = src[i];
			if (filter === 1) v += a;
			else if (filter === 2) v += b;
			else if (filter === 3) v += (a + b) >> 1;
			else if (filter === 4) v += paeth(a, b, c);
			else if (filter !== 0) return null;
			row[i] = v & 0xff;
		}
		rows.push(row);
		prev = row;
	}
	return { width, height, colorType, bpp, rows, extra };
}

/** Encode decoded scanlines back to a PNG, Up-filtered and deflated at level 9. */
export function encodePng({ width, colorType, bpp, rows, extra = [] }) {
	const stride = width * bpp;
	const raw = Buffer.alloc(rows.length * (stride + 1));
	let prev = Buffer.alloc(stride);
	rows.forEach((row, y) => {
		const o = y * (stride + 1);
		raw[o] = 2;
		for (let i = 0; i < stride; i++) raw[o + 1 + i] = (row[i] - prev[i]) & 0xff;
		prev = row;
	});
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(rows.length, 4);
	ihdr[8] = 8;
	ihdr[9] = colorType;
	return Buffer.concat([
		SIGNATURE,
		chunk('IHDR', ihdr),
		...extra.map(({ type, data }) => chunk(type, data)),
		chunk('IDAT', deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

/**
 * Drop the top `rows` scanlines of a PNG. The CLI stamps a viewport label
 * ("CAMERA") into the top-left corner of every single-view render; a hero frame
 * rendered `rows` pixels taller and cropped here comes out at the requested
 * size with no label. Returns `png` unchanged when it cannot be decoded or is
 * not taller than `rows`.
 * @param {Buffer} png
 * @param {number} rows
 * @returns {Buffer}
 */
export function cropPngTop(png, rows) {
	const img = decodePng(png);
	if (!img || rows <= 0 || img.height <= rows) return png;
	return encodePng({ ...img, rows: img.rows.slice(rows) });
}
