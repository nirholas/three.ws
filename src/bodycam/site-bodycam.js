// src/bodycam/site-bodycam.js → /bodycam.js: the bodycam for every page of three.ws.
//
// The header's bodycam button (public/nav.js) imports this module on first use,
// so ordinary page views never download it. It captures the current tab with
// getDisplayMedia (the browser shows its own picker and sharing indicator, which
// the page cannot suppress), mixes the tab's audio with the microphone, and runs
// the frames through the same recorder, HUD and hash chain the walk world uses.
//
// Pages that can film something better register `window.twsBodycamHost`
// (the walk world films from the avatar's chest); nav.js asks the host first and
// only falls back to this module when there is none.

import { startBodycamRecording, requestMicTracks } from './bodycam-recorder.js';
import { bodycamToast, mountRecPill, openEvidenceSheet, showSealing } from './bodycam-ui.js';
import { unitIdFor } from './bodycam-core.js';

const NAME_KEYS = ['walk:player-name'];
let state = null; // { session, stream, mic, audioCtx, video, pill }
let starting = false;

export function isSupported() {
	return (
		typeof MediaRecorder !== 'undefined' &&
		!!navigator.mediaDevices?.getDisplayMedia &&
		typeof HTMLCanvasElement !== 'undefined' &&
		!!HTMLCanvasElement.prototype.captureStream
	);
}

export function isRecording() {
	return !!state;
}

function announce(recording) {
	window.dispatchEvent(new CustomEvent('tws:bodycam', { detail: { recording, surface: 'site' } }));
}

function storedName() {
	for (const k of NAME_KEYS) {
		try {
			const v = localStorage.getItem(k);
			if (v) return v;
		} catch {
			/* private mode */
		}
	}
	const named = document.querySelector('[data-auth-name][data-auth-named]');
	return named?.getAttribute('data-auth-named') || named?.textContent?.replace(/→/g, '').trim() || 'guest';
}

function placeLabel() {
	const path = location.pathname.length > 1 ? location.pathname : '/';
	return `${location.host}${path}`.toUpperCase();
}

// One audio track from the tab audio and the mic, so the file carries both.
function mixAudio(tracks) {
	if (tracks.length <= 1) return { tracks, ctx: null };
	const Ctx = window.AudioContext || window.webkitAudioContext;
	if (!Ctx) return { tracks: tracks.slice(0, 1), ctx: null };
	const ctx = new Ctx();
	const dest = ctx.createMediaStreamDestination();
	for (const t of tracks) ctx.createMediaStreamSource(new MediaStream([t])).connect(dest);
	return { tracks: dest.stream.getAudioTracks(), ctx };
}

function cleanup() {
	if (!state) return;
	const { stream, mic, audioCtx, video, pill } = state;
	for (const t of [...(stream?.getTracks() || []), ...mic]) {
		try {
			t.stop();
		} catch {
			/* already stopped */
		}
	}
	try {
		audioCtx?.close();
	} catch {
		/* already closed */
	}
	if (video) video.srcObject = null;
	pill?.destroy();
	state = null;
	announce(false);
}

export async function start() {
	if (state || starting) return;
	if (!isSupported()) {
		bodycamToast('This browser cannot record the page. Try a desktop browser like Chrome, Edge or Firefox.', {
			error: true,
		});
		return;
	}
	starting = true;
	let stream;
	try {
		stream = await navigator.mediaDevices.getDisplayMedia({
			video: { frameRate: { ideal: 30, max: 30 }, displaySurface: 'browser' },
			audio: true,
			preferCurrentTab: true,
			selfBrowserSurface: 'include',
			surfaceSwitching: 'exclude',
			systemAudio: 'exclude',
		});
	} catch (err) {
		starting = false;
		if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
			bodycamToast(`Bodycam could not start: ${err?.message || err}`, { error: true });
		}
		return;
	}
	const mic = await requestMicTracks();
	const video = document.createElement('video');
	video.muted = true;
	video.playsInline = true;
	video.srcObject = stream;
	try {
		await video.play();
		if (!video.videoWidth) {
			await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
		}
	} catch (err) {
		starting = false;
		stream.getTracks().forEach((t) => t.stop());
		mic.forEach((t) => t.stop());
		bodycamToast(`Bodycam could not read the captured page: ${err?.message || err}`, { error: true });
		return;
	}

	const { tracks: audioTracks, ctx: audioCtx } = mixAudio([...stream.getAudioTracks(), ...mic]);
	state = { session: null, stream, mic, audioCtx, video, pill: null };
	starting = false;

	try {
		state.session = startBodycamRecording({
			source: 'site',
			width: video.videoWidth,
			height: video.videoHeight,
			drawFrame: (ctx, w, h) => {
				// Contain-fit: the captured surface can change size (a resized window),
				// so letterbox rather than stretch.
				const vw = video.videoWidth || w;
				const vh = video.videoHeight || h;
				const sc = Math.min(w / vw, h / vh);
				const dw = vw * sc;
				const dh = vh * sc;
				ctx.fillStyle = '#000';
				ctx.fillRect(0, 0, w, h);
				ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
			},
			unit: unitIdFor(storedName()),
			getLocation: placeLabel,
			audioTracks,
			onTick: (s) => state?.pill?.update(s),
			onStop: (result, err) => {
				unseal?.();
				unseal = null;
				cleanup();
				if (!result) {
					bodycamToast(err?.message || 'Bodycam recording failed', { error: true });
					return;
				}
				openEvidenceSheet(result);
			},
		});
	} catch (err) {
		cleanup();
		bodycamToast(err?.message || 'Bodycam could not start', { error: true });
		return;
	}

	state.pill = mountRecPill({ onStop: stop, label: 'Bodycam', shortcut: 'Alt+Shift+B' });
	const tabAudio = stream.getAudioTracks().length > 0;
	state.pill.setNote(mic.length ? 'mic on' : tabAudio ? 'page audio' : 'no audio');
	// The browser's own "Stop sharing" button ends the video track: seal what we have.
	stream.getVideoTracks()[0]?.addEventListener('ended', stop, { once: true });
	announce(true);
}

let unseal = null;
export function stop() {
	if (!state?.session || !state.session.recording) return;
	state.session.stop();
	unseal = showSealing();
}

export function toggle() {
	if (state) stop();
	else start();
}

// First instance wins: /bodycam bundles this module and the header loads it
// from /bodycam.js, so on that page two copies can exist. The global points at
// whichever loaded first and nav.js always routes through it.
if (!window.twsSiteBodycam) window.twsSiteBodycam = { toggle, start, stop, isRecording, isSupported };
