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
