// The bodycam's evidence chain and HUD text (src/bodycam/bodycam-core.js).
// The chain is the whole point of the feature: these tests build real chains
// over real bytes with Web Crypto and prove that every way of tampering with a
// file (flip a byte, trim, reorder, swap the header) is caught, and that a
// server receipt only vouches for footage whose head it actually matches.
import { describe, it, expect } from 'vitest';
import {
	MANIFEST_FORMAT,
	buildManifest,
	canonicalJson,
	createHashChain,
	fitRecordingSize,
	formatElapsed,
	formatGrid,
	formatHudTimestamp,
	hudLines,
	isRecordingId,
	matchReceipts,
	newRecordingId,
	pickBodycamMime,
	unitIdFor,
	verifyRecording,
} from '../src/bodycam/bodycam-core.js';

const HEADER = {
	recordingId: 'bc_mj2k3l4m0123456789ab',
	unit: 'TWS-ALICE-0412',
	source: 'world',
	location: 'MAINLAND · PARK',
	startedAt: '2026-12-11T20:41:07.000Z',
	mime: 'video/webm;codecs=vp9,opus',
	width: 1280,
	height: 720,
	fps: 30,
	audio: true,
};

function chunk(n, size = 1000) {
	const b = new Uint8Array(size);
	for (let i = 0; i < size; i++) b[i] = (i * 31 + n * 7) & 0xff;
	return b;
}

async function record(parts, header = HEADER) {
	const chain = createHashChain(header);
	for (const p of parts) chain.add(p);
	const settled = await chain.settle();
	const manifest = buildManifest({
		header: chain.header,
		genesis: await chain.genesis,
		chain: settled,
		endedAt: '2026-12-11T20:41:10.000Z',
		durationMs: parts.length * 1000,
	});
	const file = new Blob(parts);
	return { manifest, file, settled };
}

