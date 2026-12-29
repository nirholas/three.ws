/**
 * The Wyoming side: a TCP listener that Home Assistant connects to, and the
 * state of the session on that socket. Home Assistant runs the whole voice
 * pipeline; this supplies a microphone and a speaker.
 *
 * The pipeline must never depend on a screen, so everything Home Assistant
 * waits for is answered here: `pong` at once, and `played` when a viewer reports
 * it, when the audio's own length plus a grace period has passed, or at once
 * when nobody is watching.
 *
 * Microphone audio is dropped while an answer plays. Otherwise a screen with
 * speakers hears itself and starts the next run.
 */

import { createServer } from 'node:net';
import { EventEmitter } from 'node:events';

import {
	EVENT,
	STAGE,
	MIC_FORMAT,
	WYOMING_VERSION,
	EventDecoder,
	encodeEvent,
	infoEvent,
	pongEvent,
	runPipelineEvent,
	audioStartEvent,
	audioChunkEvent,
	audioStopEvent,
	playedEvent,
	streamingStartedEvent,
	streamingStoppedEvent,
	errorEvent,
	readAudioFormat,
	readText,
	readError,
	readDetection,
} from './protocol.js';
import { STATE, MIC_MODE } from './session.js';

/** Extra time a viewer gets to report playback, after the audio's own length. */
const PLAYED_GRACE_MS = 2000;

/** Home Assistant pings every few seconds, so a socket this quiet is not one. */
const IDLE_SOCKET_MS = 60_000;

/** How long a failed run stays on screen. */
const ERROR_DWELL_MS = 6_000;

/** Home Assistant holds one socket and opens one short probe at a time. */
const MAX_SOCKETS = 8;

/** Time a refused peer gets to read the reason and hang up. */
const REFUSE_LINGER_MS = 2_000;

/** Time Home Assistant gets to close its side when we ask for a new session. */
const RESTART_LINGER_MS = 5_000;

/** Unsent bytes allowed per socket before the peer counts as stuck. */
const MAX_PENDING_BYTES = 4 * 1024 * 1024;

export class WyomingSatellite extends EventEmitter {
	/**
	 * @param {object} options
	 * @param {string} options.name         Device name shown in Home Assistant.
	 * @param {string} options.description  Sub-line shown under it.
	 * @param {string} options.version      This service's version.
	 * @param {string|null} [options.area]  Suggested area for the device.
	 * @param {boolean} [options.paired=true]
	 *        Without an identity it accepts a connection only to say why it refuses.
	 * @param {() => boolean} [options.hasViewer]  Whether a browser is attached.
	 * @param {number} [options.idleSocketMs]  Close a socket that sent nothing for this long.
	 */
	constructor({ name, description, version, area = null, paired = true, hasViewer = () => false, idleSocketMs = IDLE_SOCKET_MS }) {
		super();
		// Every viewer adds a listener, and the viewer servers limit how many there are.
		this.setMaxListeners(0);
		this.name = name;
		this.description = description;
		this.version = version;
		this.area = area;
		this.paired = paired;
		this._hasViewer = hasViewer;

		this._idleSocketMs = idleSocketMs;

		this._server = null;
		/** Every open socket, including refused ones, for the limit and for shutdown. */
		this._sockets = new Set();
		// More than one session is normal: next to its long-lived socket, Home
		// Assistant opens a short one every 30 seconds to re-read `describe`.
		this._sessions = new Map();
		this._active = null;
		this._paused = false;
		/** Home Assistant has a wake word run waiting for audio. */
		this._armed = false;

		this._state = paired ? STATE.DISCONNECTED : STATE.UNPAIRED;
		this._micOpen = false;
		this._micHolder = null;
		this._micMode = null;
		this._micRefusal = null;
		this._micTimestamp = 0;
		this._speaking = false;
		this._playedTimer = null;
		this._errorTimer = null;
		this._playedSent = true;
		this._incomingAudioMs = 0;

		this.counters = { eventsIn: 0, eventsOut: 0, micChunks: 0, ttsChunks: 0, pipelines: 0, connections: 0 };
	}

	get state() {
		return this._state;
	}

	get connected() {
		return !!this._active && !this._active.destroyed;
	}

	/** Open sockets, including Home Assistant's periodic info probe. */
	get openSockets() {
		return this._sessions.size;
	}

