// Grok Voice realtime speech-to-speech client.
//
// The browser asks our broker (/api/voice/grok/session) for a short-lived xAI
// client secret, opens the realtime WebSocket with it as the
// `xai-client-secret.<secret>` subprotocol, streams the microphone up as 16 kHz
// PCM16 and plays the 24 kHz PCM16 reply through StreamSpeechPlayer, whose
// output-latency-delayed analyser drives the avatar's mouth. The server key
// never reaches this file: only the ephemeral secret does.
//
// Construct it with { agentId, mouth } (plus mode 'ptt' for push-to-talk) and
// call connect(). It dispatches four events: `state` (detail.state is one of
// connecting, listening, thinking, speaking, reconnecting, closed, error),
// `transcript` ({ role, text, final, itemId }), `latency` ({ kind: 'response'
// or 'mouth', ms }) and `error` ({ code, message, status }). In push-to-talk
// mode pressTalk() and releaseTalk() bracket each utterance; close() ends it.
//
// Turn detection: open mic uses server VAD (the server decides when the user
// stopped and interrupts its own reply on barge-in); push-to-talk disables VAD
// and commits the buffer on release. Either way, when the user talks over a
// reply the local playback is cut, the late audio of that reply is dropped,
// and the server is told exactly how much was heard (conversation.item.truncate)
// so the model's memory of the turn matches what the listener got.
//
// Reconnect: an unexpected close reopens the socket, reusing the secret while
// it is still valid and minting a new one after, and resumes the conversation
// with ?conversation_id= (session resumption is opted into on every connect).
//
// Function tools (opt-in): pass `tools` (realtime function tool schemas) and
// `onToolCall(name, args, callId)`. Each documented
// response.function_call_arguments.done runs the handler once per call_id,
// off the audio path; its result goes back as a function_call_output item,
// and one response.create follows once every call of that turn has answered
// and no reply is active (docs.x.ai speech to speech, "Parallel tool
// calling"). A call that finishes after the visitor started talking again
// still sends its output but asks for no reply of its own. A `tool` event
// ({ name, args, status: running | done | error, ms, callId, result })
// reports each call. Without `tools` and `onToolCall` nothing here changes.
//
// Context from the page: injectContext(text) adds a system item, which xAI
// follows as a standing instruction. Something that just happened (a walk
// ended, a model finished) goes through reportEvent(text) instead, as a user
// item marked as not said by the person: in a live run (2026-12-19) Grok
// ignored such news sent as a system item and repeated what it said before,
// and acted on the same text sent this way.
//
// A response.create that xAI neither starts (response.created) nor refuses
// (error) within responseStartTimeoutMs is asked for once more, then given up,
// so one dropped request never leaves the session waiting on a reply that is
// not coming (seen once in the same live run).

import { MicCapture, PcmDownsampler } from './mic-capture.js';
import { StreamSpeechPlayer } from './stream-speech-player.js';

const INPUT_CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz, the documented flush size
const SECRET_SAFETY_MS = 5_000;
const MAX_RECONNECTS = 3;
const STABLE_CONNECTION_MS = 15_000;
const MOUTH_OPEN_THRESHOLD = 0.05;
const RESPONSE_START_TIMEOUT_MS = 8_000;
const STATES = new Set(['idle', 'connecting', 'listening', 'thinking', 'speaking', 'reconnecting', 'closed', 'error']);

/** Leads every reportEvent item, so the model knows the person did not say it. */
export const EVENT_NOTE_PREFIX = '(Not said by the person: a note from the page.)';

export class GrokVoiceClientError extends Error {
	constructor(code, message, status) {
		super(message);
		this.code = code;
		this.status = status;
	}
}

/** Int16 PCM to base64 without building one giant string (stack-safe on long chunks). */
export function pcm16ToBase64(int16) {
	const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	}
	return btoa(bin);
}

function base64ByteLength(b64) {
	if (!b64) return 0;
	const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
	return (b64.length * 3) / 4 - pad;
}

