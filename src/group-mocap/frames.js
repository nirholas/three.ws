// Exact video frames, in order, without playing the clip.
//
// WebCodecs (through mediabunny) decodes each requested timestamp directly, so
// the result does not depend on how fast the device is. A browser that cannot
// decode the file that way falls back to seeking a <video> element.

export const MAX_SECONDS = 90;
const LONG_EDGE = 1920;

function fit(width, height) {
	const s = Math.min(1, LONG_EDGE / Math.max(width, height));
	return { width: Math.round(width * s), height: Math.round(height * s) };
}

export class FrameError extends Error {
	constructor(message) {
		super(message);
		this.code = 'video';
	}
}

/**
 * Open a local video for frame-accurate reading.
 * @param {Blob} file
 * @param {{ fps?: number, start?: number, seconds?: number }} [opts]
 * @returns {Promise<{ width:number, height:number, fps:number, frameCount:number,
 *   duration:number, truncated:boolean,
 *   read: (indices: number[]) => AsyncGenerator<{ index:number, canvas: CanvasImageSource }>,
 *   close: () => void }>}
 */
export async function openFrames(file, { fps = 30, seconds = MAX_SECONDS } = {}) {
	const limit = Math.min(MAX_SECONDS, seconds);
	return (await openWithCodecs(file, fps, limit)) || openWithElement(file, fps, limit);
}

async function openWithCodecs(file, maxFps, limit) {
	if (typeof VideoDecoder === 'undefined') return null;
	try {
		const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await import('mediabunny');
		const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
		const track = await input.getPrimaryVideoTrack();
		if (!track || !(await track.canDecode())) {
			input.dispose?.();
			return null;
		}
		const first = await track.getFirstTimestamp();
		const full = (await track.computeDuration()) - first;
		const stats = await track.computePacketStats(120);
		// A 24 fps film stays 24: resampling it to 30 would only repeat frames.
		const fps = Math.max(8, Math.min(maxFps, Math.round(stats.averagePacketRate) || maxFps));
		const duration = Math.min(full, limit);
		const size = fit(track.displayWidth, track.displayHeight);
		const frameCount = Math.max(1, Math.floor(duration * fps + 1e-6));
		const sink = new CanvasSink(track, { ...size, fit: 'fill', poolSize: 2 });
		return {
			...size,
			fps,
			frameCount,
			duration: frameCount / fps,
			truncated: full > limit + 0.1,
			async *read(indices) {
				let at = 0;
				let last = null;
				for await (const item of sink.canvasesAtTimestamps(indices.map((i) => first + (i + 0.5) / fps))) {
					if (item) last = item.canvas;
					if (last) yield { index: indices[at], canvas: last };
					at++;
				}
			},
			close: () => input.dispose?.(),
		};
	} catch {
		return null;
	}
}

async function openWithElement(file, fps, limit) {
	const url = URL.createObjectURL(file);
	const video = document.createElement('video');
	video.muted = true;
	video.playsInline = true;
	video.preload = 'auto';
	video.src = url;
	const ready = (event) =>
		new Promise((resolve, reject) => {
			const timer = setTimeout(() => finish(reject), 20_000);
			const finish = (fn) => {
				clearTimeout(timer);
				video.removeEventListener(event, ok);
				video.removeEventListener('error', bad);
				fn(new FrameError('This browser cannot play that video. Export it as an H.264 MP4 and try again.'));
			};
			const ok = () => finish(resolve);
			const bad = () => finish(reject);
			video.addEventListener(event, ok);
			video.addEventListener('error', bad);
		});
	try {
		await ready('loadeddata');
		if (!Number.isFinite(video.duration)) {
			throw new FrameError('That video does not say how long it is. Export it again as an MP4 and try again.');
		}
	} catch (err) {
		URL.revokeObjectURL(url);
		throw err;
	}
	const size = fit(video.videoWidth, video.videoHeight);
	const duration = Math.min(video.duration, limit);
	const frameCount = Math.max(1, Math.floor(duration * fps + 1e-6));
	const canvas = document.createElement('canvas');
	canvas.width = size.width;
	canvas.height = size.height;
	const ctx = canvas.getContext('2d');
	return {
		...size,
		fps,
		frameCount,
		duration: frameCount / fps,
		truncated: video.duration > limit + 0.1,
		async *read(indices) {
			for (const index of indices) {
				const seeked = ready('seeked');
				video.currentTime = Math.min(video.duration - 1e-3, (index + 0.5) / fps);
				await seeked;
				ctx.drawImage(video, 0, 0, size.width, size.height);
				yield { index, canvas };
			}
		},
		close: () => {
			video.removeAttribute('src');
			video.load();
			URL.revokeObjectURL(url);
		},
	};
}