	get micOpen() {
		return this._micOpen;
	}

	/** Whoever opened the microphone, as passed to `startMic`, or null. */
	get micHolder() {
		return this._micHolder;
	}

	/** Why `startMic` last returned false, as `{ code, text }` for the screen. */
	get micRefusal() {
		return this._micRefusal;
	}

	/**
	 * Start listening. Resolves with the bound address, for callers that ask for port 0.
	 * @param {number} port
	 * @param {string} [host='0.0.0.0']
	 */
	listen(port, host = '0.0.0.0') {
		return new Promise((resolve, reject) => {
			const server = createServer((socket) => this._accept(socket));
			server.on('error', reject);
			server.listen(port, host, () => {
				this._server = server;
				server.off('error', reject);
				server.on('error', (err) => this.emit('log', { level: 'error', event: 'wyoming.server_error', message: err.message }));
				resolve(server.address());
			});
		});
	}

	async close() {
		this._clearPlayedTimer();
		this._clearErrorTimer();
		for (const session of this._sessions.values()) clearTimeout(session.idleTimer);
		this._sessions.clear();
		for (const socket of this._sockets) socket.destroy();
		this._active = null;
		if (!this._server) return;
		await new Promise((resolve) => this._server.close(resolve));
		this._server = null;
	}

	/* Sockets */

	_accept(socket) {
		this.counters.connections += 1;

		// Before anything else: a reset with no listener would end the process.
		socket.on('error', (err) => {
			this.emit('log', { level: 'warn', event: 'wyoming.socket_error', message: err.message });
			socket.destroy();
		});

		if (this._sockets.size >= MAX_SOCKETS) {
			// The oldest makes room, or sockets that only ping would keep Home Assistant out.
			const oldest = [...this._sockets].find((s) => s !== this._active);
			this.emit('log', { level: 'warn', event: 'wyoming.too_many_sockets', remote: oldest.remoteAddress });
			this._sockets.delete(oldest);
			oldest.destroy();
		}
		this._sockets.add(socket);
		socket.on('close', () => this._sockets.delete(socket));

		if (!this.paired) {
			this.emit('log', { level: 'warn', event: 'wyoming.refused_unpaired', remote: socket.remoteAddress });
			socket.resume();
			socket.end(encodeEvent(errorEvent('This satellite has no identity yet. Start it with --local or with a pairing code.', 'unpaired')));
			setTimeout(() => socket.destroy(), REFUSE_LINGER_MS).unref();
			return;
		}

		socket.setNoDelay(true);
		const idleTimer = setTimeout(() => {
			if (this._active === socket) {
				// A paused satellite hears nothing from Home Assistant until it is unmuted.
				if (this._paused) return;
				this.emit('log', { level: 'warn', event: 'wyoming.idle_timeout' });
			}
			socket.destroy();
		}, this._idleSocketMs);
		idleTimer.unref();
		this._sessions.set(socket, { decoder: new EventDecoder(), idleTimer });
		this.emit('log', { level: 'debug', event: 'wyoming.socket_open', remote: socket.remoteAddress, sockets: this._sessions.size });

		socket.on('data', (chunk) => {
			const session = this._sessions.get(socket);
			if (!session) return;
			session.idleTimer.refresh();
			let events;
			try {
				events = session.decoder.push(chunk);
			} catch (err) {
				this.emit('log', { level: 'error', event: 'wyoming.decode_failed', message: err.message });
				socket.destroy();
				return;
			}
			for (const event of events) {
				this.counters.eventsIn += 1;
				try {
					this._handle(event, socket);
				} catch (err) {
					this.emit('log', { level: 'error', event: 'wyoming.handler_failed', type: event.type, message: err.message });
				}
			}
		});

		const done = (reason) => {
			const session = this._sessions.get(socket);
			if (!session) return;
			clearTimeout(session.idleTimer);
			this._sessions.delete(socket);
			if (this._active !== socket) {
				this.emit('log', { level: 'debug', event: 'wyoming.socket_closed', reason, sockets: this._sessions.size });
				return;
			}
			this._active = null;
			this._revokeMic();
			this._speaking = false;
			this._clearPlayedTimer();
			this._setState(STATE.DISCONNECTED, reason);
			this.emit('ha-disconnected', { reason });
			this.emit('log', { level: 'info', event: 'wyoming.disconnected', reason });
		};

		socket.on('close', () => done('Home Assistant closed the connection'));
	}

