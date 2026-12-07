// "Use it anywhere": client-side renderers that turn one Forge model into the
// files people actually post and install: a looping GIF, a vertical / square /
// wide MP4, a phone or desktop wallpaper, a sticker pack, QR codes and a USDZ.
//
// Every output is rendered here, in the visitor's browser, from the model's own
// GLB through the shared offscreen stage (src/shared/model-stage.js), the same
// pass Forge Reel uses, so a GIF, a wallpaper and a sticker all carry one look.
// Nothing is uploaded and nothing is faked: a format the browser cannot encode
// reports that plainly so the page can point at one that works.
//
// Open-source pieces: gifenc (MIT) quantises and writes the GIF, mediabunny
// (MPL-2.0) muxes the WebCodecs H.264/VP9 stream into MP4, qrcode (MIT) draws
// the codes, fflate (MIT) zips the sticker pack. All are loaded on demand.

import { createModelStage, sampleTrack } from '../shared/model-stage.js';
import {
	GIF_FPS,
	GIF_SECONDS,
	VIDEO_FPS,
	VIDEO_SECONDS,
	TURNTABLE_TRACK,
	STICKER_PX,
	STICKER_MAX_BYTES,
	STICKER_ANGLES,
	loopT,
	frameCount,
	backdropById,
	wallpaperShift,
	wallpaperFill,
	watermarkText,
	fileBase,
} from './lib.js';

export class MediaError extends Error {
	constructor(code, message, options) {
		super(message, options);
		this.name = 'MediaError';
		this.code = code;
	}
}

/** Give the browser a turn between frames so progress paints and input works. */
function yieldToUi() {
	if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
	return new Promise((resolve) => {
		const ch = new MessageChannel();
		ch.port1.onmessage = () => resolve();
		ch.port2.postMessage(null);
	});
}

function throwIfAborted(signal) {
	if (signal?.aborted) throw new MediaError('aborted', 'Render cancelled.');
}

/**
 * One stage per page, reused by every output: loading the GLB and building the
 * environment is the slow part, and browsers cap live WebGL contexts. Jobs run
 * one at a time through a queue so two buttons never fight over the camera.
 */
export function createStageHost(modelUrl) {
	let stagePromise = null;
	let queue = Promise.resolve();

	function stage() {
		if (!stagePromise) {
			stagePromise = createModelStage(modelUrl, { width: 512, height: 512 }).catch((err) => {
				stagePromise = null;
				throw new MediaError(
					'load',
					'This model could not be loaded for rendering. Check your connection and try again.',
					{ cause: err },
				);
			});
		}
		return stagePromise;
	}

	function run(job) {
		const next = queue.then(async () => job(await stage()));
		queue = next.catch(() => {});
		return next;
	}

	return {
		run,
		dispose() {
			stagePromise?.then((s) => s.dispose()).catch(() => {});
			stagePromise = null;
		},
	};
}

/** Configure the shared stage for one job. */
function setupStage(stage, { width, height, transparent = false, backdrop = 'midnight', shift = 0 }) {
	stage.resize(width, height);
	stage.setViewShift(shift);
	if (!transparent) stage.setBackdropColors(backdropById(backdrop).stops);
	stage.setBackdrop(!transparent);
}

/**
 * The attribution pill burned into GIFs, videos and wallpapers, bottom centre.
 * A repost that travels without its link still names where it came from.
 */
