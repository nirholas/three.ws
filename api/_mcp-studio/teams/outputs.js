// The files this server renders in-process from a finished model: marketing
// posters, turntable videos and the preview image get_job hands back. All of it
// is CPU work on the API server (../../_lib/render-cpu.js, a software
// rasterizer), so it needs no GPU lane and keeps working while the GPU workers
// are down. Every file lands in object storage under STORAGE_PREFIX/<workspace>
// and is served from /cdn/, so a Slack or Teams thread gets a plain file link.
//
// Files are content-addressed (a hash of the model URL and the render
// settings), so asking twice for the same poster or turntable returns the file
// already made instead of rendering it again.

import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { headObject, objectStorageConfigured, publicUrl, putObject } from '../../_lib/r2.js';
import { renderGlbFramesCpu, renderGlbToGifCpu, renderGlbToPngCpu } from '../../_lib/render-cpu.js';
import { MAX_GLB_BYTES, STORAGE_PREFIX } from './config.js';
import { withCpuSlot } from './quota.js';
import { getRedis } from '../../_lib/redis.js';

// ── presets ─────────────────────────────────────────────────────────────────

// Poster sizes by where the picture goes. Product-page shots sit on white, the
// way marketplaces ask for them; the social ones sit on a soft studio grey.
export const POSTER_FORMATS = Object.freeze({
	slack: { width: 1200, height: 675, background: '#f2f2f4', label: 'Slack and Teams post (16:9)' },
	x: { width: 1600, height: 900, background: '#f2f2f4', label: 'X post (16:9)' },
	instagram_square: { width: 1080, height: 1080, background: '#f2f2f4', label: 'Instagram feed, square (1:1)' },
	instagram_portrait: { width: 1080, height: 1350, background: '#f2f2f4', label: 'Instagram feed, portrait (4:5)' },
	story: { width: 1080, height: 1920, background: '#f2f2f4', label: 'Stories and Reels (9:16)' },
	product_page: { width: 2000, height: 2000, background: '#ffffff', label: 'Product page hero on white (1:1)' },
	link_preview: { width: 1200, height: 630, background: '#f2f2f4', label: 'Link preview / Open Graph (1.91:1)' },
});
// Time a poster render is given before a call budget runs out (slot wait plus render).
export const POSTER_RESERVE_MS = 8_000;

export const DEFAULT_POSTERS = Object.freeze(['slack', 'x', 'instagram_square', 'product_page']);

// Turntable shapes. 720 px keeps a five-second, 24 fps loop inside one tool
// call on the CPU renderer; it is the resolution Slack, Teams and X play inline.
export const TURNTABLE_ASPECTS = Object.freeze({
	square: { width: 720, height: 720, label: 'square (1:1), Instagram and X feeds' },
	landscape: { width: 1280, height: 720, label: 'landscape (16:9), X, YouTube, Slack and Teams' },
	portrait: { width: 720, height: 1280, label: 'portrait (9:16), Stories, Reels and TikTok' },
});
export const TURNTABLE_FPS = 24;
export const TURNTABLE_SECONDS = Object.freeze({ min: 3, max: 8, default: 5 });
const FRAME_CHUNK = 12;

const BACKGROUND_RE = /^#[0-9a-f]{6}$/i;

/** A user-supplied background, or the preset's. Only #rrggbb or "transparent". */
export function backgroundOf(value, fallback) {
	if (value === 'transparent') return 'transparent';
	return typeof value === 'string' && BACKGROUND_RE.test(value) ? value.toLowerCase() : fallback;
}

// ── storage ─────────────────────────────────────────────────────────────────

function digest(...parts) {
	return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 24);
}

/** The storage key for a workspace's file. */
export function outputKey(ws, kind, id, ext) {
	return `${STORAGE_PREFIX}/${ws}/${kind}/${id}.${ext}`;
}

async function existing(key) {
	try {
		const head = await headObject(key);
		return head ? { url: publicUrl(key), bytes: Number(head.ContentLength ?? head.contentLength ?? head.size ?? 0) || null } : null;
	} catch {
		return null;
	}
}

export function requireStorage() {
	if (!objectStorageConfigured()) {
		throw Object.assign(new Error('object storage is not configured on this deployment, so rendered files cannot be saved'), {
			code: 'storage_unavailable',
		});
	}
}