export class GrokRealtime extends EventTarget {
	/**
	 * @param {object} [o]
	 * @param {string} [o.sessionUrl]       broker endpoint (absolute for embeds on other origins)
	 * @param {string} [o.agentId]          agent whose persona and Grok voice to use
	 * @param {string} [o.voice]            explicit Grok voice id
	 * @param {'open'|'ptt'} [o.mode]       open mic (server VAD) or push-to-talk
	 * @param {{ setMouthShape(s:object):void }} [o.mouth]  amplitude mouth target; omit when the
	 *        caller drives its own lipsync from `analyser`
	 * @param {AudioContext} [o.ctx]        playback context; created (and owned) when omitted
	 * @param {RequestCredentials} [o.credentials]
	 * @param {() => Promise<object>} [o.mint]  mints the session itself instead of calling
	 *        sessionUrl; resolves the broker's shape { client_secret, expires_at, ws_url,
	 *        session } or throws GrokVoiceClientError (a page on the visitor's own key)
	 */
	constructor({
		sessionUrl = '/api/voice/grok/session',
		agentId = null,
		voice = null,
		mode = 'open',
		mouth = null,
		ctx = null,
		credentials = 'include',
		fetchImpl = null,
		WebSocketImpl = null,
		MicImpl = MicCapture,
		now = () => performance.now(),
		sessionMode = null,
		tools = null,
		onToolCall = null,
		microphone = true,
		responseStartTimeoutMs = RESPONSE_START_TIMEOUT_MS,
		mint = null,
	} = {}) {
		super();
		this.sessionUrl = sessionUrl;
		this.agentId = agentId;
		this.voice = voice;
		this.mode = mode === 'ptt' ? 'ptt' : 'open';
		this.mouth = mouth;
		this.credentials = credentials;
		this._fetch = fetchImpl || ((...a) => fetch(...a));
		this._mintImpl = typeof mint === 'function' ? mint : null;
		this._WS = WebSocketImpl || globalThis.WebSocket;
		this._Mic = MicImpl;
		this._clock = now;
		this._ctx = ctx;
		this._ownsCtx = !ctx;
		this.state = 'idle';
		this.session = null; // broker reply: { client_secret, expires_at, ws_url, model, session }
		this.conversationId = null;
		this.player = null;
		this._ws = null;
		this._mic = null;
		this._down = null;
		this._pending = [];
		this._pendingLen = 0;
		this._talking = false;
		this._closed = false;
		this._reconnects = 0;
		this._openedAt = 0;
		this._userPartial = new Map();
		this._resetTurnMarks();
		this._item = null; // assistant item being played: { id, samples, firstStart }
		this._dropItems = new Set();
		this._mouthRaf = 0;
		// Function tools (see the header). sessionMode is sent to the broker as
		// `mode` so it can add its own tools and instructions (world mode).
		this.sessionMode = typeof sessionMode === 'string' && sessionMode ? sessionMode : null;
		// microphone: false opens a session without capture, for typed turns only
		// (a visitor without a microphone, or one who would rather type).
		this.microphone = microphone !== false;
		this.tools = Array.isArray(tools) && tools.length ? tools : null;
		this.onToolCall = typeof onToolCall === 'function' ? onToolCall : null;
		this._seenCalls = new Set();
		this._pendingCalls = new Map(); // call_id -> turn epoch it was asked in
		this._turnEpoch = 0; // bumps whenever the visitor starts a new turn
		this._responseActive = false;
		this._awaitingCreated = false;
		this._needsResponse = false;
		this._idleQueue = [];
		this._outbox = []; // tool outputs waiting for a reconnected socket
		this._configPending = false; // a session.update with server-side tools awaits session.updated
		this._userSpeaking = false; // between server VAD's speech_started and speech_stopped
		this._serverToolsRefused = false;
		this._typedSeq = 0;
		this._responseStartTimeoutMs = responseStartTimeoutMs;
		this._startTimer = 0; // waits for response.created after each response.create
		this._startRetried = false;
	}

	/** The analyser the reply audio flows through, delayed to what the listener hears. */
	get analyser() {
		return this.player?.analyser || null;
	}

	/** The playback AudioContext (for a recorder that mixes the reply in). */
	get audioContext() {
		return this._ctx || null;
	}

	/** The node the reply audio leaves through before the speakers. */
	get outputNode() {
		return this.player?.out || null;
	}

	/** The live microphone MediaStream, once capture has started. */
	get micStream() {
		return this._mic?.stream || null;
	}

	/** Mint a session, open the socket, start the microphone. Rejects with GrokVoiceClientError. */
	async connect() {
		if (this._closed) throw new GrokVoiceClientError('closed', 'This voice session was closed. Start a new one.');
		this._setState('connecting');
		try {
			this.session = await this._mint();
			// close() can land during any await here; carrying on would build a
			// player, a socket and a live microphone for a session nobody holds.
			this._assertOpen();
			this._ensurePlayer();
			await this._openSocket();
			this._assertOpen();
			if (this.microphone) await this._startMic();
			this._assertOpen();
		} catch (err) {
			if (this._closed) throw closedError();
			const e = err instanceof GrokVoiceClientError ? err : new GrokVoiceClientError(err?.code || 'connect_failed', err?.message || String(err));
			this._fail(e);
			throw e;
		}
		this._setState(this.mode === 'ptt' ? 'idle' : 'listening');
	}

