// The machine-readable "made by AI" mark inside every image three.ws generates.
//
// It is one XMP packet with the IPTC property DigitalSourceType set to
// trainedAlgorithmicMedia, the value search engines, photo tools and social
// networks read to label an AI image. The pixels are not touched: the packet is
// spliced in beside them, so there is no re-encode and no quality loss.
//
// This is a label, not proof. Anyone can strip metadata, and many sites do when
// they resize an upload. Proof for 3D models is the signed credential in
// provenance-3d.js. Guide: docs/ai-safety.md.
//
// Pure byte work, no I/O. Bytes that are not a well-formed PNG or JPEG come back
// unchanged: a label must never cost someone their image.

import { crc32 } from 'node:zlib';

export const AI_SOURCE_TYPE = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';

const XMP = Buffer.from(
	'<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
		'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
		'<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:xmp="http://ns.adobe.com/xap/1.0/"' +
		` Iptc4xmpExt:DigitalSourceType="${AI_SOURCE_TYPE}" xmp:CreatorTool="three.ws"/>` +
		'</rdf:RDF></x:xmpmeta><?xpacket end="r"?>',
	'utf8',
);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR_END = 33; // signature (8) + IHDR chunk (4 length, 4 type, 13 data, 4 crc)
const JPEG_XMP_HEADER = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');

/** Whether the bytes already carry the mark. */
export function hasAiMark(bytes) {
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(AI_SOURCE_TYPE);
}

function pngChunk(type, data) {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
}

function markPng(buf) {
	if (buf.length < PNG_IHDR_END || buf.toString('latin1', 12, 16) !== 'IHDR' || buf.readUInt32BE(8) !== 13) return buf;
	// iTXt: keyword, then "not compressed", empty language and translated keyword.
	const text = Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), XMP]);
	return Buffer.concat([buf.subarray(0, PNG_IHDR_END), pngChunk('iTXt', text), buf.subarray(PNG_IHDR_END)]);
}

function markJpeg(buf) {
	// XMP goes after the JFIF and Exif headers, which readers expect first.
	let at = 2;
	while (at + 4 <= buf.length && buf[at] === 0xff && (buf[at + 1] === 0xe0 || buf[at + 1] === 0xe1)) {
		const end = at + 2 + buf.readUInt16BE(at + 2);
		if (end <= at + 3 || end > buf.length) return buf;
		// An image may hold one XMP packet. The maker's own is left as it is.
		if (buf.subarray(at + 4, end).indexOf(JPEG_XMP_HEADER) === 0) return buf;
		at = end;
	}
	if (buf[at] !== 0xff) return buf;
	const head = Buffer.from([0xff, 0xe1, 0, 0]);
	head.writeUInt16BE(2 + JPEG_XMP_HEADER.length + XMP.length, 2);
	return Buffer.concat([buf.subarray(0, at), head, JPEG_XMP_HEADER, XMP, buf.subarray(at)]);
}

/**
 * The same image with the mark inside.
 * @param {Uint8Array} bytes PNG or JPEG
 * @returns {Uint8Array} new bytes, or the input when it is another format, malformed or already marked
 */
export function markAiImage(bytes) {
	if (!bytes || bytes.byteLength < 4) return bytes;
	const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const png = buf.subarray(0, 8).equals(PNG_SIGNATURE);
	const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
	if ((!png && !jpeg) || hasAiMark(buf)) return bytes;
	const out = png ? markPng(buf) : markJpeg(buf);
	return out === buf ? bytes : out;
}