async function store(key, body, contentType) {
	await putObject({ key, body, contentType, metadata: { source: 'studio-teams' } });
	return { url: publicUrl(key), bytes: body.length };
}

// ── posters ─────────────────────────────────────────────────────────────────

/**
 * Render one poster per requested format and store each PNG.
 * @returns {Promise<{ format: string, label: string, width: number, height: number, url: string, bytes: number|null }[]>}
 */
export async function makePosters({ ws, glbUrl, formats = DEFAULT_POSTERS, background, render = renderGlbToPngCpu, deadline = null, onPoster = null }) {
	requireStorage();
	const out = [];
	for (const format of formats) {
		// Inside a tool call's budget: once too little is left for another render,
		// stop and let the caller ask again for the rest (stored ones come back at once).
		if (deadline && out.length && deadline - Date.now() < POSTER_RESERVE_MS) break;
		const preset = POSTER_FORMATS[format];
		const bg = backgroundOf(background, preset.background);
		const key = outputKey(ws, 'posters', digest(glbUrl, format, bg, 'v1'), 'png');
		let file = await existing(key);
		if (!file) {
			const png = await withCpuSlot(() =>
				render({
					glbUrl,
					width: preset.width,
					height: preset.height,
					background: bg,
					maxBytes: MAX_GLB_BYTES,
					// 2x supersampling for the social sizes; the 2000 px product shot
					// renders at 1x so one frame stays under ~16 MB of RGBA.
					supersample: preset.width * preset.height > 2_500_000 ? 1 : 2,
				}),
			);
			file = await store(key, png, 'image/png');
		}
		const poster = { format, label: preset.label, width: preset.width, height: preset.height, url: file.url, bytes: file.bytes };
		out.push(poster);
		onPoster?.(poster);
	}
	return out;
}

/** A small PNG of the model, for an MCP image content block (base64). */
export async function previewPng({ glbUrl, size = 640, render = renderGlbToPngCpu }) {
	return withCpuSlot(() => render({ glbUrl, width: size, height: size, background: '#f2f2f4', maxBytes: MAX_GLB_BYTES, supersample: 1 }));
}

// ── turntables ──────────────────────────────────────────────────────────────

let ffmpegChecked = null;

/** The ffmpeg binary: the bundled ffmpeg-static when installed, else one on PATH; null when neither runs. */
export function ffmpegBinary() {
	if (ffmpegChecked !== null) return ffmpegChecked || null;
	const candidates = [];
	try {
		const bundled = createRequire(import.meta.url)('ffmpeg-static');
		if (typeof bundled === 'string' && bundled) candidates.push(bundled);
	} catch {
		// not installed in this deployment
	}
	candidates.push('ffmpeg');
	for (const bin of candidates) {
		const probe = spawnSync(bin, ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 5000 });
		if (probe.status === 0 && /ffmpeg version/i.test(probe.stdout || '')) {
			ffmpegChecked = bin;
			return bin;
		}
	}
	ffmpegChecked = false;
	return null;
}

/** Test seam: forget the cached binary lookup. */
export function resetFfmpegCache() {
	ffmpegChecked = null;
}

