// Every generated image leaves with the IPTC "made by AI" mark, and still
// decodes to exactly the same pixels. Checked with sharp, a real decoder.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { AI_SOURCE_TYPE, hasAiMark, markAiImage } from '../api/_lib/ai-image-mark.js';

const puts = [];
vi.mock('../api/_lib/r2.js', () => ({
	putObject: async (o) => void puts.push(o),
	cdnUrl: (k) => `https://three.ws/cdn/${k}`,
	isStorageInfrastructureError: () => false,
}));

const picture = sharp({ create: { width: 40, height: 24, channels: 3, background: { r: 200, g: 40, b: 90 }, noise: { type: 'gaussian', mean: 120, sigma: 30 } } });
const pixels = (b) => sharp(b).raw().toBuffer();

describe('markAiImage', () => {
	it.each([
		['png', () => picture.clone().png().toBuffer()],
		['jpeg', () => picture.clone().jpeg().toBuffer()],
		['jpeg with Exif', () => picture.clone().withExif({ IFD0: { Artist: 'x' } }).jpeg().toBuffer()],
	])('marks a %s without changing a pixel', async (_n, make) => {
		const before = await make();
		const after = markAiImage(before);
		expect(hasAiMark(before)).toBe(false);
		const meta = await sharp(after).metadata();
		// The decoder itself finds the packet, so it sits where readers look.
		expect(meta.xmp.toString('utf8')).toContain(`DigitalSourceType="${AI_SOURCE_TYPE}"`);
		expect([meta.width, meta.height]).toEqual([40, 24]);
		expect((await pixels(after)).equals(await pixels(before))).toBe(true);
	});

	it('keeps the Exif block it found', async () => {
		const before = await picture.clone().withExif({ IFD0: { Artist: 'Ada' } }).jpeg().toBuffer();
		expect((await sharp(markAiImage(before)).metadata()).exif.toString('latin1')).toContain('Ada');
	});

	it('marks once, and works on a plain Uint8Array view into a larger buffer', async () => {
		const png = await picture.clone().png().toBuffer();
		const once = markAiImage(png);
		expect(markAiImage(once)).toBe(once);
		const big = new Uint8Array(png.length + 20);
		big.set(png, 10);
		expect(Buffer.from(markAiImage(big.subarray(10, 10 + png.length))).equals(once)).toBe(true);
	});

	it('returns anything it cannot mark unchanged', async () => {
		const webp = await picture.clone().webp().toBuffer();
		const cutPng = (await picture.clone().png().toBuffer()).subarray(0, 20);
		const badJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0x00]);
		for (const b of [webp, cutPng, badJpeg, Buffer.from('<html>'), Buffer.alloc(0), null]) expect(markAiImage(b)).toBe(b);
	});
});

describe('persistImageBytes', () => {
	it('marks an image a model made, and never a photo someone sent', async () => {
		const { persistImageBase64, persistImageBytes } = await import('../api/_lib/image-persist.js');
		const png = await picture.clone().png().toBuffer();
		await persistImageBytes(png, { generated: true });
		await persistImageBase64(png.toString('base64'), { generated: true });
		await persistImageBytes(png);
		expect(puts.map((p) => hasAiMark(p.body))).toEqual([true, true, false]);
		expect(puts[0].contentType).toBe('image/png');
	});

	it('is asked for by every lane that generates an image', () => {
		for (const f of ['api/_mcp3d/text-to-image.js', 'api/_lib/forge-reference-image.js', 'api/_providers/livepeer.js']) {
			const calls = readFileSync(f, 'utf8').match(/await persistImage(?:Bytes|Base64)\([^;]*?\)/g);
			expect(calls.length, f).toBeGreaterThan(0);
			for (const c of calls) expect(c, f).toContain('generated: true');
		}
	});
});
