// The TripoSR weights this page runs, pinned to one revision and checked by hash.
//
// ONNX export: https://huggingface.co/cgb/triposr-onnx-webgpu (MIT), made from
// https://huggingface.co/stabilityai/TripoSR (MIT). The visitor's browser fetches
// them once, from the copy in our own storage, and keeps them in the Cache API.
// Hugging Face, where the copy came from, serves any part ours cannot.

const REVISION = '6f63d20348a169e9a2f04bdd8c520816dd3200e0';
const UPSTREAM = `https://huggingface.co/cgb/triposr-onnx-webgpu/resolve/${REVISION}/`;
const OWN = `/cdn/forge-local/triposr/${REVISION}/`;

export const MODEL_FILES = Object.freeze({
	graph: Object.freeze({
		name: 'triplane_q8.onnx',
		bytes: 885_712,
		sha256: '7721f5a45e79e02de8c6e909c21fb8e922fd0b594038a8fc1cfefa42c79ad6d5',
	}),
	weights: Object.freeze({
		name: 'triplane_q8.onnx.data',
		bytes: 483_785_728,
		sha256: '50bf9b1c1218dc2c7fb6051d0d2cb7a48a1c5f75cc86e67a9d0e09a931298e35',
	}),
	decoder: Object.freeze({
		name: 'decoder.onnx',
		bytes: 173_796,
		sha256: '6ff43581f1d2b46aa61764c2729a8d33985b51cb6c8088cf36ffee3fd70355eb',
	}),
});

export const MODEL_BYTES = Object.values(MODEL_FILES).reduce((sum, f) => sum + f.bytes, 0);
export const MODEL_CACHE = `three-ws-forge-local-${REVISION.slice(0, 8)}`;
// Saved piece by piece, so a dropped connection resumes instead of starting over.
export const PART_BYTES = 32 * 1024 * 1024;

/** The byte ranges a file is fetched and stored in. */
export function partsOf(file) {
	const parts = [];
	for (let start = 0; start < file.bytes; start += PART_BYTES) {
		const end = Math.min(file.bytes, start + PART_BYTES);
		parts.push({ start, end, key: `${UPSTREAM}${file.name}?part=${start}-${end}` });
	}
	return parts;
}

async function openCache() {
	try {
		return await caches.open(MODEL_CACHE);
	} catch {
		return null; // storage blocked (private mode): download every time
	}
}

/** Bytes of the model already on this device, 0..MODEL_BYTES. */
export async function savedModelBytes() {
	const cache = await openCache();
	if (!cache) return 0;
	const keys = new Set((await cache.keys()).map((r) => r.url));
	let saved = 0;
	for (const file of Object.values(MODEL_FILES)) {
		for (const part of partsOf(file)) if (keys.has(part.key)) saved += part.end - part.start;
	}
	return saved;
}

export async function removeSavedModel() {
	return caches.delete(MODEL_CACHE);
}

export class ModelDownloadError extends Error {
	constructor(message, code = 'model_download') {
		super(message);
		this.name = 'ModelDownloadError';
		this.code = code;
	}
}

// Where a part can come from, in order. Our CDN ignores Range and sends the whole
// object, so in our storage each part of a large file is an object of its own.
const SOURCES = [
	(file, part) => fetch(OWN + file.name + (part.end - part.start === file.bytes ? '' : `.${part.start}-${part.end}`)),
	(file, part) => fetch(UPSTREAM + file.name, { headers: { range: `bytes=${part.start}-${part.end - 1}` } }),
];

async function fetchPartFrom(source, file, part, onBytes) {
	let res;
	try {
		res = await source(file, part);
	} catch {
		throw new ModelDownloadError('The model download was interrupted.');
	}
	if (!res.ok) {
		await res.body?.cancel();
		throw new ModelDownloadError(`The model host answered HTTP ${res.status}.`);
	}
	const out = new Uint8Array(part.end - part.start);
	const reader = res.body.getReader();
	let at = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (at + value.length > out.length) throw new ModelDownloadError('The model host sent more data than expected.');
			out.set(value, at);
			at += value.length;
			onBytes(value.length);
		}
	} catch (err) {
		throw err instanceof ModelDownloadError ? err : new ModelDownloadError('The model download was interrupted.');
	}
	if (at !== out.length) throw new ModelDownloadError('The model download was cut short.');
	return out;
}

async function fetchPart(file, part, onBytes) {
	let failure;
	for (const source of SOURCES) {
		let counted = 0;
		try {
			return await fetchPartFrom(source, file, part, (n) => {
				counted += n;
				onBytes(n);
			});
		} catch (err) {
			failure = err;
			onBytes(-counted); // the next host sends this part from its start
		}
	}
	throw failure;
}

async function sha256(bytes) {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * One model file, from the cache where it is saved and the network where it is
 * not. `onBytes(n, fromCache)` reports real bytes as they arrive.
 */
export async function loadModelFile(file, onBytes = () => {}) {
	const cache = await openCache();
	const bytes = new Uint8Array(file.bytes);
	for (const part of partsOf(file)) {
		const hit = await cache?.match(part.key);
		if (hit) {
			const saved = new Uint8Array(await hit.arrayBuffer());
			if (saved.length === part.end - part.start) {
				bytes.set(saved, part.start);
				onBytes(saved.length, true);
				continue;
			}
		}
		const got = await fetchPart(file, part, (n) => onBytes(n, false));
		bytes.set(got, part.start);
		try {
			await cache?.put(part.key, new Response(got, { headers: { 'content-type': 'application/octet-stream' } }));
		} catch {
			// Out of storage: the model still runs this time, and downloads again next time.
		}
	}
	if ((await sha256(bytes)) !== file.sha256) {
		for (const part of partsOf(file)) await cache?.delete(part.key);
		throw new ModelDownloadError('The downloaded model did not match its checksum.', 'model_checksum');
	}
	return bytes;
}
