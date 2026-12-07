// splat-fetch: stream a remote splat scene with real byte progress and a size
// budget the device can hold.
//
// `res.arrayBuffer()` gives the page nothing to show for a 300 MB capture and
// lets a phone fetch a file it will run out of memory decoding. Reading the body
// as a stream reports every chunk that lands, refuses a file over the budget
// from its Content-Length before a byte is kept, and stops mid-stream when a
// file without one runs past it. The refusal states the size, so the page can
// say exactly why and offer to load it anyway.

const MB = 1024 * 1024;
const PROGRESS_INTERVAL_MS = 100;

export class SplatFetchError extends Error {
	/**
	 * @param {string} message
	 * @param {'network'|'http'|'too_large'} kind
	 * @param {{ status?: number, bytes?: number|null, loaded?: number, budget?: number }} [extra]
	 */
	constructor(message, kind, extra = {}) {
		super(message);
		this.name = 'SplatFetchError';
		this.kind = kind;
		Object.assign(this, extra);
	}
}

/**
 * How many bytes of splat file this device can be trusted to decode. The file,
 * Spark's decoded copy and the GPU upload are all resident at once, so the cap
 * sits well under the device's memory. `deviceMemory` is Chromium-only and
 * capped at 8; without it a touch-first device gets the phone budget.
 */
export function splatByteBudget({ deviceMemory, coarsePointer = false } = {}) {
	const mem = Number(deviceMemory);
	if (Number.isFinite(mem) && mem > 0) {
		if (mem <= 1) return 128 * MB;
		if (mem <= 2) return 256 * MB;
		if (mem <= 4) return 512 * MB;
		return 1024 * MB;
	}
	return coarsePointer ? 256 * MB : 1024 * MB;
}

/** The budget for the browser this runs in. */
export function currentByteBudget() {
	const nav = typeof navigator !== 'undefined' ? navigator : {};
	let coarsePointer = false;
	try { coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; } catch { /* no media queries */ }
	return splatByteBudget({ deviceMemory: nav.deviceMemory, coarsePointer });
}

/** 8.6 MB, 1.4 GB, 512 KB: the units a person reads a download size in. */
export function formatBytes(n) {
	const bytes = Number(n) || 0;
	if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(1)} GB`;
	if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "12.3 of 32.8 MB · 37%" when the size is known, "12.3 MB received" when not. */
export function formatProgress({ loaded, total }) {
	if (total) return `${formatBytes(loaded)} of ${formatBytes(total)} · ${Math.min(100, Math.floor((loaded / total) * 100))}%`;
	return `${formatBytes(loaded)} received`;
}

function tooLarge(bytes, budget, loaded) {
	const size = bytes ? formatBytes(bytes) : `more than ${formatBytes(loaded)}`;
	return new SplatFetchError(
		`This scene is ${size}, over the ${formatBytes(budget)} this device can safely hold while decoding.`,
		'too_large',
		{ bytes: bytes || null, loaded, budget },
	);
}

/**
 * Fetch splat bytes with progress and a size budget.
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {AbortSignal} [opts.signal]       abort when a newer load starts or the page hides
 * @param {(p: {loaded: number, total: number|null}) => void} [opts.onProgress]
 * @param {number} [opts.maxBytes=Infinity] refuse anything larger, with its size
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {() => number} [opts.now]
 * @returns {Promise<{ buffer: ArrayBuffer, bytes: number, contentType: string|null }>}
 * @throws {SplatFetchError|DOMException} AbortError passes through untouched
 */
export async function fetchSplatBytes(url, {
	signal,
	onProgress,
	maxBytes = Infinity,
	fetchImpl = globalThis.fetch.bind(globalThis),
	now = () => Date.now(),
} = {}) {
	let res;
	try {
		res = await fetchImpl(url, { signal });
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new SplatFetchError(err?.message || 'Network error', 'network');
	}
	if (!res.ok) throw new SplatFetchError(`HTTP ${res.status}`, 'http', { status: res.status });

	// A compressed transfer states the compressed length, so it is only a lower
	// bound for the budget and no good as a percentage denominator.
	const encoding = (res.headers.get('content-encoding') || 'identity').toLowerCase();
	const declared = Number(res.headers.get('content-length'));
	const total = encoding === 'identity' && Number.isFinite(declared) && declared > 0 ? declared : null;
	const contentType = res.headers.get('content-type');
	if (total && total > maxBytes) {
		try { await res.body?.cancel(); } catch { /* already closed */ }
		throw tooLarge(total, maxBytes, 0);
	}

	if (!res.body?.getReader) {
		const buffer = await res.arrayBuffer();
		if (buffer.byteLength > maxBytes) throw tooLarge(buffer.byteLength, maxBytes, buffer.byteLength);
		onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength });
		return { buffer, bytes: buffer.byteLength, contentType };
	}

	const reader = res.body.getReader();
	// With a trusted length the bytes land straight in one buffer, so a 300 MB
	// scene never holds a second 300 MB copy while chunks are joined.
	let out = new Uint8Array(total || 4 * MB);
	let loaded = 0;
	let lastReport = -Infinity;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (loaded + value.byteLength > maxBytes) {
			try { await reader.cancel(); } catch { /* already closed */ }
			throw tooLarge(total, maxBytes, loaded + value.byteLength);
		}
		if (loaded + value.byteLength > out.byteLength) {
			const grown = new Uint8Array(Math.max(out.byteLength * 2, loaded + value.byteLength));
			grown.set(out.subarray(0, loaded));
			out = grown;
		}
		out.set(value, loaded);
		loaded += value.byteLength;
		const t = now();
		if (t - lastReport >= PROGRESS_INTERVAL_MS) {
			lastReport = t;
			onProgress?.({ loaded, total });
		}
	}
	onProgress?.({ loaded, total: total || loaded });
	const buffer = loaded === out.byteLength ? out.buffer : out.slice(0, loaded).buffer;
	return { buffer, bytes: loaded, contentType };
}
