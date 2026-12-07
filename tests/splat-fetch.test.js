// The viewer read remote scenes with res.arrayBuffer(): no byte progress, and a
// phone would download a file it then ran out of memory decoding. These pin
// the streaming reader that replaced it.
import { describe, expect, it, vi } from 'vitest';
import { fetchSplatBytes, formatBytes, formatProgress, splatByteBudget, SplatFetchError } from '../src/splat-fetch.js';

const MB = 1024 * 1024;

function streamResponse(chunks, { headers = {}, status = 200 } = {}) {
	let i = 0;
	const cancel = vi.fn(async () => {});
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: new Headers(headers),
		cancelled: cancel,
		body: {
			cancel,
			getReader: () => ({
				read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }),
				cancel,
			}),
		},
	};
}

const chunk = (n, fill = 1) => new Uint8Array(n).fill(fill);

describe('fetchSplatBytes', () => {
	it('reports real byte progress against the declared size and returns every byte', async () => {
		const res = streamResponse([chunk(100, 1), chunk(100, 2), chunk(56, 3)], { headers: { 'content-length': '256', 'content-type': 'application/octet-stream' } });
		let t = 0;
		const seen = [];
		const out = await fetchSplatBytes('https://x/s.splat', { fetchImpl: async () => res, onProgress: (p) => seen.push(p), now: () => (t += 200) });
		expect(out.bytes).toBe(256);
		expect(out.buffer.byteLength).toBe(256);
		expect(new Uint8Array(out.buffer)[255]).toBe(3);
		expect(out.contentType).toBe('application/octet-stream');
		expect(seen.map((p) => p.loaded)).toEqual([100, 200, 256, 256]);
		expect(seen.every((p) => p.total === 256)).toBe(true);
	});

	it('refuses a file over budget from its Content-Length, stating the size, before keeping a byte', async () => {
		const res = streamResponse([chunk(10)], { headers: { 'content-length': String(300 * MB) } });
		const err = await fetchSplatBytes('https://x/big.ply', { fetchImpl: async () => res, maxBytes: 256 * MB }).catch((e) => e);
		expect(err).toBeInstanceOf(SplatFetchError);
		expect(err.kind).toBe('too_large');
		expect(err.bytes).toBe(300 * MB);
		expect(err.message).toBe('This scene is 300.0 MB, over the 256.0 MB this device can safely hold while decoding.');
		expect(res.cancelled).toHaveBeenCalled();
	});

	it('stops mid-stream when a file with no length runs past the budget', async () => {
		const res = streamResponse([chunk(600), chunk(600), chunk(600)]);
		const err = await fetchSplatBytes('https://x/s.splat', { fetchImpl: async () => res, maxBytes: 1000 }).catch((e) => e);
		expect(err.kind).toBe('too_large');
		expect(err.loaded).toBe(1200);
		expect(err.message).toMatch(/^This scene is more than 1 KB, over the 1 KB/);
		expect(res.cancelled).toHaveBeenCalled();
	});

	it('does not trust a compressed Content-Length as the size', async () => {
		const res = streamResponse([chunk(5 * MB)], { headers: { 'content-length': '1000', 'content-encoding': 'gzip' } });
		const seen = [];
		const out = await fetchSplatBytes('https://x/s.splat', { fetchImpl: async () => res, onProgress: (p) => seen.push(p) });
		expect(out.bytes).toBe(5 * MB);
		expect(seen[0].total).toBe(null);
		expect(seen.at(-1)).toEqual({ loaded: 5 * MB, total: 5 * MB });
	});

	it('passes an abort through untouched and types HTTP and network failures', async () => {
		const abort = new DOMException('aborted', 'AbortError');
		await expect(fetchSplatBytes('https://x', { fetchImpl: async () => { throw abort; } })).rejects.toBe(abort);
		const http = await fetchSplatBytes('https://x', { fetchImpl: async () => streamResponse([], { status: 404 }) }).catch((e) => e);
		expect([http.kind, http.status]).toEqual(['http', 404]);
		const net = await fetchSplatBytes('https://x', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }).catch((e) => e);
		expect([net.kind, net.message]).toEqual(['network', 'Failed to fetch']);
	});

	it('still works on a body with no stream reader', async () => {
		const res = { ok: true, status: 200, headers: new Headers(), body: null, arrayBuffer: async () => new ArrayBuffer(64) };
		const out = await fetchSplatBytes('https://x', { fetchImpl: async () => res });
		expect(out.bytes).toBe(64);
	});
});

describe('splat byte budget and copy', () => {
	it('scales the budget to device memory, with a phone default when unknown', () => {
		expect(splatByteBudget({ deviceMemory: 0.5 })).toBe(128 * MB);
		expect(splatByteBudget({ deviceMemory: 2 })).toBe(256 * MB);
		expect(splatByteBudget({ deviceMemory: 4 })).toBe(512 * MB);
		expect(splatByteBudget({ deviceMemory: 8 })).toBe(1024 * MB);
		expect(splatByteBudget({ coarsePointer: true })).toBe(256 * MB);
		expect(splatByteBudget({})).toBe(1024 * MB);
	});

	it('formats sizes and progress the way a person reads them', () => {
		expect(formatBytes(512 * 1024)).toBe('512 KB');
		expect(formatBytes(8.6 * MB)).toBe('8.6 MB');
		expect(formatBytes(1.4 * 1024 * MB)).toBe('1.4 GB');
		expect(formatProgress({ loaded: 12.3 * MB, total: 32.8 * MB })).toBe('12.3 MB of 32.8 MB · 37%');
		expect(formatProgress({ loaded: 3 * MB, total: null })).toBe('3.0 MB received');
	});
});
