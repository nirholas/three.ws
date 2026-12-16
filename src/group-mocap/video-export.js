// The finished performance as a video file: the footage with its skeletons
// above the animated cast, or the cast alone, with the original sound.
//
// Every frame is drawn for its own timestamp and encoded with WebCodecs
// (through mediabunny), so the file is the same on a slow laptop and a fast
// desktop, and the sound lines up with the moves.

import { openFrames } from './frames.js';

const WIDTH = 1280;
const CODECS = ['avc', 'hevc', 'vp9', 'av1'];

const even = (v) => 2 * Math.round(v / 2);

export class VideoExportError extends Error {}

/**
 * @param {{ file: Blob, start: number, end: number, fps: number,
 *   footage: boolean, drawStage: (canvas: { width:number, height:number }, t: number) => CanvasImageSource,
 *   drawOverlay?: (ctx: CanvasRenderingContext2D, t: number, width: number, height: number) => void,
 *   onProgress?: (done: number) => void, signal?: AbortSignal }} opts
 * @returns {Promise<{ blob: Blob, ext: string }>}
 */
export async function exportVideo({ file, start, end, fps, footage, drawStage, drawOverlay, onProgress, signal }) {
	if (typeof VideoEncoder === 'undefined') {
		throw new VideoExportError('This browser cannot write video files. Use a current version of Chrome, Edge, Safari or Firefox.');
	}
	const mb = await import('mediabunny');
	const frames = footage ? await openFrames(file, { fps }) : null;
	const top = frames ? even((WIDTH * frames.height) / frames.width) : 0;
	// Portrait footage would push the cast off a normal screen, so it is capped
	// and centred.
	const topHeight = Math.min(top, 960);
	const stageHeight = even(WIDTH / (frames ? 2.2 : 16 / 9));
	const height = even(topHeight + stageHeight);
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = height;
	const ctx = canvas.getContext('2d');

	const mp4 = new mb.Mp4OutputFormat({ fastStart: 'in-memory' });
	const supported = mp4.getSupportedVideoCodecs();
	let codec = await mb.getFirstEncodableVideoCodec(CODECS.filter((c) => supported.includes(c)), { width: WIDTH, height });
	let format = mp4;
	if (!codec) {
		codec = 'vp8';
		format = new mb.WebMOutputFormat();
	}
	const output = new mb.Output({ format, target: new mb.BufferTarget() });
	const source = new mb.CanvasSource(canvas, { codec, bitrate: mb.QUALITY_HIGH, keyFrameInterval: 2 });
	output.addVideoTrack(source, { frameRate: fps });
	const sound = await openSound(mb, file, format);
	if (sound) output.addAudioTrack(sound.source);

	const first = Math.round(start * fps);
	const count = Math.max(1, Math.round((end - start) * fps));
	const indices = Array.from({ length: count }, (_, i) => first + i);
	try {
		await output.start();
		const picture = frames ? frames.read(indices.map((i) => Math.min(i, frames.frameCount - 1))) : null;
		for (let i = 0; i < count; i++) {
			if (signal?.aborted) throw new DOMException('Export cancelled.', 'AbortError');
			const t = indices[i] / fps;
			ctx.fillStyle = '#0a0a0a';
			ctx.fillRect(0, 0, WIDTH, height);
			if (picture) {
				const { value } = await picture.next();
				if (value) {
					const w = (topHeight * frames.width) / frames.height;
					ctx.save();
					ctx.translate((WIDTH - w) / 2, 0);
					ctx.drawImage(value.canvas, 0, 0, w, topHeight);
					drawOverlay?.(ctx, t, w, topHeight);
					ctx.restore();
				}
			}
			ctx.drawImage(drawStage({ width: WIDTH, height: stageHeight }, t), 0, topHeight, WIDTH, stageHeight);
			await source.add(i / fps, 1 / fps);
			onProgress?.((i + 1) / count);
		}
		await picture?.return?.();
		source.close();
		await sound?.write(start, start + count / fps);
		await output.finalize();
	} catch (err) {
		await output.cancel().catch(() => {});
		throw err;
	} finally {
		frames?.close();
		sound?.close();
	}
	const ext = format === mp4 ? 'mp4' : 'webm';
	return { blob: new Blob([output.target.buffer], { type: `video/${ext}` }), ext };
}

// The clip's own audio track, or null when it has none or the browser cannot
// decode it. A silent export is still a good export.
async function openSound(mb, file, format) {
	try {
		const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
		const track = await input.getPrimaryAudioTrack();
		if (!track || typeof AudioEncoder === 'undefined' || !(await track.canDecode())) {
			input.dispose?.();
			return null;
		}
		const codec = await mb.getFirstEncodableAudioCodec(
			format.getSupportedAudioCodecs().filter((c) => c === 'aac' || c === 'opus'),
			{ numberOfChannels: track.numberOfChannels, sampleRate: track.sampleRate },
		);
		if (!codec) {
			input.dispose?.();
			return null;
		}
		const sink = new mb.AudioBufferSink(track);
		const source = new mb.AudioBufferSource({ codec, bitrate: mb.QUALITY_HIGH });
		return {
			source,
			async write(from, to) {
				for await (const { buffer, timestamp } of sink.buffers(from, to)) {
					const part = clipBuffer(buffer, timestamp, from, to);
					if (part) await source.add(part);
				}
				source.close();
			},
			close: () => input.dispose?.(),
		};
	} catch {
		return null;
	}
}

// Cut the part of a decoded buffer that falls inside [from, to].
function clipBuffer(buffer, timestamp, from, to) {
	const rate = buffer.sampleRate;
	const a = Math.max(0, Math.round((from - timestamp) * rate));
	const b = Math.min(buffer.length, Math.round((to - timestamp) * rate));
	if (b <= a) return null;
	if (a === 0 && b === buffer.length) return buffer;
	const out = new AudioBuffer({ length: b - a, numberOfChannels: buffer.numberOfChannels, sampleRate: rate });
	for (let c = 0; c < buffer.numberOfChannels; c++) {
		out.copyToChannel(buffer.getChannelData(c).subarray(a, b), c);
	}
	return out;
}
