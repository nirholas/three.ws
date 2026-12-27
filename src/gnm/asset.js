// Loader for public/gnm/gnm-head-v3.bin, the browser pack of Google's GNM Head
// model (Apache-2.0) written by scripts/gnm/convert.py. The file format is
// documented at the top of that script.

const MAGIC = 0x484d4e47; // "GNMH" little-endian
const SUPPORTED_FORMAT = 1;

export const GNM_ASSET_URL = '/gnm/gnm-head-v3.bin';

async function inflateRaw(bytes) {
	if (typeof DecompressionStream !== 'function') {
		throw new Error('This browser cannot unpack the model (DecompressionStream is missing). Update to a current browser.');
	}
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function decodeSection(payload, section) {
	const { offset, length, encoding, dtype, shape } = section;
	const buffer = payload.buffer;
	const base = payload.byteOffset + offset;
	if (encoding === 'raw') {
		if (dtype === 'float32') return new Float32Array(buffer, base, length / 4);
		if (dtype === 'uint16') return new Uint16Array(buffer, base, length / 2);
		if (dtype === 'uint8') return new Uint8Array(buffer, base, length);
		throw new Error(`Unsupported dtype ${dtype} in ${section.name}`);
	}
	if (encoding === 'unorm16') {
		const q = new Uint16Array(buffer, base, length / 2);
		const out = new Float32Array(q.length);
		for (let i = 0; i < q.length; i++) out[i] = q[i] / 65535;
		return out;
	}
	if (encoding === 'i16-delta-split') {
		// Stored [K, 3, n] as low-byte plane then high-byte plane, delta coded
		// along n. Decoded to [K, n, 3] floats (vertex-interleaved) for skinning.
		const [K, axes, n] = shape;
		const count = K * axes * n;
		const lo = new Uint8Array(buffer, base, count);
		const hi = new Uint8Array(buffer, base + count, count);
		const out = new Float32Array(count);
		const step = section.step;
		for (let k = 0; k < K; k++) {
			for (let a = 0; a < axes; a++) {
				const src = (k * axes + a) * n;
				const dst = k * n * axes + a;
				let acc = 0;
				for (let v = 0; v < n; v++) {
					const i = src + v;
					let d = lo[i] | (hi[i] << 8);
					if (d & 0x8000) d -= 0x10000;
					acc += d;
					out[dst + v * axes] = acc * step;
				}
			}
		}
		return out;
	}
	throw new Error(`Unsupported encoding ${encoding} in ${section.name}`);
}

/**
 * Parses a GNM browser pack.
 * @param {ArrayBuffer} buffer whole file contents
 * @returns {Promise<{header: object, sections: Record<string, Float32Array|Uint16Array|Uint8Array>}>}
 */
export async function parseGnmAsset(buffer) {
	const view = new DataView(buffer);
	if (buffer.byteLength < 12 || view.getUint32(0, true) !== MAGIC) {
		throw new Error('Not a GNM Head pack (bad magic). The model file may be missing or corrupted.');
	}
	const version = view.getUint32(4, true);
	if (version !== SUPPORTED_FORMAT) throw new Error(`Unsupported GNM pack format ${version}`);
	const headerLength = view.getUint32(8, true);
	const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, headerLength)));
	const payload = await inflateRaw(new Uint8Array(buffer, 12 + headerLength));
	if (payload.byteLength !== header.payload.inflatedBytes) {
		throw new Error('The GNM Head pack is truncated. Reload the page to download it again.');
	}
	const sections = {};
	for (const section of header.sections) sections[section.name] = decodeSection(payload, section);
	return { header, sections };
}

/**
 * Downloads and parses the pack, reporting download progress.
 * @param {{url?: string, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal}} [opts]
 */
export async function loadGnmAsset({ url = GNM_ASSET_URL, onProgress, signal } = {}) {
	const res = await fetch(url, { signal });
	if (!res.ok) throw new Error(`Could not download the head model (HTTP ${res.status}).`);
	const total = Number(res.headers.get('content-length')) || 0;
	if (!res.body || !onProgress) return parseGnmAsset(await res.arrayBuffer());
	const reader = res.body.getReader();
	const chunks = [];
	let loaded = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		loaded += value.byteLength;
		onProgress(loaded, total);
	}
	const bytes = new Uint8Array(loaded);
	let at = 0;
	for (const c of chunks) {
		bytes.set(c, at);
		at += c.byteLength;
	}
	return parseGnmAsset(bytes.buffer);
}