	/**
	 * Make this the socket that drives the satellite. Home Assistant sends
	 * `run-satellite` on that one and never on its info probe.
	 */
	_activate(socket) {
		if (this._active === socket) return;
		const stale = this._active;
		this._active = null;
		if (stale && !stale.destroyed) {
			// The newest wins, or a stale socket would lock a reconnecting Home Assistant out.
			this.emit('log', { level: 'warn', event: 'wyoming.replacing_active', remote: socket.remoteAddress });
			stale.destroy();
		}
		this._revokeMic();
		this._active = socket;
		this._armed = false;
		this._speaking = false;
		// An answer from the old connection is not reported to the new one.
		this._clearPlayedTimer();
		this._playedSent = true;
		this._setState(STATE.IDLE, 'Home Assistant connected');
		this.emit('ha-connected', { remote: socket.remoteAddress });
		this.emit('log', { level: 'info', event: 'wyoming.connected', remote: socket.remoteAddress });
	}

	/** Write to the satellite socket, or to a specific one when answering it. */
	_send(event, socket = this._active) {
		if (!socket || socket.destroyed || socket.writableEnded) return false;
		if (socket.writableLength > MAX_PENDING_BYTES) {
			this.emit('log', { level: 'warn', event: 'wyoming.peer_not_reading' });
			socket.destroy();
			return false;
		}
		socket.write(encodeEvent(event));
		this.counters.eventsOut += 1;
		return true;
	}

	/* Inbound */

	_handle(event, socket) {
		// Answered on the socket that asked, so the info probe leaves the session alone.
		switch (event.type) {
			case EVENT.DESCRIBE:
				this._send(infoEvent({
					name: this.name,
					description: this.description,
					area: this.area,
					version: this.version,
				}), socket);
				return;

			case EVENT.PING:
				this._send(pongEvent(typeof event.data?.text === 'string' ? event.data.text : null), socket);
				return;

			case EVENT.PONG:
				return;

			case EVENT.RUN_SATELLITE:
				this._paused = false;
				this._activate(socket);
				this._setState(STATE.IDLE, 'Ready');
				this.emit('log', { level: 'info', event: 'wyoming.run_satellite' });
				return;

			default:
				break;
		}

		// Only the active socket may move the state or the microphone.
		if (socket !== this._active) {
			this.emit('log', { level: 'debug', event: 'wyoming.ignored_on_probe', type: event.type });
			return;
		}

		switch (event.type) {
			case EVENT.PAUSE_SATELLITE:
				// Muted or disabled in Home Assistant: no audio leaves until it says run again.
				this._revokeMic();
				this._paused = true;
				this._setState(STATE.IDLE, 'Paused by Home Assistant');
				this.emit('log', { level: 'info', event: 'wyoming.pause_satellite' });
				return;

			case EVENT.DETECT:
			case EVENT.NOT_DETECTED:
				// Home Assistant re-arms the wake stage as soon as a run ends: while the
				// answer still plays, and even after the microphone was closed.
				this._armed = event.type === EVENT.DETECT;
				if (this._alwaysOn && !this._speaking) this._rest();
				return;

			case EVENT.DETECTION: {
				const name = readDetection(event.data);
				this._armed = false;
				this.counters.pipelines += 1;
				this.emit('wake', { name });
				this._setState(STATE.WAKE, name ? `Heard "${name}"` : 'Wake word detected');
				return;
			}

			case EVENT.TRANSCRIBE:
				this._setState(STATE.LISTENING, 'Listening');
				return;

			case EVENT.VOICE_STARTED:
				this.emit('voice', { speaking: true });
				this._setState(STATE.LISTENING, 'Hearing you');
				return;

			case EVENT.VOICE_STOPPED:
				this.emit('voice', { speaking: false });
				this._setState(STATE.THINKING, 'Working out what you asked for');
				return;

			case EVENT.TRANSCRIPT_START:
				this.emit('transcript', { text: '', final: false });
				return;

			case EVENT.TRANSCRIPT_CHUNK: {
				const text = readText(event.data);
				if (text !== null) this.emit('transcript', { text, final: false, chunk: true });
				return;
			}

			case EVENT.TRANSCRIPT: {
				const text = readText(event.data) ?? '';
				this.emit('transcript', { text, final: true });
				this._setState(STATE.THINKING, 'Thinking');
				return;
			}

			case EVENT.TRANSCRIPT_STOP:
				return;

			case EVENT.SYNTHESIZE: {
				const text = readText(event.data);
				if (text !== null) this.emit('speech', { text });
				this._setState(STATE.THINKING, 'Preparing the answer');
				return;
			}

			case EVENT.AUDIO_START: {
				const format = readAudioFormat(event.data);
				if (!format) {
					this.emit('log', { level: 'warn', event: 'wyoming.bad_audio_start' });
					return;
				}
				this._speaking = true;
				this._playedSent = false;
				this._incomingAudioMs = 0;
				this._clearPlayedTimer();
				this.emit('audio-start', format);
				this._setState(STATE.SPEAKING, 'Speaking');
				return;
			}

			case EVENT.AUDIO_CHUNK: {
				if (!event.payload || !event.payload.length) return;
				const format = readAudioFormat(event.data);
				if (!format) return;
				this.counters.ttsChunks += 1;
				this._incomingAudioMs += (event.payload.length / (format.width * format.channels) / format.rate) * 1000;
				this.emit('audio', { ...format, audio: event.payload });
				return;
			}

			case EVENT.AUDIO_STOP:
				this.emit('audio-stop', { durationMs: Math.round(this._incomingAudioMs) });
				this._finishSpeaking();
				return;

			case EVENT.ERROR: {
				const { text, code } = readError(event.data);
				this._armed = false;
				this.emit('pipeline-error', { text, code });
				this._setState(STATE.ERROR, text);
				this._speaking = false;
				this._scheduleErrorClear();
				return;
			}

			default:
				this.emit('log', { level: 'debug', event: 'wyoming.unhandled', type: event.type });
		}
	}

