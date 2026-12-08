// SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
// SPDX-License-Identifier: Apache-2.0

/**
 * A three.ws face for NVIDIA's Nemotron Voice Agent blueprint.
 *
 * The page is a plain Pipecat client (the same @pipecat-ai/client-js and
 * SmallWebRTC transport the blueprint's own UI uses) talking to the
 * blueprint's `threews-face` example. Two things drive the avatar:
 *
 * - Its mouth follows the bot's audio track itself. The track plays through
 *   Web Audio, and a tap delayed by the context's output latency feeds the
 *   AnalyserNode that `<agent-3d>.lipSyncFrom()` reads, so the mouth moves
 *   with the sound the listener hears, whatever the network did to it.
 *   `?mouthLead=<ms>` holds the voice back by up to that much (less the
 *   output latency, which already counts) so the mouth runs ahead of it,
 *   trading reply latency for tighter sync on avatars that smooth their mouth.
 * - Gestures, the listening pose and captions come from the RTVI server
 *   messages `pipecat-threews` publishes (`source: "threews.avatar"`), plus
 *   the blueprint's own transcription and latency messages.
 */

import { PipecatClient, RTVIEvent } from 'https://esm.sh/@pipecat-ai/client-js@1.16.0';
import { SmallWebRTCTransport } from 'https://esm.sh/@pipecat-ai/small-webrtc-transport@1.11.2?deps=@pipecat-ai/client-js@1.16.0';
import { micErrorMessage } from './device-error.js';
import { appendTurn } from './transcript-log.js';

const AVATAR_TOPIC = 'threews.avatar';
const DEFAULT_BODY = 'https://three.ws/avatars/default.glb';
const DEFAULT_SERVER = 'http://127.0.0.1:7860';
const PIPELINE_MODE = 'threews-face';
const MAX_TAP_DELAY_S = 1;
const MAX_MOUTH_LEAD_MS = 600;

const $ = (id) => document.getElementById(id);
const avatar = $('avatar');
const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------------------
// Bot voice: playback plus the delayed analyser tap the mouth reads.

class BotVoice {
	constructor(sink, leadMs = 0) {
		this.sink = sink;
		this.ctx = null;
		this.source = null;
		this.release = null;
		this.leadSec = Math.min(MAX_MOUTH_LEAD_MS, Math.max(0, leadMs)) / 1000;
		this.outputLatencySec = -1;
		// Seconds from the WebRTC track to the listener's ear, and to the mouth's analyser.
		this.heardDelaySec = 0;
		this.tapDelaySec = 0;
	}

	/** Create (or resume) the AudioContext. Call from a user gesture. */
	context() {
		if (!this.ctx || this.ctx.state === 'closed') {
			this.ctx = new AudioContext({ latencyHint: 'interactive' });
			this.outputLatencySec = -1;
			this.playDelay = this.ctx.createDelay(MAX_TAP_DELAY_S);
			this.playDelay.connect(this.ctx.destination);
			this.delay = this.ctx.createDelay(MAX_TAP_DELAY_S);
			this.analyser = this.ctx.createAnalyser();
			// lip-sync-analyser.js splits bins assuming fftSize 256.
			this.analyser.fftSize = 256;
			this.analyser.smoothingTimeConstant = 0.5;
			this.tapMute = this.ctx.createGain();
			this.tapMute.gain.value = 0;
			this.delay.connect(this.analyser);
			this.analyser.connect(this.tapMute);
			// A muted path to the destination keeps the tap pulled by the graph.
			this.tapMute.connect(this.ctx.destination);
		}
		this.ctx.resume().catch(() => {});
		return this.ctx;
	}

	attach(track) {
		this.detachSource();
		const ctx = this.context();
		const stream = new MediaStream([track]);
		// Chrome only delivers a remote WebRTC track to Web Audio while a media
		// element is playing it; the element itself stays muted.
		this.sink.srcObject = stream;
		this.sink.play().catch(() => {});
		this.source = ctx.createMediaStreamSource(stream);
		this.source.connect(this.playDelay);
		this.source.connect(this.delay);
		this.syncDelay();
		this.release = avatar.lipSyncFrom(this.analyser);
	}

	/**
	 * Output latency is reported late and can change; re-read it each frame.
	 * The listener hears the track after play + output latency; the mouth reads
	 * it after the tap delay. The tap is set so the mouth's input runs
	 * `leadSec` ahead of the heard voice, holding the voice back only for the
	 * part of the lead the output latency does not already cover.
	 */
	syncDelay() {
		if (!this.ctx) return 0;
		const out = Math.min(MAX_TAP_DELAY_S, (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0));
		if (out !== this.outputLatencySec) {
			this.outputLatencySec = out;
			const play = Math.max(0, this.leadSec - out);
			this.tapDelaySec = Math.min(MAX_TAP_DELAY_S, play + out - this.leadSec);
			this.heardDelaySec = play + out;
			this.playDelay.delayTime.value = play;
			this.delay.delayTime.value = this.tapDelaySec;
		}
		return out;
	}

