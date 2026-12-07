// splat-files: names, types and a light format sniff for splat scenes.
//
// Pure helpers with no Spark import, so the Splat Viewer can name a download
// and pick a still-preview decoder on a browser that never loads the renderer
// (no WebGL2, see src/splat-capability.js).
//
// Spark's SplatFileType values are the strings below ('ply', 'spz', ...), so a
// type sniffed by Spark and one sniffed here are interchangeable.

const EXTENSION_BY_TYPE = Object.freeze({
	ply: 'ply',
	spz: 'spz',
	splat: 'splat',
	ksplat: 'ksplat',
	pcsogszip: 'sog',
	pcsogs: 'json',
	rad: 'rad',
});

// PLY has no IANA registration; application/x-ply is what the platform stores
// PLY splats as (api/_lib/splat-avatar-store.js, workers/model-triposplat).
// A bundled .sog is a zip. The rest are raw arrays with no registered type.
const MIME_BY_EXTENSION = Object.freeze({
	ply: 'application/x-ply',
	sog: 'application/zip',
	json: 'application/json',
});

const KNOWN_EXTENSIONS = new Set(Object.values(EXTENSION_BY_TYPE));

/** File extension (no dot) for a Spark SplatFileType value; 'splat' when unknown. */
export function splatExtension(fileType) {
	return EXTENSION_BY_TYPE[String(fileType || '').toLowerCase()] || 'splat';
}

/** Content type a download of this format should carry. */
export function splatMimeType(fileType) {
	return MIME_BY_EXTENSION[splatExtension(fileType)] || 'application/octet-stream';
}

function safeDecode(s) {
	try { return decodeURIComponent(s); } catch { return s; }
}

/**
 * A download name whose extension matches the bytes. A URL's last segment can
 * carry no extension (`/file/abc123`), a query string, or the wrong one, and a
 * file saved as `abc123` opens in nothing.
 */
export function splatDownloadName(name, fileType) {
	const ext = splatExtension(fileType);
	let base = safeDecode(String(name || '').split(/[?#]/)[0].split('/').pop() || '')
		.replace(/[^\w.\- ()]+/g, '-')
		.replace(/^[.\-\s]+/, '')
		.trim();
	if (!base) return `splat.${ext}`;
	const dot = base.lastIndexOf('.');
	const current = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
	if (current === ext) return base;
	if (KNOWN_EXTENSIONS.has(current)) base = base.slice(0, dot);
	return `${base}.${ext}`;
}

/**
 * Sniff the container without Spark: magic bytes first, then the name, then the
 * headerless antimatter15 `.splat` layout. Used only where Spark is not loaded.
 */
export function sniffSplatFileType(name, buffer) {
	const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
	const n = String(name || '').toLowerCase().split(/[?#]/)[0];
	if (head[0] === 0x70 && head[1] === 0x6c && head[2] === 0x79 && head[3] === 0x0a) return 'ply';
	if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'pcsogszip';
	if (head[0] === 0x1f && head[1] === 0x8b) return 'spz';
	if (n.endsWith('.ksplat')) return 'ksplat';
	if (n.endsWith('.spz')) return 'spz';
	if (n.endsWith('.sog')) return 'pcsogszip';
	if (n.endsWith('.ply')) return 'ply';
	return 'splat';
}