	/**
	 * Decide when to tell Home Assistant the answer finished playing. The wait
	 * is bounded, because an announcement blocks an automation until `played`.
	 */
	_finishSpeaking() {
		if (!this._hasViewer()) {
			this._sendPlayed('no viewer attached');
			return;
		}
		const wait = Math.round(this._incomingAudioMs) + PLAYED_GRACE_MS;
		this._clearPlayedTimer();
		this._playedTimer = setTimeout(() => this._sendPlayed('viewer playback timed out'), wait);
		this._playedTimer.unref?.();
	}

	/**
	 * Called when a viewer says it finished playing. Ignored while the audio is
	 * still arriving: that report belongs to an earlier answer, and acting on it
	 * would open the microphone in the middle of this one.
	 */
	reportPlayed() {
		if (!this._playedTimer) return;
		this._sendPlayed('viewer finished playback');
	}

	_sendPlayed(reason) {
		this._clearPlayedTimer();
		if (this._playedSent) return;
		this._playedSent = true;
		this._speaking = false;
		this._send(playedEvent());
		this.emit('log', { level: 'debug', event: 'wyoming.played', reason });
		this._rest();
	}

	/** Whether the microphone streams continuously, waiting for a wake word. */
	get _alwaysOn() {
		return this._micOpen && this._micMode === MIC_MODE.WAKE;
	}

	/** The state between runs. */
	_rest() {
		if (!this.connected) this._setState(STATE.DISCONNECTED, 'Home Assistant is not connected');
		else if (this._micOpen) this._setState(STATE.LISTENING, this._alwaysOn ? 'Waiting for the wake word' : 'Listening');
		else this._setState(STATE.IDLE, 'Ready');
	}

	_clearPlayedTimer() {
		if (this._playedTimer) clearTimeout(this._playedTimer);
		this._playedTimer = null;
	}

	/* Outbound */