	detachSource() {
		this.release?.();
		this.release = null;
		try {
			this.source?.disconnect();
		} catch {}
		this.source = null;
		this.sink.srcObject = null;
	}
}

const voice = new BotVoice($('bot-sink'), Number(params.get('mouthLead')) || 0);

// ---------------------------------------------------------------------------
// UI state.

const ui = {
	setStatus(state, text) {
		$('status').dataset.state = state;
		$('status-text').textContent = text;
	},
	setConnecting(busy) {
		const btn = $('connect');
		btn.setAttribute('aria-busy', String(busy));
		btn.disabled = busy;
	},
	setLive(live) {
		const btn = $('connect');
		btn.dataset.live = String(live);
		btn.querySelector('.label').textContent = live ? 'Hang up' : 'Connect and talk';
		$('mute').disabled = !live;
		$('record').disabled = !live;
		if (!live) {
			$('mute').setAttribute('aria-pressed', 'false');
			$('mute').textContent = 'Mute mic';
		}
	},
	showConnError(title, text) {
		$('conn-error-title').textContent = title;
		$('conn-error-text').textContent = text;
		$('conn-error').hidden = false;
	},
	clearConnError() {
		$('conn-error').hidden = true;
	},
	caption(who, text) {
		const el = $(who === 'user' ? 'caption-user' : 'caption-bot');
		el.textContent = text;
		el.hidden = !text;
	},
	log(who, text) {
		if (appendTurn($('log'), who, text)) $('log-empty').hidden = true;
	},
};

// ---------------------------------------------------------------------------
// Avatar choice: ?avatar=<GLB URL>, ?agent=<three.ws agent id>, the form, or a local file.

let objectUrl = null;

function setAvatar(value) {
	const v = String(value || '').trim();
	$('stage-error').hidden = true;
	$('stage-skeleton').classList.remove('done');
	$('stage-progress').textContent = 'Loading avatar';
	if (objectUrl && v !== objectUrl) {
		URL.revokeObjectURL(objectUrl);
		objectUrl = null;
	}
	if (!v || /^(https?:|blob:)/i.test(v)) {
		avatar.removeAttribute('agent-id');
		avatar.setAttribute('body', v || DEFAULT_BODY);
	} else {
		avatar.removeAttribute('body');
		avatar.setAttribute('agent-id', v);
	}
	// A new body reloads the scene, which drops the analyser hookup.
	if (voice.analyser && voice.source) voice.release = avatar.lipSyncFrom(voice.analyser);
}

avatar.addEventListener('agent:load-progress', (e) => {
	const pct = Math.round(e.detail?.pct ?? 0);
	$('stage-progress').textContent = pct ? `Loading avatar ${pct}%` : 'Loading avatar';
});
avatar.addEventListener('agent:ready', () => {
	$('stage-skeleton').classList.add('done');
	if (typeof avatar.lipSyncFrom !== 'function') {
		showStageError(
			'This avatar cannot lip sync',
			'This <agent-3d> build has no lipSyncFrom(). Load it from https://three.ws/agent-3d/1.5/agent-3d.js or newer.',
		);
	}
});
function showStageError(title, text) {
	$('stage-error-title').textContent = title;
	$('stage-error-text').textContent = text;
	$('stage-error').hidden = false;
}
avatar.addEventListener('agent:error', (e) => {
	$('stage-skeleton').classList.add('done');
	const msg = e.detail?.error?.message || e.detail?.message || 'The model could not be fetched or parsed.';
	showStageError(
		'The avatar did not load',
		`${msg} Check that the URL serves a .glb with CORS enabled, or that the agent id exists.`,
	);
});
// A body URL that 404s or blocks CORS does not fail the element: it swaps in
// the default avatar and says so with this event. Tell the visitor, since the
// face they see is not the one they asked for.
avatar.addEventListener('agent:body-fallback', (e) => {
	const uri = e.detail?.uri || 'that URL';
	showStageError(
		'Showing the default avatar instead',
		`${uri} could not be loaded (it may not exist, or its server does not allow cross-origin requests). Check the URL, or choose a local .glb file.`,
	);
});
$('stage-error-reset').addEventListener('click', () => {
	$('avatar-input').value = '';
	setAvatar(DEFAULT_BODY);
});
$('avatar-form').addEventListener('submit', (e) => {
	e.preventDefault();
	setAvatar($('avatar-input').value);
});
$('avatar-file').addEventListener('change', (e) => {
	const file = e.target.files?.[0];
	if (!file) return;
	const url = URL.createObjectURL(file);
	setAvatar(url);
	objectUrl = url;
	$('avatar-input').value = file.name;
});

