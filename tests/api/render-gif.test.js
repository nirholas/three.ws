// renderGlbToGifCpu: the GIF encoder behind /api/render/animate?format=gif.
//
// This one runs the real software rasterizer on a real GLB (public/avatars/fox.glb,
// handed over through the model fetcher so nothing touches the network) and
// reads the GIF back at byte level: the header, the loop extension, the frame
// count, the delay and whether a transparent background survived as GIF
// transparency. The route's own contract is in render-animate.test.js.

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const FOX = readFileSync(new URL('../../public/avatars/fox.glb', import.meta.url));

vi.mock('../../api/_lib/fetch-model.js', () => ({
	fetchModel: vi.fn(async () => ({ bytes: new Uint8Array(FOX) })),
	suppliedModelBytes: (bytes) => bytes,
}));

/** Walk a GIF's blocks and report what a player would see. */
function readGif(buf) {
	const info = { header: buf.subarray(0, 6).toString('latin1'), width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), frames: 0, delays: [], transparent: [], loops: null };
	let pos = 13;
	if (buf[10] & 0x80) pos += 3 * (1 << ((buf[10] & 7) + 1));
	while (pos < buf.length) {
		const block = buf[pos];
		if (block === 0x3b) break;
		if (block === 0x21) {
			const label = buf[pos + 1];
			if (label === 0xf9) {
				info.delays.push(buf.readUInt16LE(pos + 4));
				info.transparent.push((buf[pos + 3] & 1) === 1);
			}
			if (label === 0xff && buf.subarray(pos + 3, pos + 14).toString('latin1') === 'NETSCAPE2.0') {
				info.loops = buf.readUInt16LE(pos + 16);
			}
			pos += 2;
			while (buf[pos] !== 0) pos += buf[pos] + 1;
			pos += 1;
		} else if (block === 0x2c) {
			info.frames += 1;
			const packed = buf[pos + 9];
			pos += 10;
			if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
			pos += 1;
			while (buf[pos] !== 0) pos += buf[pos] + 1;
			pos += 1;
		} else {
			throw new Error(`unexpected GIF block 0x${block.toString(16)} at ${pos}`);
		}
	}
	return info;
}

describe('renderGlbToGifCpu', () => {
	it('draws a looping turntable GIF with one frame per requested frame', async () => {
		const { renderGlbToGifCpu } = await import('../../api/_lib/render-cpu.js');
		const gif = await renderGlbToGifCpu({ glbUrl: 'https://three.ws/avatars/fox.glb', width: 96, height: 96, frames: 6, fps: 12, spin: 360, background: '#101010', supersample: 1 });
		const info = readGif(gif);
		expect(info.header).toBe('GIF89a');
		expect([info.width, info.height]).toEqual([96, 96]);
		expect(info.frames).toBe(6);
		expect(info.loops).toBe(0);
		// 12 fps is 83 ms, which GIF rounds to the nearest 10 ms: 8 hundredths.
		expect(info.delays.every((d) => d === 8)).toBe(true);
		expect(info.transparent.some(Boolean)).toBe(false);
	}, 60_000);

	it('keeps a transparent background as GIF transparency', async () => {
		const { renderGlbToGifCpu } = await import('../../api/_lib/render-cpu.js');
		const gif = await renderGlbToGifCpu({ glbUrl: 'https://three.ws/avatars/fox.glb', width: 96, height: 96, frames: 3, fps: 10, spin: 360, background: 'transparent', supersample: 1 });
		const info = readGif(gif);
		expect(info.frames).toBe(3);
		expect(info.transparent.every(Boolean)).toBe(true);
	}, 60_000);

	it('refuses a call with no model', async () => {
		const { renderGlbToGifCpu } = await import('../../api/_lib/render-cpu.js');
		await expect(renderGlbToGifCpu({ frames: 2 })).rejects.toMatchObject({ code: 'invalid_args' });
	});
});
