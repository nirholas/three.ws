// Spark-side helpers for the scan pipeline (browser only: Spark decodes in Web
// Workers and renders with WebGL2). decodeScan reads any supported file into
// PackedSplats plus centres and opacities, filterPackedSplats applies a keep mask
// with the spherical harmonics carried over, and encodeSpz writes the avatar
// payload as SPZ bytes. Written against the packed array layout of Spark 2.5.

import { MAX_SCAN_SPLATS, ScanError } from './scan-errors.js';

const SPLAT_TEX_WIDTH = 2048;
// Per-splat Uint32 words in PackedSplats: the packed splat itself, then the SH bands.
const WORDS = { packed: 4, sh1: 2, sh2: 4, sh3: 4 };

/**
 * Decode a splat file with Spark.
 * @param {object} SPARK the @sparkjsdev/spark module
 * @param {Uint8Array} bytes
 * @param {*} fileType a SPARK.SplatFileType
 * @returns {Promise<{ packed: object, count: number, positions: Float32Array, opacities: Float32Array, shDegree: number }>}
 */
export async function decodeScan(SPARK, bytes, fileType) {
	const packed = new SPARK.PackedSplats({ fileBytes: bytes, fileType });
	try {
		await packed.initialized;
	} catch (err) {
		packed.dispose();
		throw err;
	}
	const count = packed.numSplats;
	// Not every format says how many splats it holds before it is decoded.
	if (count > MAX_SCAN_SPLATS) {
		packed.dispose();
		throw new ScanError('too_many_splats', `The file holds ${count.toLocaleString()} splats; the limit is ${MAX_SCAN_SPLATS.toLocaleString()}.`);
	}
	const positions = new Float32Array(count * 3);
	const opacities = new Float32Array(count);
	packed.forEachSplat((index, center, _scales, _quaternion, opacity) => {
		positions[index * 3] = center.x;
		positions[index * 3 + 1] = center.y;
		positions[index * 3 + 2] = center.z;
		opacities[index] = opacity;
	});
	const shDegree = !packed.extra?.sh1 ? 0 : !packed.extra?.sh2 ? 1 : !packed.extra?.sh3 ? 2 : 3;
	return { packed, count, positions, opacities, shDegree };
}

/**
 * Copy the kept splats into a new PackedSplats. The packed words and the SH
 * words are copied verbatim, so colour, shape and view-dependent shading are
 * bit-identical to the source.
 * @param {object} SPARK
 * @param {object} packed source PackedSplats
 * @param {Uint8Array} keep 1 per source splat
 */
export function filterPackedSplats(SPARK, packed, keep) {
	let kept = 0;
	for (let i = 0; i < packed.numSplats; i++) kept += keep[i];
	const capacity = Math.max(SPLAT_TEX_WIDTH, Math.ceil(kept / SPLAT_TEX_WIDTH) * SPLAT_TEX_WIDTH);
	const src = packed.packedArray;
	const dst = new Uint32Array(capacity * WORDS.packed);
	const extra = {};
	const bands = ['sh1', 'sh2', 'sh3'].filter((b) => packed.extra?.[b]);
	for (const b of bands) extra[b] = new Uint32Array(capacity * WORDS[b]);
	let k = 0;
	for (let i = 0; i < packed.numSplats; i++) {
		if (!keep[i]) continue;
		dst.set(src.subarray(i * 4, i * 4 + 4), k * 4);
		for (const b of bands) {
			const w = WORDS[b];
			extra[b].set(packed.extra[b].subarray(i * w, i * w + w), k * w);
		}
		k++;
	}
	return new SPARK.PackedSplats({ packedArray: dst, numSplats: kept, extra, splatEncoding: { ...packed.splatEncoding } });
}

/** A second PackedSplats over the same arrays, which can be disposed without emptying the first. */
export function sharePackedSplats(SPARK, { packedArray, numSplats, extra, splatEncoding }) {
	const { sh1, sh2, sh3 } = extra || {};
	return new SPARK.PackedSplats({ packedArray, numSplats, extra: { ...(sh1 && { sh1 }), ...(sh2 && { sh2 }), ...(sh3 && { sh3 }) }, splatEncoding: { ...splatEncoding } });
}

/** Encode a PackedSplats as SPZ (version 3, SH kept up to degree 3). */
export async function encodeSpz(SPARK, packed) {
	const { fileBytes } = await SPARK.writeSpz(packed, { maxSh: 3 });
	return fileBytes;
}