	/** Push-to-talk: start sending the microphone. Talking over a reply interrupts it. */
	pressTalk() {
		if (this.mode !== 'ptt' || this._closed || this._talking) return;
		if (this._item && this.player?.speaking) {
			this._send({ type: 'response.cancel' });
			this._bargeIn();
		}
		this._send({ type: 'input_audio_buffer.clear' });
		this._down?.reset();
		this._pending = [];
		this._pendingLen = 0;
		this._talking = true;
		this._setState('listening');
	}

	/** Push-to-talk: stop sending, commit what was said and ask for the reply. */
	releaseTalk() {
		if (this.mode !== 'ptt' || !this._talking) return;
		this._talking = false;
		this._flushInput(true);
		this._resetTurnMarks();
		this._turnMarks.speechEnd = this._clock();
		this._send({ type: 'input_audio_buffer.commit' });
		// This reply covers anything injected while the button was held.
		this._needsResponse = false;
		this._request({ type: 'response.create' });
		this._setState('thinking');
	}

	/** Switch between open mic and push-to-talk on a live session. */
	setMode(mode) {
		const next = mode === 'ptt' ? 'ptt' : 'open';
		if (next === this.mode) return;
		this.mode = next;
		this._talking = false;
		this._sendSessionUpdate();
		if (this._ws) this._setState(next === 'ptt' ? 'idle' : 'listening');
	}

	/** Stop everything: socket (code 1000), microphone, playback, owned audio context. */
	close() {
		if (this._closed) return;
		this._closed = true;
		cancelAnimationFrame(this._mouthRaf);
		clearTimeout(this._reconnectTimer);
		clearTimeout(this._startTimer);
		const ws = this._ws;
		this._ws = null;
		if (ws) {
			ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
			try {
				ws.close(1000, 'client closed');
			} catch {}
		}
		this._abortOpen?.();
		this._abortOpen = null;
		this._mic?.dispose();
		this._mic = null;
		this.player?.dispose();
		this.player = null;
		if (this._ownsCtx && this._ctx && this._ctx.state !== 'closed') this._ctx.close().catch(() => {});
		this._ctx = null;
		this._setState('closed');
	}