// Stream RGBA frames into ffmpeg and get back an H.264 MP4 (yuv420p, faststart),
// the format every chat app, social network and browser plays inline.
async function encodeMp4({ bin, width, height, fps, writeFrames }) {
	const dir = mkdtempSync(join(tmpdir(), 'teams-turntable-'));
	const out = join(dir, `${randomUUID()}.mp4`);
	try {
		const child = spawn(
			bin,
			[
				'-hide_banner', '-loglevel', 'error', '-y',
				'-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
				'-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
				'-movflags', '+faststart', '-an', out,
			],
			{ stdio: ['pipe', 'ignore', 'pipe'] },
		);
		let stderr = '';
		child.stderr.on('data', (d) => {
			if (stderr.length < 4000) stderr += String(d);
		});
		let spawnError = null;
		// A binary that cannot start (missing, not executable) emits 'error' and
		// may never emit 'close'; either one ends the wait.
		const exited = new Promise((resolve) => {
			child.on('error', (err) => {
				spawnError = err;
				resolve(-1);
			});
			child.on('close', (code) => resolve(code));
		});
		let pipeError = null;
		child.stdin.on('error', (err) => {
			pipeError = err;
		});
		// Back-pressure: wait for the pipe to drain, but never past ffmpeg exiting
		// early (a bad frame size, a missing codec), which would otherwise hang.
		const write = async (buf) => {
			if (pipeError) throw pipeError;
			if (child.stdin.write(buf)) return;
			const code = await Promise.race([new Promise((resolve) => child.stdin.once('drain', () => resolve(null))), exited]);
			if (code !== null) throw new Error(`ffmpeg exited ${code} while frames were still being written: ${stderr.trim().split('\n').slice(-1)[0] || 'no detail'}`);
		};
		try {
			await writeFrames(write);
		} finally {
			child.stdin.end();
		}
		const code = await exited;
		if (spawnError) throw new Error(`ffmpeg could not start: ${spawnError.message}`);
		if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.trim().split('\n').slice(-2).join(' | ')}`);
		return readFileSync(out);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * Where a turntable will live, before it is rendered: the content-addressed id
 * and the two file URLs. A request is the same file whenever the model, aspect,
 * length and background are the same.
 */
export function turntablePlan({ ws, glbUrl, aspect = 'square', seconds = TURNTABLE_SECONDS.default, background }) {
	const shapeName = TURNTABLE_ASPECTS[aspect] ? aspect : 'square';
	const shape = TURNTABLE_ASPECTS[shapeName];
	const secs = Math.min(TURNTABLE_SECONDS.max, Math.max(TURNTABLE_SECONDS.min, Math.round(Number(seconds) || TURNTABLE_SECONDS.default)));
	const bg = backgroundOf(background, '#f2f2f4');
	// The workspace is part of the id: two workspaces asking for the same model
	// get their own render, registry entry and mark, never each other's.
	const id = digest(ws, glbUrl, shapeName, String(secs), bg, 'v2');
	const mp4Key = outputKey(ws, 'turntables', id, 'mp4');
	const gifKey = outputKey(ws, 'turntables', id, 'gif');
	return { id, aspect: shapeName, width: shape.width, height: shape.height, seconds: secs, fps: TURNTABLE_FPS, frames: secs * TURNTABLE_FPS, background: bg, mp4Key, gifKey, mp4Url: publicUrl(mp4Key), gifUrl: publicUrl(gifKey) };
}

/** The turntable files already stored for a plan, or null for each that is not. */
export async function storedTurntable(plan) {
	const [mp4, gif] = await Promise.all([existing(plan.mp4Key), existing(plan.gifKey)]);
	return { mp4, gif };
}

// Turntables render in the background: a five-second 720p loop is about 120
// CPU frames, longer than one tool call may take. The registry lets get_job
// report a render still running in this process; a render that was interrupted
// (a restart) shows up as neither running nor stored, and is started again.
const running = new Map();
// A failed entry is reported once by the next poll; one nobody polls is dropped
// after this long, so the registry cannot grow without bound.
const FAILED_TTL_MS = 30 * 60 * 1000;

function pruneRunning(now = Date.now()) {
	for (const [id, entry] of running) {
		if (entry.state === 'failed' && now - (entry.failedAt || entry.startedAt) > FAILED_TTL_MS) running.delete(id);
	}
}

/**
 * Start (or join) the background render for a plan. Returns at once.
 * @returns {{ state: 'running'|'failed', error?: string }}
 */
export function startTurntable(args, plan = turntablePlan(args)) {
	pruneRunning();
	const current = running.get(plan.id);
	if (current && current.state === 'running') return current;
	const entry = { state: 'running', startedAt: Date.now() };
	running.set(plan.id, entry);
	markTurntable(plan, true);
	makeTurntable(args)
		.then(() => {
			running.delete(plan.id);
			markTurntable(plan, false);
		})
		.catch((err) => {
			markTurntable(plan, false);
			// The detail (ffmpeg's stderr, a temp path) goes to the log, never to the bot.
			console.warn('[mcp-studio-teams] turntable render failed', { id: plan.id, message: String(err?.message || err).slice(0, 300) });
			entry.state = 'failed';
			entry.failedAt = Date.now();
			entry.error = err?.code === 'busy' ? 'every render slot stayed busy' : 'the render did not complete';
		});
	return entry;
}

// A render in progress is also marked in Redis (15 minutes), so a poll that
// lands on another process, or after this one restarted, can tell "running
// somewhere" from "lost" without starting a second render.
const MARK_TTL_S = 15 * 60;
const markKey = (plan) => `studio:teams:turntable:${plan.id}`;

async function markTurntable(plan, on, redis = getRedis()) {
	if (!redis) return;
	try {
		if (on) await redis.set(markKey(plan), '1', { ex: MARK_TTL_S });
		else await redis.del(markKey(plan));
	} catch {
		// the in-process registry still answers for this process
	}
}

/** Is a render of this plan running in some process (per the Redis mark)? */
export async function turntableMarked(plan, redis = getRedis()) {
	if (!redis) return false;
	try {
		return Boolean(await redis.get(markKey(plan)));
	} catch {
		return false;
	}
}

/** Drop a finished or failed render's entry, so a new request renders again. */
export function forgetTurntable(plan) {
	running.delete(plan.id);
}

/** What is known about a plan's render in this process. */
export function turntableState(plan) {
	return running.get(plan.id) || null;
}

/**
 * Render and store a turntable: a seamless 360 degree loop. MP4 when ffmpeg is
 * available, and an animated GIF beside it either way (Slack, Teams and email
 * play a GIF inline with no player).
 * @returns {Promise<{ mp4: {url,bytes}|null, gif: {url,bytes}, width, height, seconds, fps, frames, mp4_unavailable_reason?: string }>}
 */
export async function makeTurntable({ ws, glbUrl, aspect = 'square', seconds = TURNTABLE_SECONDS.default, background, frameRenderer = renderGlbFramesCpu, gifRenderer = renderGlbToGifCpu, bin = ffmpegBinary(), pool = 'bg' }) {
	requireStorage();
	const plan = turntablePlan({ ws, glbUrl, aspect, seconds, background });
	const shape = { width: plan.width, height: plan.height };
	const secs = plan.seconds;
	const bg = plan.background;
	const fps = TURNTABLE_FPS;
	const frames = secs * fps;
	const { mp4Key, gifKey } = plan;
	const mp4Bg = bg === 'transparent' ? '#f2f2f4' : bg;

	let mp4 = bin ? await existing(mp4Key) : null;
	let reason;
	if (bin && !mp4) {
		const bytes = await withCpuSlot(
			() =>
				encodeMp4({
					bin,
					width: shape.width,
					height: shape.height,
					fps,
					writeFrames: async (write) => {
						for (let start = 0; start < frames; start += FRAME_CHUNK) {
							const count = Math.min(FRAME_CHUNK, frames - start);
							const chunk = await frameRenderer({
								glbUrl,
								width: shape.width,
								height: shape.height,
								background: mp4Bg,
								maxBytes: MAX_GLB_BYTES,
								supersample: 1,
								frames: count,
								fps,
								startTime: start / fps,
								// Each chunk continues the same 360 degree turn where the last
								// one stopped, so the loop is seamless and memory stays at one
								// chunk of frames.
								yaw: 26 + (360 * start) / frames,
								spin: (360 * count) / frames,
								// Exactly this chunk's share of the turn: without it the
								// renderer turns every chunk a full 360 degrees.
								minSpin: 0,
							});
							for (const frame of chunk) await write(Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength));
						}
					},
				}),
			{ pool },
		);
		mp4 = await store(mp4Key, bytes, 'video/mp4');
	} else if (!bin) {
		reason = 'ffmpeg is not installed on this deployment, so the turntable is delivered as an animated GIF only';
	}

	let gif = await existing(gifKey);
	if (!gif) {
		// The GIF is the light companion: smaller and shorter-framed, for a chat
		// preview, an email or a README.
		const gifSize = plan.aspect === 'square' ? { width: 480, height: 480 } : plan.aspect === 'landscape' ? { width: 640, height: 360 } : { width: 360, height: 640 };
		const bytes = await withCpuSlot(
			() => gifRenderer({ glbUrl, ...gifSize, background: mp4Bg, maxBytes: MAX_GLB_BYTES, supersample: 1, frames: 36, fps: 12, spin: 360 }),
			{ pool },
		);
		gif = await store(gifKey, bytes, 'image/gif');
	}
	return {
		mp4: mp4 || null,
		gif,
		width: shape.width,
		height: shape.height,
		seconds: secs,
		fps,
		frames,
		aspect: plan.aspect,
		...(reason ? { mp4_unavailable_reason: reason } : {}),
	};
}
