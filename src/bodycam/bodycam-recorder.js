// src/bodycam/bodycam-recorder.js: the browser half of the three.ws bodycam.
//
// One recorder serves both surfaces. The caller supplies a frame source (the
// walk world's lens pass, or a captured browser tab) and the recorder owns the
// rest: a compose canvas with the HUD burned in, MediaRecorder in one-second
// chunks, the SHA-256 chain over those chunks (bodycam-core.js), periodic
// anchoring of the chain head at /api/bodycam/anchor, and the final manifest.
//
// Painting keeps going when the tab is hidden: rAF stops in a background tab,
// so the loop falls back to a timer there (browsers throttle it, the footage
// gets choppier, but the recording never freezes or loses its clock).

import {
	ANCHOR_INTERVAL_MS,
	BODYCAM_FPS,
	BODYCAM_MAX_SECONDS,
	BODYCAM_TIMESLICE_MS,
	BODYCAM_VIDEO_BITRATE,
	buildManifest,
	createHashChain,
	drawBodycamHud,
	extensionForMime,
	fitRecordingSize,
	hudLines,
	newRecordingId,
	pickBodycamMime,
} from './bodycam-core.js';

const ANCHOR_URL = '/api/bodycam/anchor';

function fileStamp(d) {
	return d.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

/**
 * @param {object} opts
 * @param {'world'|'site'} opts.source
 * @param {number} opts.width  source frame width in px
 * @param {number} opts.height source frame height in px
 * @param {(ctx:CanvasRenderingContext2D, w:number, h:number) => void} opts.drawFrame
 *        paints one source frame, filling the whole w×h area
 * @param {string} opts.unit unit designation (bodycam-core unitIdFor)
 * @param {() => string} opts.getLocation human place name for the HUD
 * @param {() => (string|null)} [opts.getGrid] grid reference, world only
 * @param {MediaStreamTrack[]} [opts.audioTracks] audio to mix into the file
 * @param {(state:{elapsedMs:number, remainingMs:number}) => void} [opts.onTick]
 * @param {(result:BodycamResult|null, err?:Error) => void} [opts.onStop]
 */
export function startBodycamRecording(opts) {
	if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video');
	const audioTracks = (opts.audioTracks || []).filter((t) => t && t.readyState === 'live');
	const mime = pickBodycamMime(MediaRecorder, { audio: audioTracks.length > 0 });
	if (mime === null) throw new Error('This browser cannot record video');

	const { width, height } = fitRecordingSize(opts.width, opts.height);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d', { alpha: false });
	if (!ctx) throw new Error('Canvas 2D is unavailable');

	const videoStream = canvas.captureStream(BODYCAM_FPS);
	const stream = new MediaStream([...videoStream.getVideoTracks(), ...audioTracks]);
	const recorder = mime
		? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: BODYCAM_VIDEO_BITRATE })
		: new MediaRecorder(stream, { videoBitsPerSecond: BODYCAM_VIDEO_BITRATE });

	const startedDate = new Date();
	const recordingId = newRecordingId(startedDate.getTime());
	const header = {
		recordingId,
		unit: opts.unit,
		source: opts.source,
		location: opts.getLocation(),
		startedAt: startedDate.toISOString(),
		mime: recorder.mimeType || mime || '',
		width,
		height,
		fps: BODYCAM_FPS,
		audio: audioTracks.length > 0,
	};
	const chain = createHashChain(header);
	const blobs = [];
	const anchors = [];
	const maxMs = BODYCAM_MAX_SECONDS * 1000;
	const startPerf = performance.now();
	let stopped = false;
	let stoppedAt = null; // when recording ended, not when sealing finished
	let failure = null;
	let rafId = 0;
	let timerId = 0;
	let anchorTimer = 0;
	let lastAnchoredLength = -1;
	let lastPaint = -Infinity;
	// rAF runs at the panel's refresh rate (up to 144 Hz+); the stream is 30 fps,
	// so paint no more often than that (with a little slack for vsync jitter).
	const minFrameMs = 1000 / BODYCAM_FPS - 4;
	let anchorInFlight = null;

	function elapsed() {
		return performance.now() - startPerf;
	}

	function paint() {
		if (stopped) return;
		const el = elapsed();
		try {
			opts.drawFrame(ctx, width, height);
		} catch {
			ctx.fillStyle = '#000';
			ctx.fillRect(0, 0, width, height);
		}
		const lines = hudLines({
			unit: opts.unit,
			now: new Date(),
			elapsedMs: el,
			location: opts.getLocation(),
			grid: opts.getGrid ? opts.getGrid() : null,
			audio: header.audio,
			recording: true,
			maxMs,
		});
		drawBodycamHud(ctx, width, height, lines, { blinkOn: Math.floor(el / 500) % 2 === 0 });
		opts.onTick?.({ elapsedMs: el, remainingMs: Math.max(0, maxMs - el) });
		if (el >= maxMs) stop();
	}

	function schedule() {
		if (stopped) return;
		if (document.hidden) {
			if (!timerId) timerId = setInterval(paint, 1000 / BODYCAM_FPS);
			cancelAnimationFrame(rafId);
			rafId = 0;
		} else {
			if (timerId) {
				clearInterval(timerId);
				timerId = 0;
			}
			rafId = requestAnimationFrame((ts) => {
				if (ts - lastPaint >= minFrameMs) {
					lastPaint = ts;
					paint();
				}
				schedule();
			});
		}
	}
	const onVisibility = () => {
		cancelAnimationFrame(rafId);
		rafId = 0;
		schedule();
	};
	document.addEventListener('visibilitychange', onVisibility);

	// Chunks are read and folded into the chain strictly in arrival order: each
	// read starts only after the previous chunk is in, so the chain matches the
	// byte order of the file no matter how the reads would otherwise interleave.
	let ingest = Promise.resolve();
	recorder.ondataavailable = (e) => {
		if (!e.data || !e.data.size) return;
		const part = e.data;
		blobs.push(part);
		ingest = ingest
			.then(() => part.arrayBuffer())
			.then((b) => chain.add(new Uint8Array(b)));
	};

	async function anchor(final = false) {
		if (anchorInFlight) await anchorInFlight.catch(() => {});
		await ingest;
		const { head, chunks } = await chain.settle();
		if (!final && chunks.length === lastAnchoredLength) return;
		lastAnchoredLength = chunks.length;
		anchorInFlight = (async () => {
			try {
				const res = await fetch(ANCHOR_URL, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					credentials: 'same-origin',
					keepalive: final,
					body: JSON.stringify({
						recordingId,
						head,
						chunks: chunks.length,
						bytes: chunks.reduce((n, c) => n + c.bytes, 0),
						unit: header.unit,
						source: header.source,
						startedAt: header.startedAt,
						final,
					}),
				});
				const data = await res.json().catch(() => ({}));
				if (res.ok && data.receivedAt) {
					anchors.push({ head, chunks: chunks.length, receivedAt: data.receivedAt, final });
				}
			} catch {
				/* offline: the recording carries on; the manifest just lists fewer anchors */
			}
		})();
		return anchorInFlight;
	}

	recorder.onstop = async () => {
		document.removeEventListener('visibilitychange', onVisibility);
		clearInterval(anchorTimer);
		try {
			videoStream.getTracks().forEach((t) => t.stop());
		} catch {
			/* already stopped */
		}
		if (failure) {
			opts.onStop?.(null, failure);
			return;
		}
		try {
			// The final dataavailable fires before stop; anchor() waits for it to
			// be ingested, so the sealed head covers every byte of the file.
			await anchor(true);
			const settled = await chain.settle();
			const endedAt = stoppedAt || new Date();
			const manifest = buildManifest({
				header: chain.header,
				genesis: await chain.genesis,
				chain: settled,
				endedAt: endedAt.toISOString(),
				durationMs: endedAt.getTime() - startedDate.getTime(),
				anchors,
			});
			const blob = new Blob(blobs, { type: (header.mime || 'video/webm').split(';')[0] });
			const base = `three-ws-bodycam-${fileStamp(startedDate)}`;
			opts.onStop?.({
				blob,
				manifest,
				filename: `${base}.${extensionForMime(header.mime)}`,
				manifestFilename: `${base}.manifest.json`,
			});
		} catch (err) {
			opts.onStop?.(null, err);
		}
	};
	// An encoder error still ends in onstop; report it there, once.
	recorder.onerror = (e) => {
		failure = e?.error || new Error('Recording failed');
		stop();
	};

	function stop() {
		if (stopped) return;
		stopped = true;
		stoppedAt = new Date();
		cancelAnimationFrame(rafId);
		clearInterval(timerId);
		try {
			if (recorder.state !== 'inactive') recorder.stop();
		} catch {
			/* recorder already closed */
		}
	}

	paint(); // first frame before the recorder starts, so the file never opens black
	recorder.start(BODYCAM_TIMESLICE_MS);
	schedule();
	anchorTimer = setInterval(() => anchor(false), ANCHOR_INTERVAL_MS);

	return {
		recordingId,
		header,
		stop,
		get recording() {
			return !stopped;
		},
		elapsedMs: elapsed,
	};
}

/**
 * Ask for the microphone. Resolves to the live tracks, or [] when the person
 * says no or there is no mic: a bodycam still records video without audio,
 * and the HUD and manifest say AUDIO OFF so nobody mistakes silence for a
 * quiet scene.
 */
export async function requestMicTracks() {
	if (!navigator.mediaDevices?.getUserMedia) return [];
	try {
		const s = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: true, noiseSuppression: true },
			video: false,
		});
		return s.getAudioTracks();
	} catch {
		return [];
	}
}

/** @typedef {{ blob:Blob, manifest:object, filename:string, manifestFilename:string }} BodycamResult */