	/**
	 * Send a typed line as a user turn on the live session (the "type instead"
	 * path). Interrupts a reply that is playing. Returns false when there is no
	 * open session.
	 */
	sendText(text) {
		const t = String(text || '').trim();
		if (!t || this._closed) return false;
		const open = this._ws?.readyState === 1;
		// A line typed while the session is still connecting, or while a dropped
		// socket reconnects, is kept and goes out right after the session config
		// when the socket opens (_flushOutbox, then _continue). The world page
		// enables its type box and starter chips as soon as a session starts, and a
		// line sent in that gap used to vanish with no reply.
		if (!open && this.state !== 'connecting' && this.state !== 'reconnecting') return false;
		if (open && this._responseActive) this._send({ type: 'response.cancel' });
		if (this._item && this.player?.speaking) this._bargeIn();
		this._turnEpoch++;
		this._resetTurnMarks();
		this._turnMarks.speechEnd = this._clock();
		const itemId = `typed-${++this._typedSeq}`;
		this._sendOrQueue({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: t }] } });
		this._emit('transcript', { role: 'user', text: t, final: true, itemId, typed: true });
		this._needsResponse = true;
		this._setState('thinking');
		this._whenIdle(() => this._continue());
		return true;
	}

	/**
	 * Tell the model something that happened outside the conversation (a model
	 * finished in the background) as a system item, then let it speak about it
	 * once nothing else is being said. If the visitor starts a turn first, the
	 * item stays in context and their turn's reply covers it.
	 */
	injectContext(text, { respond = true } = {}) {
		const t = String(text || '').trim();
		if (!t || this._closed) return false;
		this._sendOrQueue({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: t }] } });
		if (respond) {
			this._needsResponse = true;
			this._whenIdle(() => this._continue());
		}
		return true;
	}

	/**
	 * Tell the model about something that just happened on the page (a walk
	 * ended, a model finished), as a user item marked with EVENT_NOTE_PREFIX
	 * (see the header for why not a system item). Never shown as a transcript
	 * line. With respond, the model speaks about it once nothing else is being
	 * said, under the same rules as injectContext.
	 */
	reportEvent(text, { respond = true } = {}) {
		const t = String(text || '').trim();
		if (!t || this._closed) return false;
		this._sendOrQueue({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `${EVENT_NOTE_PREFIX} ${t}` }] } });
		if (respond) {
			this._needsResponse = true;
			this._whenIdle(() => this._continue());
		}
		return true;
	}

	/**
	 * Speak one fixed line verbatim (xAI force_message: synthesized, not
	 * generated; it is the whole turn, so no response.create follows). Waits
	 * for any reply in progress to finish first.
	 */
	sayVerbatim(text, { interruptible = false } = {}) {
		const t = String(text || '').trim();
		if (!t || this._closed) return false;
		this._needsResponse = false;
		this._whenIdle(() => {
			this._request({ type: 'conversation.item.create', item: { type: 'force_message', role: 'assistant', interruptible, content: [{ type: 'output_text', text: t }] } });
		});
		return true;
	}

	// ── session ───────────────────────────────────────────────────────────

	async _mint() {
		if (this._mintImpl) {
			const data = await this._mintImpl();
			if (!data?.client_secret || !data?.ws_url) throw new GrokVoiceClientError('bad_session', 'The voice session came back without a secret.');
			return data;
		}
		const body = {};
		if (this.agentId) body.agent_id = this.agentId;
		if (this.voice) body.voice = this.voice;
		if (this.sessionMode) body.mode = this.sessionMode;
		let res;
		try {
			res = await this._fetch(this.sessionUrl, {
				method: 'POST',
				credentials: this.credentials,
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body),
			});
		} catch (err) {
			throw new GrokVoiceClientError('network', `Could not reach the voice session service: ${err?.message || err}`);
		}
		let data = null;
		try {
			data = await res.json();
		} catch {
			data = null;
		}
		if (!res.ok) {
			throw new GrokVoiceClientError(
				data?.error || `http_${res.status}`,
				data?.error_description || data?.message || `Voice session request failed (${res.status}).`,
				res.status,
			);
		}
		if (!data?.client_secret || !data?.ws_url) {
			throw new GrokVoiceClientError('bad_session', 'The voice session service answered without a session.');
		}
		return data;
	}

	_secretValid() {
		return Boolean(this.session) && this.session.expires_at * 1000 - SECRET_SAFETY_MS > Date.now();
	}

	_sessionPayload() {
		const base = this.session?.session || {};
		const payload = {
			...base,
			turn_detection: this.mode === 'ptt' ? { type: null } : base.turn_detection || { type: 'server_vad' },
			resumption: { enabled: true },
		};
		// Only the documented session field: xAI's realtime session.update has
		// `tools` and no `tool_choice`, and the model chooses on its own. The
		// caller's function tools run here; any server-side tools the broker
		// added (x_search, web_search: xAI runs those itself) ride along unless
		// xAI already refused them on this session (see _onSessionError).
		const serverTools = this._serverToolsRefused ? [] : (Array.isArray(base.tools) ? base.tools : []).filter((t) => t && t.type !== 'function');
		if (this.tools) payload.tools = [...this.tools, ...serverTools];
		else if (Array.isArray(base.tools)) payload.tools = [...base.tools.filter((t) => t?.type === 'function'), ...serverTools];
		if (payload.tools && !payload.tools.length) delete payload.tools;
		return payload;
	}

	// Send the session config and remember whether it asked for server-side
	// tools, so a refusal of exactly that config can be answered (below).
	_sendSessionUpdate() {
		const session = this._sessionPayload();
		this._configPending = Boolean(session.tools?.some((t) => t.type !== 'function'));
		return this._send({ type: 'session.update', session });
	}

	// xAI answers a session.update it cannot apply with an `error` event and
	// keeps the previous config, which for the first update means no tools and
	// no instructions at all. When the refused update carried server-side
	// search tools, send it again without them once, so the world builder keeps
	// working and only live search is lost.
	_onSessionError(err = {}) {
		if (!this._configPending || this._serverToolsRefused) return false;
		// Only a refusal of the tool config itself: other early errors (an item
		// flushed right behind the update after a reconnect) are ordinary ones.
		if (!/tool|x_search|web_search/i.test(`${err.message || ''} ${err.param || ''} ${err.code || ''}`)) return false;
		this._configPending = false;
		this._serverToolsRefused = true;
		this._sendSessionUpdate();
		this._emit('notice', { code: 'server_tools_refused', message: 'Live X and web search is not available on this session, so Grok builds from what it already knows.' });
		return true;
	}

	_socketUrl() {
		const url = this.session.ws_url;
		if (!this.conversationId) return url;
		return `${url}${url.includes('?') ? '&' : '?'}conversation_id=${encodeURIComponent(this.conversationId)}`;
	}

	_openSocket() {
		return new Promise((resolve, reject) => {
			let settled = false;
			const ws = new this._WS(this._socketUrl(), [`xai-client-secret.${this.session.client_secret}`]);
			this._ws = ws;
			// close() before the socket opens settles this promise as closed.
			this._abortOpen = () => {
				if (settled) return;
				settled = true;
				reject(closedError());
			};
			ws.onopen = () => {
				this._sendSessionUpdate();
				this._flushOutbox();
				// Whatever was owed while the socket was down goes out now.
				this._drainIdle();
				this._continue();
				settled = true;
				this._openedAt = Date.now();
				resolve();
			};
			ws.onmessage = (ev) => this._onMessage(ev.data);
			ws.onerror = () => {
				if (!settled) {
					settled = true;
					reject(new GrokVoiceClientError('socket_failed', 'The Grok voice connection could not be opened.'));
				}
			};
			ws.onclose = (ev) => {
				if (this._ws === ws) this._ws = null;
				if (!settled) {
					settled = true;
					reject(new GrokVoiceClientError('socket_closed', `The Grok voice connection closed during setup (${ev?.code ?? 'no code'}).`));
					return;
				}
				this._onUnexpectedClose(ev);
			};
		});
	}

	_onUnexpectedClose(ev) {
		if (this._closed) return;
		// Only a connection that stayed up counts as recovered; one that opens
		// and drops straight away keeps spending the retry budget.
		if (this._openedAt && Date.now() - this._openedAt > STABLE_CONNECTION_MS) this._reconnects = 0;
		this._openedAt = 0;
		if (this._reconnects >= MAX_RECONNECTS) {
			this._fail(new GrokVoiceClientError('connection_lost', `The Grok voice connection dropped (${ev?.code ?? 'no code'}) and could not be restored.`));
			return;
		}
		this._reconnects++;
		this._setState('reconnecting');
		this.player?.reset();
		this._item = null;
		// A reply cut by the drop will never send its response.done.
		this._responseActive = false;
		this._awaitingCreated = false;
		clearTimeout(this._startTimer);
		const delay = 400 * 2 ** (this._reconnects - 1);
		this._reconnectTimer = setTimeout(() => this._reconnect(), delay);
	}

	async _reconnect() {
		if (this._closed) return;
		try {
			if (!this._secretValid()) this.session = await this._mint();
			this._assertOpen();
			await this._openSocket();
			this._assertOpen();
			this._setState(this.mode === 'ptt' && !this._talking ? 'idle' : 'listening');
		} catch (err) {
			if (this._closed) return;
			this._onUnexpectedClose({ code: err?.code || 'reconnect_failed' });
		}
	}

	_assertOpen() {
		if (this._closed) throw closedError();
	}

	_send(msg) {
		const ws = this._ws;
		if (!ws || ws.readyState !== 1) return false;
		ws.send(JSON.stringify(msg));
		return true;
	}

	// ── microphone ────────────────────────────────────────────────────────

	async _startMic() {
		const mic = new this._Mic({ retain: false, onFrame: (f) => this._onMicFrame(f) });
		this._mic = mic;
		try {
			await mic.start();
		} catch (err) {
			if (this._closed) throw closedError();
			throw new GrokVoiceClientError(err?.code || 'capture-failed', err?.message || 'Could not start the microphone.');
		}
		// Closed while the browser asked for the microphone: give it back.
		if (this._closed) {
			mic.dispose();
			throw closedError();
		}
		this._down = new PcmDownsampler(mic.sampleRate);
	}

	_onMicFrame(frame) {
		if (!this._down || !this._ws) return;
		if (this.mode === 'ptt' && !this._talking) return;
		const pcm = this._down.push(frame);
		if (!pcm.length) return;
		this._pending.push(pcm);
		this._pendingLen += pcm.length;
		if (this._pendingLen >= INPUT_CHUNK_SAMPLES) this._flushInput(false);
	}

	_flushInput(force) {
		if (!this._pendingLen || (!force && this._pendingLen < INPUT_CHUNK_SAMPLES)) return;
		const out = new Int16Array(this._pendingLen);
		let o = 0;
		for (const p of this._pending) {
			out.set(p, o);
			o += p.length;
		}
		this._pending = [];
		this._pendingLen = 0;
		this._send({ type: 'input_audio_buffer.append', audio: pcm16ToBase64(out) });
	}

	/** Microphone input level 0..1 for a meter. */
	getInputLevel() {
		return this._mic?.getLevel?.() || 0;
	}

	// ── playback ──────────────────────────────────────────────────────────

	_ensurePlayer() {
		if (this.player) return;
		if (!this._ctx) {
			const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
			this._ctx = new AC();
		}
		if (this._ctx.state === 'suspended') this._ctx.resume().catch(() => {});
		this.player = new StreamSpeechPlayer({
			ctx: this._ctx,
			a2f: null,
			mouth: this.mouth,
			onState: ({ speaking }) => {
				if (!speaking && this.state === 'speaking') this._setState(this.mode === 'ptt' && !this._talking ? 'idle' : 'listening');
			},
		});
		this.player.line(0, 'meta', { sampleRateHz: this.session?.session?.audio?.output?.format?.rate || 24_000 });
	}

	_onAudioDelta(msg) {
		const itemId = msg.item_id || null;
		if (itemId && this._dropItems.has(itemId)) return;
		if (!this.player || !msg.delta) return;
		if (!this._item || (itemId && this._item.id !== itemId)) {
			this._item = { id: itemId, samples: 0, firstStart: null };
		}
		const first = this._turnMarks.firstAudio === null;
		if (first) this._turnMarks.firstAudio = this._clock();
		this.player.line(0, 'audio', { pcm: msg.delta });
		if (this._item.firstStart === null) this._item.firstStart = this.player.lastChunkStart;
		this._item.samples += base64ByteLength(msg.delta) / 2;
		if (first) {
			this._turnMarks.firstAudioCtx = this.player.lastChunkStart;
			if (this._turnMarks.speechEnd !== null) {
				this._emit('latency', {
					kind: 'response',
					ms: Math.round(this._turnMarks.firstAudio - this._turnMarks.speechEnd),
				});
			}
			this._watchMouth();
		}
		if (this.state !== 'speaking') this._setState('speaking');
	}

	// First audio frame to first viseme: poll the delayed analyser's shape every
	// animation frame until the mouth actually opens. `av_offset_ms` is how far
	// the mouth trails the moment the listener hears the first sample (scheduled
	// start plus output latency); near zero means the tap delay did its job.
	_watchMouth() {
		cancelAnimationFrame(this._mouthRaf);
		const marks = this._turnMarks;
		const tick = () => {
			this._mouthRaf = 0;
			if (this._closed || !this.player || marks !== this._turnMarks) return;
			if (this.player.shape.open > MOUTH_OPEN_THRESHOLD) {
				const audibleAt = marks.firstAudioCtx + this.player.lipsyncDelaySec;
				this._emit('latency', {
					kind: 'mouth',
					ms: Math.round(this._clock() - marks.firstAudio),
					av_offset_ms: Math.round((this._ctx.currentTime - audibleAt) * 1000),
					output_latency_ms: Math.round(this.player.lipsyncDelaySec * 1000),
				});
				return;
			}
			if (!this.player.speaking && this.player.pending <= 0 && marks.firstAudio !== null && this._clock() - marks.firstAudio > 5_000) return;
			this._mouthRaf = requestAnimationFrame(tick);
		};
		this._mouthRaf = requestAnimationFrame(tick);
	}

	// The user talked over the reply: silence it, drop its late audio and tell
	// the server how much of it was actually heard.
	_bargeIn() {
		const item = this._item;
		this._item = null;
		if (!item || !this.player) return;
		const rate = this.session?.session?.audio?.output?.format?.rate || 24_000;
		const receivedMs = (item.samples / rate) * 1000;
		let heardMs = receivedMs;
		if (item.firstStart !== null && this._ctx) {
			heardMs = Math.max(0, Math.min(receivedMs, (this._ctx.currentTime - this.player.lipsyncDelaySec - item.firstStart) * 1000));
		}
		this.player.reset();
		cancelAnimationFrame(this._mouthRaf);
		if (item.id) {
			this._dropItems.add(item.id);
			this._send({ type: 'conversation.item.truncate', item_id: item.id, content_index: 0, audio_end_ms: Math.round(heardMs) });
		}
		this._emit('interrupted', { itemId: item.id, heardMs: Math.round(heardMs) });
	}

	_resetTurnMarks() {
		this._turnMarks = { speechEnd: null, firstAudio: null, firstAudioCtx: null };
	}

	// ── server events ─────────────────────────────────────────────────────

	_onMessage(raw) {
		let msg;
		try {
			msg = JSON.parse(typeof raw === 'string' ? raw : String(raw));
		} catch {
			return;
		}
		switch (msg.type) {
			case 'conversation.created':
				if (msg.conversation?.id) this.conversationId = msg.conversation.id;
				break;
			case 'session.updated':
				this._configPending = false;
				break;
			case 'input_audio_buffer.speech_started':
				this._userSpeaking = true;
				if (this._item && this.player?.speaking) this._bargeIn();
				// A new turn: tool calls still running belong to the old one, and a
				// queued continuation would talk over what the visitor is saying.
				this._turnEpoch++;
				this._needsResponse = false;
				this._resetTurnMarks();
				if (this.mode === 'open') this._setState('listening');
				break;
			case 'input_audio_buffer.speech_stopped':
				// Server VAD answers this turn itself, and that reply sees any
				// item injected while the visitor spoke.
				this._userSpeaking = false;
				this._needsResponse = false;
				this._turnMarks.speechEnd = this._clock();
				this._setState('thinking');
				break;
			case 'conversation.item.input_audio_transcription.updated':
			case 'conversation.item.input_audio_transcription.delta': {
				const id = msg.item_id || 'user';
				const text = msg.transcript ?? `${this._userPartial.get(id) || ''}${msg.delta || ''}`;
				this._userPartial.set(id, text);
				this._emit('transcript', { role: 'user', text, final: false, itemId: id });
				break;
			}
			case 'conversation.item.input_audio_transcription.completed': {
				const id = msg.item_id || 'user';
				// xAI also sends "completed" with status in_progress while the
				// utterance is still being transcribed (live run 2026-12-19): that
				// is a partial, and only the one without it is the final line.
				if (msg.status === 'in_progress') {
					this._userPartial.set(id, msg.transcript || '');
					this._emit('transcript', { role: 'user', text: msg.transcript || '', final: false, itemId: id });
					break;
				}
				this._userPartial.delete(id);
				this._emit('transcript', { role: 'user', text: msg.transcript || '', final: true, itemId: id });
				break;
			}
			case 'response.output_audio.delta':
			case 'response.audio.delta':
				this._onAudioDelta(msg);
				break;
			case 'response.output_audio_transcript.delta':
			case 'response.audio_transcript.delta':
				if (msg.item_id && this._dropItems.has(msg.item_id)) break;
				this._emit('transcript', { role: 'assistant', text: msg.delta || '', final: false, itemId: msg.item_id || null, delta: true });
				break;
			case 'response.output_audio_transcript.done':
			case 'response.audio_transcript.done':
				this._emit('transcript', { role: 'assistant', text: msg.transcript || '', final: true, itemId: msg.item_id || null });
				break;
			case 'response.created':
				this._responseActive = true;
				this._awaitingCreated = false;
				this._startRetried = false;
				clearTimeout(this._startTimer);
				break;
			case 'response.done':
				this._responseActive = false;
				if (this.player && !this.player.speaking && this.state !== 'listening') {
					this._setState(this.mode === 'ptt' && !this._talking ? 'idle' : 'listening');
				}
				this._drainIdle();
				break;
			case 'response.function_call_arguments.done':
				this._onFunctionCall(msg);
				break;
			case 'error': {
				const err = msg.error || {};
				if (this._onSessionError(err)) break;
				// A response.create the server rejected never starts a response.
				if (this._awaitingCreated) {
					this._awaitingCreated = false;
					this._responseActive = false;
					clearTimeout(this._startTimer);
				}
				this._emit('error', { code: err.code || err.type || 'server_error', message: err.message || 'Grok voice reported an error.', fatal: false });
				this._drainIdle();
				break;
			}
			default:
				break;
		}
	}

	// ── function tools ────────────────────────────────────────────────────

	_onFunctionCall(msg) {
		const callId = typeof msg.call_id === 'string' && msg.call_id ? msg.call_id : null;
		if (!callId || this._seenCalls.has(callId)) return;
		this._seenCalls.add(callId);
		const name = String(msg.name || '');
		const epoch = this._turnEpoch;
		const started = this._clock();
		this._pendingCalls.set(callId, epoch);
		let args = {};
		let badArgs = null;
		try {
			const parsed = JSON.parse(typeof msg.arguments === 'string' && msg.arguments.trim() ? msg.arguments : '{}');
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed;
			else badArgs = 'The tool arguments must be a JSON object.';
		} catch {
			badArgs = 'The tool arguments were not valid JSON.';
		}
		this._emit('tool', { name, args, status: 'running', callId, ms: 0 });
		const finish = (result, failed) => {
			if (this._closed) return;
			const ms = Math.round(this._clock() - started);
			const output = result === undefined ? { ok: true } : result;
			let text;
			try {
				text = JSON.stringify(output);
			} catch {
				text = JSON.stringify({ error: 'The tool result could not be serialized.' });
			}
			this._pendingCalls.delete(callId);
			this._sendOrQueue({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: text } });
			const status = failed || (output && typeof output === 'object' && output.error) ? 'error' : 'done';
			this._emit('tool', { name, args, status, callId, ms, result: output });
			// Only the turn the call belongs to gets a spoken follow-up.
			if (epoch === this._turnEpoch) {
				this._needsResponse = true;
				this._whenIdle(() => this._continue());
			}
		};
		if (badArgs) return finish({ error: badArgs }, true);
		if (!this.onToolCall) return finish({ error: `No handler is registered for the tool ${name}.` }, true);
		// Off the audio path: the handler runs on a later microtask and never
		// blocks this message loop.
		Promise.resolve()
			.then(() => this.onToolCall(name, args, callId))
			.then(
				(result) => finish(result, false),
				(err) => finish({ error: String(err?.message || err || 'The tool failed.').slice(0, 400) }, true),
			);
	}

	// One response.create once every call of the current turn has answered and
	// no reply is being generated (parallel calls answer together).
	_continue() {
		if (!this._needsResponse || this._closed) return;
		// Never answer over a visitor who is talking: their turn's own reply
		// (server VAD, or the push-to-talk release) covers whatever is pending.
		if (this._userSpeaking || this._talking) return;
		for (const epoch of this._pendingCalls.values()) if (epoch === this._turnEpoch) return;
		if (this._responseActive) return this._whenIdle(() => this._continue());
		// Owed until it is actually sent: a socket that is down gets it on reopen.
		if (this._request({ type: 'response.create' })) this._needsResponse = false;
	}

	// Send something that starts a response, and treat a response as active
	// from now on so nothing else asks for one before response.created lands.
	_request(msg) {
		if (!this._send(msg)) return false;
		this._responseActive = true;
		this._awaitingCreated = true;
		clearTimeout(this._startTimer);
		this._startTimer = setTimeout(() => this._onResponseStartTimeout(msg), this._responseStartTimeoutMs);
		return true;
	}

	// xAI neither started nor refused the reply: stop waiting for it, ask once
	// more for a response.create (a force_message is not resent: it would be
	// spoken twice if the first one was only slow), then let the queue run.
	_onResponseStartTimeout(msg) {
		if (this._closed || !this._awaitingCreated) return;
		this._awaitingCreated = false;
		this._responseActive = false;
		if (msg.type === 'response.create' && !this._startRetried) {
			this._startRetried = true;
			this._needsResponse = true;
			this._continue();
			if (this._responseActive) return;
		}
		this._startRetried = false;
		this._drainIdle();
	}

	_whenIdle(fn) {
		if (!this._responseActive) fn();
		else this._idleQueue.push(fn);
	}

	_drainIdle() {
		const q = this._idleQueue;
		this._idleQueue = [];
		for (const fn of q) {
			if (this._responseActive) this._idleQueue.push(fn);
			else fn();
		}
	}

	_sendOrQueue(msg) {
		if (!this._send(msg)) this._outbox.push(msg);
	}

	_flushOutbox() {
		const q = this._outbox;
		this._outbox = [];
		for (const m of q) this._sendOrQueue(m);
	}

	// ── plumbing ──────────────────────────────────────────────────────────

	_fail(err) {
		this._emit('error', { code: err.code, message: err.message, status: err.status, fatal: true });
		this._mic?.dispose();
		this._mic = null;
		const ws = this._ws;
		this._ws = null;
		if (ws) {
			ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
			try {
				ws.close(1000, 'client error');
			} catch {}
		}
		this.player?.reset();
		this._setState('error');
	}

	_setState(state) {
		if (!STATES.has(state) || state === this.state) return;
		this.state = state;
		this._emit('state', { state });
	}

	_emit(type, detail) {
		this.dispatchEvent(new CustomEvent(type, { detail }));
	}
}

function closedError() {
	return new GrokVoiceClientError('closed', 'This voice session was closed. Start a new one.');
}