describe('HUD text', () => {
	it('stamps UTC regardless of the local timezone', () => {
		expect(formatHudTimestamp(new Date('2026-12-11T20:41:07.900Z'))).toBe('2026-12-11 20:41:07 UTC');
		expect(formatHudTimestamp('2026-01-02T03:04:05Z')).toBe('2026-01-02 03:04:05 UTC');
	});

	it('formats elapsed time and never goes negative', () => {
		expect(formatElapsed(0)).toBe('00:00:00');
		expect(formatElapsed(61_999)).toBe('00:01:01');
		expect(formatElapsed(3_723_000)).toBe('01:02:03');
		expect(formatElapsed(-5)).toBe('00:00:00');
		expect(formatElapsed(NaN)).toBe('00:00:00');
	});

	it('derives a stable unit id that distinguishes similar names', () => {
		expect(unitIdFor('alice')).toMatch(/^TWS-ALICE-\d{4}$/);
		expect(unitIdFor('alice')).toBe(unitIdFor('Alice'));
		expect(unitIdFor('alicebobcarol')).not.toBe(unitIdFor('alicebobcarl'));
		expect(unitIdFor('alicebobcarol').startsWith('TWS-ALICEBOB-')).toBe(true);
		expect(unitIdFor('')).toMatch(/^TWS-GUEST-\d{4}$/);
		expect(unitIdFor('💀💀')).toMatch(/^TWS-GUEST-\d{4}$/);
	});

	it('formats a signed fixed-width grid reference', () => {
		expect(formatGrid(12.44, -3.06)).toBe('+012.4 / -003.1');
		expect(formatGrid(0, 0)).toBe('+000.0 / +000.0');
		expect(formatGrid(NaN, -1234.5)).toBe('+000.0 / -1234.5');
	});

	it('lays out the four corners, with time left counting down', () => {
		const lines = hudLines({
			unit: 'TWS-ALICE-0412',
			now: new Date('2026-12-11T20:41:07Z'),
			elapsedMs: 65_000,
			location: 'MAINLAND · PARK',
			grid: '+001.0 / +002.0',
			audio: false,
			recording: true,
			maxMs: 30 * 60 * 1000,
		});
		expect(lines.topLeft).toEqual(['● REC  00:01:05', 'TWS-ALICE-0412']);
		expect(lines.topRight).toEqual(['2026-12-11 20:41:07 UTC', 'AUDIO OFF']);
		expect(lines.bottomLeft).toEqual(['MAINLAND · PARK', 'GRID +001.0 / +002.0']);
		expect(lines.bottomRight).toEqual(['THREE.WS BODYCAM', '00:28:55 LEFT']);
	});

	it('keeps recording sizes under the cap and even', () => {
		expect(fitRecordingSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
		expect(fitRecordingSize(1281, 721)).toEqual({ width: 1282, height: 722 });
		expect(fitRecordingSize(0, 0)).toEqual({ width: 2, height: 2 });
	});
});

describe('recorder format', () => {
	const fakeMR = (supported) => ({ isTypeSupported: (t) => supported.includes(t) });

	it('prefers MP4 and names the audio codec when there is audio', () => {
		const MR = fakeMR(['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm']);
		expect(pickBodycamMime(MR, { audio: true })).toBe('video/mp4;codecs=avc1,mp4a.40.2');
	});

	it('falls back to WebM (Firefox) and to the bare container', () => {
		expect(pickBodycamMime(fakeMR(['video/webm;codecs=vp8,opus']), { audio: true })).toBe('video/webm;codecs=vp8,opus');
		expect(pickBodycamMime(fakeMR(['video/webm']), { audio: false })).toBe('video/webm');
		expect(pickBodycamMime(fakeMR([]), { audio: false })).toBe('');
	});

	it('reports no recorder at all as null', () => {
		expect(pickBodycamMime(undefined)).toBeNull();
	});
});

describe('evidence chain', () => {
	it('verifies an untouched recording and exposes every prefix head', async () => {
		const parts = [chunk(0), chunk(1, 777), chunk(2, 1500)];
		const { manifest, file } = await record(parts);
		expect(manifest.format).toBe(MANIFEST_FORMAT);
		expect(manifest.bytes).toBe(1000 + 777 + 1500);
		const res = await verifyRecording(file, manifest);
		expect(res.ok).toBe(true);
		expect(res.head).toBe(manifest.chainHead);
		expect(res.prefixHeads).toHaveLength(4);
		expect(res.prefixHeads[0]).toBe(manifest.genesis);
		expect(res.prefixHeads[3]).toBe(manifest.chainHead);
	});

	it('accepts the file as raw bytes too', async () => {
		const parts = [chunk(0), chunk(1)];
		const { manifest } = await record(parts);
		const bytes = new Uint8Array(2000);
		bytes.set(parts[0], 0);
		bytes.set(parts[1], 1000);
		expect((await verifyRecording(bytes, manifest)).ok).toBe(true);
	});

	it('catches a single flipped byte and names the chunk', async () => {
		const parts = [chunk(0), chunk(1), chunk(2)];
		const { manifest } = await record(parts);
		const tampered = parts.map((p) => p.slice());
		tampered[1][500] ^= 0x01;
		const res = await verifyRecording(new Blob(tampered), manifest);
		expect(res.ok).toBe(false);
		expect(res.badChunk).toBe(1);
		expect(res.reason).toContain('1000');
	});

	it('catches a trimmed file', async () => {
		const parts = [chunk(0), chunk(1), chunk(2)];
		const { manifest } = await record(parts);
		const res = await verifyRecording(new Blob(parts.slice(0, 2)), manifest);
		expect(res.ok).toBe(false);
		expect(res.reason).toMatch(/2000 bytes.*3000/);
	});

	it('catches reordered chunks even when the chunk list is reordered to match', async () => {
		const parts = [chunk(0), chunk(1), chunk(2)];
		const { manifest } = await record(parts);
		const swapped = [parts[1], parts[0], parts[2]];
		const forged = { ...manifest, chunks: [manifest.chunks[1], manifest.chunks[0], manifest.chunks[2]] };
		const res = await verifyRecording(new Blob(swapped), forged);
		expect(res.ok).toBe(false);
		expect(res.reason).toMatch(/reordered or edited/);
	});

	it('catches an edited header (a changed start time or location)', async () => {
		const { manifest, file } = await record([chunk(0)]);
		const forged = { ...manifest, header: { ...manifest.header, startedAt: '2026-12-10T00:00:00.000Z' } };
		const res = await verifyRecording(file, forged);
		expect(res.ok).toBe(false);
		expect(res.reason).toMatch(/header was edited/);
	});

	it('the head depends on the header, so the same bytes from another unit differ', async () => {
		const parts = [chunk(0)];
		const a = await record(parts);
		const b = await record(parts, { ...HEADER, unit: 'TWS-BOB-0001' });
		expect(a.manifest.chainHead).not.toBe(b.manifest.chainHead);
	});

	it('rejects a document that is not a bodycam manifest', async () => {
		const res = await verifyRecording(new Blob([chunk(0)]), { format: 'something-else' });
		expect(res).toEqual({ ok: false, reason: 'not a three.ws bodycam manifest' });
	});

	it('serialises out-of-order add() calls in call order', async () => {
		const parts = [chunk(0), chunk(1), chunk(2)];
		const chain = createHashChain(HEADER);
		await Promise.all(parts.map((p) => chain.add(p)));
		const settled = await chain.settle();
		const ref = await record(parts);
		expect(settled.head).toBe(ref.manifest.chainHead);
		expect(chain.length).toBe(3);
	});

	it('canonical JSON ignores key order', () => {
		expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe(
			canonicalJson({ a: { c: [3, { e: 0, f: 1 }], d: 2 }, b: 1 }),
		);
	});
});

describe('server receipts', () => {
	it('only counts receipts whose head matches the chain at that length', async () => {
		const parts = [chunk(0), chunk(1), chunk(2), chunk(3)];
		const { manifest, file } = await record(parts);
		const { prefixHeads } = await verifyRecording(file, manifest);
		const receipts = [
			{ head: prefixHeads[4], chunks: 4, receivedAt: '2026-12-11T20:41:12Z', final: true },
			{ head: prefixHeads[2], chunks: 2, receivedAt: '2026-12-11T20:41:09Z' },
			// A head from some other recording, claimed at this length: ignored.
			{ head: 'a'.repeat(64), chunks: 3, receivedAt: '2026-12-11T20:41:10Z' },
			// A real head claimed at the wrong length: ignored.
			{ head: prefixHeads[1], chunks: 3, receivedAt: '2026-12-11T20:41:10Z' },
			{ head: prefixHeads[4], chunks: 99, receivedAt: '2026-12-11T20:41:10Z' },
		];
		const matched = matchReceipts(prefixHeads, receipts, 4000);
		expect(matched.map((r) => r.chunks)).toEqual([2, 4]);
		expect(matched[0]).toMatchObject({ coversAll: false, coveredMs: 2000 });
		expect(matched[1]).toMatchObject({ coversAll: true, coveredMs: 4000, final: true });
	});
});

describe('recording ids', () => {
	it('mints ids the server accepts', () => {
		const id = newRecordingId(Date.UTC(2026, 11, 11));
		expect(isRecordingId(id)).toBe(true);
		expect(isRecordingId('bc_x')).toBe(false);
		expect(isRecordingId("bc_mj2k3l4m'; drop")).toBe(false);
	});
});