export function drawWatermark(ctx, text, width, height) {
	const size = Math.max(11, Math.round(Math.min(width, height) * 0.03));
	ctx.save();
	ctx.font = `600 ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
	ctx.textBaseline = 'middle';
	const padX = size * 0.8;
	const textW = ctx.measureText(text).width;
	const pillW = textW + padX * 2;
	const pillH = size * 2;
	const x = (width - pillW) / 2;
	const y = height - pillH - Math.round(height * 0.035);
	ctx.fillStyle = 'rgba(8, 8, 14, 0.62)';
	ctx.beginPath();
	if (ctx.roundRect) ctx.roundRect(x, y, pillW, pillH, pillH / 2);
	else ctx.rect(x, y, pillW, pillH);
	ctx.fill();
	ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
	ctx.fillText(text, x + padX, y + pillH / 2 + 1);
	ctx.restore();
}

function compositeCanvas(width, height) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	return { canvas, ctx };
}

// ── GIF ─────────────────────────────────────────────────────────────────────

/**
 * Seamless turntable GIF.
 *
 * @param {ReturnType<typeof createStageHost>} host
 * @param {{ id: string, px: number, transparent?: boolean, backdrop?: string, watermark?: boolean, onProgress?: (f: number) => void, signal?: AbortSignal }} opts
 * @returns {Promise<Blob>}
 */
export function renderGif(host, { id, px, transparent = false, backdrop, watermark = true, onProgress, signal }) {
	return host.run(async (stage) => {
		const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
		setupStage(stage, { width: px, height: px, transparent, backdrop });
		const { ctx } = compositeCanvas(px, px);
		const gif = GIFEncoder();
		const total = frameCount(GIF_SECONDS, GIF_FPS);
		const delay = Math.round(1000 / GIF_FPS);
		const mark = watermark ? watermarkText(id) : '';

		for (let i = 0; i < total; i++) {
			throwIfAborted(signal);
			stage.setCamera(sampleTrack(TURNTABLE_TRACK, loopT(i, total)));
			stage.render();
			ctx.clearRect(0, 0, px, px);
			ctx.drawImage(stage.canvas, 0, 0, px, px);
			if (mark) drawWatermark(ctx, mark, px, px);
			const { data } = ctx.getImageData(0, 0, px, px);

			if (transparent) {
				const palette = quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true });
				const index = applyPalette(data, palette, 'rgba4444');
				const transparentIndex = palette.findIndex((c) => c[3] === 0);
				gif.writeFrame(index, px, px, {
					palette,
					delay,
					transparent: transparentIndex >= 0,
					transparentIndex: Math.max(0, transparentIndex),
					dispose: 2,
				});
			} else {
				const palette = quantize(data, 256);
				gif.writeFrame(applyPalette(data, palette), px, px, { palette, delay });
			}
			onProgress?.((i + 1) / total);
			await yieldToUi();
		}
		gif.finish();
		return new Blob([gif.bytes()], { type: 'image/gif' });
	});
}

// ── MP4 ─────────────────────────────────────────────────────────────────────

/**
 * Which video codec this browser can encode at the given size, or why not.
 * Resolves { ok:true, codec } or { ok:false, reason: 'webcodecs' | 'codec' }.
 */
export async function videoSupport({ width, height }) {
	if (typeof VideoEncoder === 'undefined') return { ok: false, reason: 'webcodecs' };
	const { Mp4OutputFormat, getFirstEncodableVideoCodec } = await import('mediabunny');
	const format = new Mp4OutputFormat();
	const codec = await getFirstEncodableVideoCodec(
		format.getSupportedVideoCodecs().filter((c) => ['avc', 'hevc', 'vp9', 'av1'].includes(c)),
		{ width, height },
	);
	return codec ? { ok: true, codec } : { ok: false, reason: 'codec' };
}

/**
 * Turntable MP4 at a social format's exact pixel size.
 *
 * @param {ReturnType<typeof createStageHost>} host
 * @param {{ id: string, width: number, height: number, backdrop?: string, watermark?: boolean, onProgress?: (f: number) => void, signal?: AbortSignal }} opts
 * @returns {Promise<Blob>}
 */
export async function renderVideo(host, { id, width, height, backdrop, watermark = true, onProgress, signal }) {
	const support = await videoSupport({ width, height });
	if (!support.ok) {
		throw new MediaError(
			support.reason,
			support.reason === 'webcodecs'
				? 'This browser cannot encode video. Use Chrome, Edge or Safari 17+, or make a GIF instead.'
				: 'This browser has no video encoder for this size. Try another format, or make a GIF instead.',
		);
	}
	const { Output, BufferTarget, CanvasSource, Mp4OutputFormat, QUALITY_HIGH } = await import('mediabunny');

	return host.run(async (stage) => {
		setupStage(stage, { width, height, backdrop });
		const { canvas, ctx } = compositeCanvas(width, height);
		const output = new Output({
			format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
			target: new BufferTarget(),
		});
		const source = new CanvasSource(canvas, {
			codec: support.codec,
			bitrate: QUALITY_HIGH,
			keyFrameInterval: 2,
			latencyMode: 'quality',
		});
		output.addVideoTrack(source, { frameRate: VIDEO_FPS });
		await output.start();

		const total = frameCount(VIDEO_SECONDS, VIDEO_FPS);
		const dt = 1 / VIDEO_FPS;
		const mark = watermark ? watermarkText(id) : '';
		try {
			for (let i = 0; i < total; i++) {
				throwIfAborted(signal);
				stage.setCamera(sampleTrack(TURNTABLE_TRACK, loopT(i, total)));
				stage.render();
				ctx.drawImage(stage.canvas, 0, 0, width, height);
				if (mark) drawWatermark(ctx, mark, width, height);
				await source.add(i * dt, dt);
				onProgress?.((i + 1) / total);
				if (i % 4 === 0) await yieldToUi();
			}
			await output.finalize();
		} catch (err) {
			await output.cancel().catch(() => {});
			throw err;
		}
		const type = (await output.getMimeType?.()) || 'video/mp4';
		return new Blob([output.target.buffer], { type: type.split(';')[0] });
	});
}

// ── Stills: wallpaper and stickers ──────────────────────────────────────────

function canvasToBlob(canvas, type, quality) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((b) => (b ? resolve(b) : reject(new MediaError('encode', 'The image could not be encoded.'))), type, quality);
	});
}

/** The hero angle a wallpaper is shot from: a little above, a little off axis. */
const WALLPAPER_SAMPLE = Object.freeze({ theta: 28, phi: 74, radius: 1, fov: 1 });

/**
 * PNG wallpaper at an exact device resolution.
 *
 * @param {ReturnType<typeof createStageHost>} host
 * @param {{ id: string, width: number, height: number, backdrop?: string, watermark?: boolean }} opts
 * @returns {Promise<Blob>}
 */
export function renderWallpaper(host, { id, width, height, backdrop, watermark = false }) {
	return host.run(async (stage) => {
		setupStage(stage, { width, height, backdrop, shift: wallpaperShift(width, height) });
		stage.fitSample(WALLPAPER_SAMPLE, wallpaperFill(width, height));
		stage.render();
		const { canvas, ctx } = compositeCanvas(width, height);
		ctx.drawImage(stage.canvas, 0, 0, width, height);
		if (watermark) drawWatermark(ctx, watermarkText(id), width, height);
		return canvasToBlob(canvas, 'image/png');
	});
}

// A sticker reads at thumbnail size in a chat, so the model fills the tile
// (its real on-screen box, not the loose bounding sphere) with a thin margin.
const STICKER_FILL = Object.freeze({ fillX: 0.88, fillY: 0.88 });

/**
 * Encode a 512 px sticker as WebP under the WhatsApp static limit (100 KB),
 * stepping quality down until it fits. Safari cannot encode WebP and returns
 * PNG instead, which Telegram and iMessage take; the result says which it is.
 */
async function encodeSticker(canvas) {
	let blob = null;
	for (const q of [0.92, 0.85, 0.78, 0.7, 0.6, 0.5]) {
		blob = await canvasToBlob(canvas, 'image/webp', q);
		if (blob.type !== 'image/webp') break;
		if (blob.size <= STICKER_MAX_BYTES) break;
	}
	if (blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/png');
	return { blob, ext: blob.type === 'image/webp' ? 'webp' : 'png', fits: blob.size <= STICKER_MAX_BYTES };
}

/**
 * The sticker pack: one transparent 512x512 sticker per angle.
 *
 * @returns {Promise<Array<{ id: string, label: string, blob: Blob, ext: string, fits: boolean, url: string }>>}
 */
export function renderStickers(host, { onProgress } = {}) {
	return host.run(async (stage) => {
		setupStage(stage, { width: STICKER_PX, height: STICKER_PX, transparent: true });
		const out = [];
		for (let i = 0; i < STICKER_ANGLES.length; i++) {
			const angle = STICKER_ANGLES[i];
			stage.fitSample(angle.sample, STICKER_FILL);
			stage.render();
			const { canvas, ctx } = compositeCanvas(STICKER_PX, STICKER_PX);
			ctx.drawImage(stage.canvas, 0, 0);
			const encoded = await encodeSticker(canvas);
			out.push({ id: angle.id, label: angle.label, ...encoded, url: URL.createObjectURL(encoded.blob) });
			onProgress?.((i + 1) / STICKER_ANGLES.length);
			await yieldToUi();
		}
		return out;
	});
}

/** Zip a rendered sticker pack into one download. */
export async function stickerPackZip(stickers, title) {
	const { zipSync } = await import('fflate');
	const base = fileBase(title);
	const files = {};
	for (const s of stickers) {
		files[`${base}-${s.id}.${s.ext}`] = [new Uint8Array(await s.blob.arrayBuffer()), { level: 0 }];
	}
	return new Blob([zipSync(files)], { type: 'application/zip' });
}

// ── QR codes ────────────────────────────────────────────────────────────────

async function qrLib() {
	const mod = await import('qrcode');
	return mod.default ?? mod;
}

const QR_OPTS = Object.freeze({ errorCorrectionLevel: 'M', margin: 2, color: { dark: '#0b0b10', light: '#ffffff' } });

/** Draw `url` as a QR code into `canvas` at `px` square. */
export async function drawQr(canvas, url, px = 220) {
	const QRCode = await qrLib();
	await QRCode.toCanvas(canvas, url, { ...QR_OPTS, width: px });
}

/** Print-ready SVG of the same code (scales to a poster, a sticker, a box). */
export async function qrSvgBlob(url) {
	const QRCode = await qrLib();
	const svg = await QRCode.toString(url, { ...QR_OPTS, type: 'svg' });
	return new Blob([svg], { type: 'image/svg+xml' });
}

// ── USDZ ────────────────────────────────────────────────────────────────────

/**
 * USDZ for iPhone Quick Look, Keynote and Reality Composer Pro, converted from the
 * GLB in the browser by the platform's exporter (src/usdz-pipeline.js).
 */
export async function buildUsdz(glbUrl) {
	const res = await fetch(glbUrl);
	if (!res.ok) throw new MediaError('fetch', `The model file could not be fetched (${res.status}). Try again.`);
	const { glbBlobToUsdzBlob } = await import('../usdz-pipeline.js');
	return glbBlobToUsdzBlob(await res.blob());
}

// ── Sharing a file ──────────────────────────────────────────────────────────

/** True when the OS share sheet can take this file (phones, Safari, Edge). */
export function canShareFile(file) {
	try {
		return typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] });
	} catch {
		return false;
	}
}

/**
 * Hand a rendered file to the OS share sheet (Instagram, TikTok, WhatsApp,
 * Messages...). Must run inside the click that asked for it. Resolves
 * 'shared', 'cancelled' or 'unsupported'.
 */
export async function shareFile(file, { title, text, url } = {}) {
	if (!canShareFile(file)) return 'unsupported';
	try {
		await navigator.share({ files: [file], title, text, url });
		return 'shared';
	} catch (err) {
		if (err?.name === 'AbortError') return 'cancelled';
		throw err;
	}
}