if (params.get('agent')) setAvatar(params.get('agent'));
else if (params.get('avatar')) setAvatar(params.get('avatar'));
$('avatar-input').value = params.get('agent') || params.get('avatar') || '';

// ---------------------------------------------------------------------------
// Avatar cues from pipecat-threews.

function onAvatarCue(msg) {
	switch (msg.type) {
		case 'gesture':
			if (msg.name === 'wave') avatar.wave?.();
			else avatar.playEmote?.(msg.name);
			break;
		case 'speech_started':
			avatar.expressEmotion?.('curiosity', 0.6);
			break;
		case 'transcript':
			// The whole reply, published once its speech is synthesised.
			ui.log('bot', msg.text);
			break;
		default:
			break;
	}
}

// ---------------------------------------------------------------------------
// Frame rate readout (and the per-frame output-latency re-read).

const fps = { frames: 0, since: performance.now(), value: 0 };
function frame(now) {
	voice.syncDelay();
	fps.frames++;
	if (now - fps.since >= 1000) {
		fps.value = (fps.frames * 1000) / (now - fps.since);
		fps.frames = 0;
		fps.since = now;
		$('fps').textContent = `${fps.value.toFixed(0)} fps`;
	}
	requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// Connection.

let client = null;
let botLine = '';
let userLine = '';
let micError = null;

function serverBase() {
	const raw = $('server').value.trim() || DEFAULT_SERVER;
	return raw.replace(/\/+$/, '');
}

$('server').value = params.get('server') || localStorage.getItem('nva-face-server') || DEFAULT_SERVER;

async function startSession(base) {
	let res;
	try {
		res = await fetch(`${base}/api/start`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ pipeline_mode: PIPELINE_MODE }),
		});
	} catch {
		throw Object.assign(new Error(`Nothing answered at ${base}.`), {
			title: 'Server unreachable',
			hint: 'Start it with scripts/start.sh, or check the URL. A self-signed https:// server must be opened once in this browser to accept its certificate, or started with PIPELINE_TLS=false.',
		});
	}
	if (!res.ok) {
		const body = await res.text().catch(() => '');
		let detail = body;
		try {
			detail = JSON.parse(body).detail ?? body;
		} catch {}
		const unknown = /pipeline|example/i.test(String(detail)) && res.status === 400;
		throw Object.assign(new Error(`HTTP ${res.status}: ${String(detail).slice(0, 240)}`), {
			title: unknown ? 'The face overlay is not applied' : 'The blueprint refused the session',
			hint: unknown
				? 'Run scripts/apply.py against the blueprint checkout and restart nva-pipecat.'
				: 'A 503 means a hosted NVIDIA endpoint is not ready: check NVIDIA_API_KEY in the blueprint .env and retry.',
		});
	}
	const { webrtcUrl } = await res.json();
	if (!webrtcUrl) throw Object.assign(new Error('/api/start returned no webrtcUrl.'), { title: 'Unexpected reply' });
	let iceServers = [];
	try {
		const ice = await fetch(`${base}/api/ice-servers`);
		if (ice.ok) iceServers = (await ice.json()).iceServers ?? [];
	} catch {}
	return { endpoint: new URL(webrtcUrl, `${base}/`).href, iceServers };
}

async function connect() {
	ui.clearConnError();
	ui.setConnecting(true);
	ui.setStatus('connecting', 'Connecting');
	voice.context();
	const base = serverBase();
	localStorage.setItem('nva-face-server', base);
	try {
		const { endpoint, iceServers } = await startSession(base);
		client = new PipecatClient({
			transport: new SmallWebRTCTransport({ iceServers }),
			enableMic: true,
			enableCam: false,
			callbacks: {},
		});
		micError = null;
		wireClient(client);
		await client.connect({ webrtcRequestParams: { endpoint } });
		// A refused microphone does not fail connect(); DeviceError says so.
		if (micError) throw micError;
		ui.setLive(true);
		ui.setStatus('listening', 'Listening');
	} catch (err) {
		await hangUp();
		const mic = micError ?? micErrorMessage(err?.name === 'NotAllowedError' ? { devices: ['mic'], type: 'permissions' } : null);
		ui.showConnError(
			mic?.title || err.title || 'Could not connect',
			mic?.text || [err.message, err.hint].filter(Boolean).join(' '),
		);
		ui.setStatus('error', 'Not connected');
	} finally {
		ui.setConnecting(false);
	}
}