	/**
	 * Ask Home Assistant to start a pipeline and begin streaming microphone
	 * audio into it.
	 *
	 * @param {string} [mode]  'wake' streams continuously and lets Home
	 *                         Assistant's own wake word decide; 'command' skips
	 *                         the wake stage for a push-to-talk button.
	 * @param {unknown} [holder]  Who opened it. See `micHolder`.
	 * @returns {boolean} false when it cannot start. See `micRefusal`.
	 */
	startMic(mode = MIC_MODE.WAKE, holder = null) {
		if (!this.connected) {
			this._micRefusal = { code: 'not_connected', text: 'Home Assistant is not connected, so there is nothing to listen with.' };
			return false;
		}
		if (this._paused) {
			this._micRefusal = { code: 'paused', text: 'This satellite is muted in Home Assistant.' };
			return false;
		}
		if (this._micOpen) return true;

		// After an always-on session ends, Home Assistant leaves a wake word run waiting,
		// and any new run hangs while it tries to cancel that one. A wake word session can
		// use it. Push to talk cannot, and only a new connection clears it.
		if (this._armed && mode === MIC_MODE.COMMAND) {
			this._micRefusal = { code: 'restarting', text: 'Home Assistant is restarting the voice session. Try again in a few seconds.' };
			// Politely: after a reset Home Assistant waits ten seconds longer to come back.
			const socket = this._active;
			socket.end();
			setTimeout(() => socket.destroy(), RESTART_LINGER_MS).unref();
			return false;
		}
		if (!this._armed) this._requestRun(mode);
		this._send(streamingStartedEvent());
		this._send(audioStartEvent({ ...MIC_FORMAT, timestamp: 0 }));
		this._micOpen = true;
		this._micHolder = holder;
		this._micMode = mode;
		this._micTimestamp = 0;
		// Audio is dropped until the answer is over, so it does not say it is listening before that.
		if (!this._speaking) this._rest();
		this.emit('log', { level: 'info', event: 'wyoming.mic_start', mode });
		return true;
	}

	_requestRun(mode) {
		this._armed = false;
		this._send(mode === MIC_MODE.COMMAND
			? runPipelineEvent({ startStage: STAGE.ASR, endStage: STAGE.TTS, restartOnEnd: false })
			: runPipelineEvent({ startStage: STAGE.WAKE, endStage: STAGE.TTS, restartOnEnd: true }));
	}

	/**
	 * Forward one chunk of microphone audio: 16 kHz, 16-bit, mono.
	 * @param {Buffer|Uint8Array} pcm
	 */
	pushMic(pcm) {
		if (!this._micOpen || !pcm?.length) return false;
		if (this._speaking) return false;
		this._send(audioChunkEvent({ ...MIC_FORMAT, timestamp: this._micTimestamp, audio: pcm }));
		this._micTimestamp += Math.round((pcm.length / (MIC_FORMAT.width * MIC_FORMAT.channels) / MIC_FORMAT.rate) * 1000);
		this.counters.micChunks += 1;
		return true;
	}

	/** Stop streaming. Home Assistant treats `audio-stop` as end of utterance. */
	stopMic() {
		if (!this._micOpen) return false;
		this._closeMic();
		this._send(audioStopEvent(this._micTimestamp));
		this._send(streamingStoppedEvent());
		this.emit('log', { level: 'info', event: 'wyoming.mic_stop' });
		if (this._state === STATE.LISTENING) this._setState(STATE.IDLE, 'Ready');
		return true;
	}

	_closeMic() {
		this._micOpen = false;
		this._micHolder = null;
	}

	/** Close the microphone although its holder did not ask, and say whose it was. */
	_revokeMic() {
		const holder = this._micHolder;
		if (!this._micOpen) return;
		if (this.connected) this.stopMic();
		else this._closeMic();
		this.emit('mic-revoked', { holder });
	}

	/** Show a failure for a moment, then rest. Any newer state cancels it. */
	_scheduleErrorClear() {
		this._clearErrorTimer();
		this._errorTimer = setTimeout(() => {
			this._errorTimer = null;
			if (this._state !== STATE.ERROR) return;
			// Still in the error state, so Home Assistant did not restart the run itself.
			// Newer versions wait to be asked again.
			if (this._alwaysOn) this._requestRun(MIC_MODE.WAKE);
			this._rest();
		}, ERROR_DWELL_MS);
		this._errorTimer.unref?.();
	}

	_clearErrorTimer() {
		if (this._errorTimer) clearTimeout(this._errorTimer);
		this._errorTimer = null;
	}

	_setState(state, detail = null) {
		if (state !== STATE.ERROR) this._clearErrorTimer();
		if (this._state === state && !detail) return;
		this._state = state;
		this.emit('state', { state, detail });
	}

	/** A snapshot for the health endpoint. */
	snapshot() {
		return {
			name: this.name,
			version: this.version,
			wyoming: WYOMING_VERSION,
			paired: this.paired,
			state: this._state,
			ha_connected: this.connected,
			mic_open: this._micOpen,
			counters: { ...this.counters },
		};
	}
}