function wireClient(c) {
	c.on(RTVIEvent.DeviceError, (err) => {
		const mic = micErrorMessage(err);
		if (!mic || micError) return;
		micError = mic;
		// Late errors (after connect() resolved) end the call here; early ones
		// are thrown from connect() so its catch shows them.
		if (client === c && $('connect').dataset.live === 'true') {
			hangUp().then(() => {
				ui.showConnError(mic.title, mic.text);
				ui.setStatus('error', 'Not connected');
			});
		}
	});
	c.on(RTVIEvent.TrackStarted, (track, participant) => {
		if (track.kind === 'audio' && !participant?.local) voice.attach(track);
	});
	c.on(RTVIEvent.ServerMessage, (data) => {
		if (data?.source === AVATAR_TOPIC) onAvatarCue(data);
		else if (data?.type === 'user-bot-latency' && Number.isFinite(data.latency)) {
			$('latency').textContent = `${Math.round(data.latency * 1000)} ms voice-to-voice`;
			$('latency').hidden = false;
		}
	});
	c.on(RTVIEvent.UserTranscript, (data) => {
		const text = data.text?.trim() ?? '';
		ui.caption('user', userLine ? `${userLine} ${text}` : text);
		if (data.final && text) {
			userLine = userLine ? `${userLine} ${text}` : text;
			ui.log('user', text);
		}
	});
	c.on(RTVIEvent.BotTtsText, (data) => {
		botLine = botLine ? `${botLine} ${data.text}` : data.text;
		ui.caption('bot', botLine);
	});
	c.on(RTVIEvent.BotStartedSpeaking, () => {
		userLine = '';
		ui.setStatus('speaking', 'Speaking');
	});
	c.on(RTVIEvent.BotStoppedSpeaking, () => {
		botLine = '';
		ui.setStatus('listening', 'Listening');
	});
	c.on(RTVIEvent.UserStartedSpeaking, () => {
		if (!userLine) ui.caption('user', '');
	});
	c.on(RTVIEvent.Disconnected, () => {
		if (client === c) hangUp();
	});
	c.on(RTVIEvent.Error, (msg) => {
		const text = msg?.data?.message || msg?.data?.error || 'The pipeline reported an error.';
		ui.showConnError('Pipeline error', String(text));
	});
}

async function hangUp() {
	const c = client;
	client = null;
	stopRecording();
	voice.detachSource();
	botLine = '';
	userLine = '';
	ui.caption('bot', '');
	ui.caption('user', '');
	ui.setLive(false);
	ui.setStatus('idle', 'Not connected');
	if (c) {
		try {
			await c.disconnect();
		} catch {}
	}
}

$('connect').addEventListener('click', () => {
	if (client) hangUp();
	else connect();
});

$('mute').addEventListener('click', () => {
	if (!client) return;
	const muted = $('mute').getAttribute('aria-pressed') !== 'true';
	client.enableMic(!muted);
	$('mute').setAttribute('aria-pressed', String(muted));
	$('mute').textContent = muted ? 'Unmute mic' : 'Mute mic';
});

// ---------------------------------------------------------------------------
// Record a clip: the avatar's canvas plus both sides of the conversation.

let recorder = null;

function stopRecording() {
	if (recorder && recorder.state !== 'inactive') recorder.stop();
}

$('record').addEventListener('click', () => {
	if (recorder && recorder.state === 'recording') {
		stopRecording();
		return;
	}
	const canvas = avatar.shadowRoot?.querySelector('canvas');
	if (!canvas || !client) return;
	const ctx = voice.context();
	const mix = ctx.createMediaStreamDestination();
	// The voice as the listener hears it: after the play delay.
	voice.playDelay.connect(mix);
	const micTrack = client.tracks()?.local?.audio;
	let micSource = null;
	if (micTrack) {
		micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
		micSource.connect(mix);
	}
	const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...mix.stream.getAudioTracks()]);
	const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) =>
		MediaRecorder.isTypeSupported(t),
	);
	const chunks = [];
	recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 });
	recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
	recorder.onstop = () => {
		try {
			voice.playDelay.disconnect(mix);
		} catch {}
		micSource?.disconnect();
		const blob = new Blob(chunks, { type: 'video/webm' });
		const link = $('download');
		if (link.href) URL.revokeObjectURL(link.href);
		link.href = URL.createObjectURL(blob);
		link.download = `nemotron-voice-agent-face-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
		link.hidden = false;
		$('record').textContent = 'Record clip';
		window.dispatchEvent(new CustomEvent('threews-face:clip', { detail: { blob } }));
	};
	recorder.start(1000);
	$('record').textContent = 'Stop recording';
});

// Measurement hook for scripts/measure-sync.mjs: read-only handles, no behaviour.
window.threewsFace = { avatar, voice, fps, get client() { return client; } };
