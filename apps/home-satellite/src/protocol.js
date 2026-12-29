/**
 * The Wyoming protocol, the wire Home Assistant speaks to voice satellites.
 *
 * Written from the reference implementation, https://github.com/OHF-Voice/wyoming
 * (MIT, Copyright (c) 2023 Michael Hansen). See ../NOTICE.
 *
 * One event on the wire:
 *
 *   <header JSON>\n     {"type", "version", "data_length"?, "payload_length"?}
 *   <data_length>       bytes of JSON, merged over any inline `data` in the header
 *   <payload_length>    bytes of binary (raw PCM, for audio)
 *
 * Both lengths count bytes, not characters. The reader accepts inline `data`
 * and the block; the writer only emits the block, as the reference does.
 *
 * Everything here is pure: bytes in, objects out. `satellite.js` owns the sockets.
 */

/** Version of the reference package this follows. Sent in every header, as the reference does. */
export const WYOMING_VERSION = '1.10.2';

/** Every event type this service reads or writes. */
export const EVENT = Object.freeze({
	// Discovery
	DESCRIBE: 'describe',
	INFO: 'info',
	// Liveness
	PING: 'ping',
	PONG: 'pong',
	// Satellite lifecycle
	RUN_SATELLITE: 'run-satellite',
	PAUSE_SATELLITE: 'pause-satellite',
	STREAMING_STARTED: 'streaming-started',
	STREAMING_STOPPED: 'streaming-stopped',
	// Pipeline control
	RUN_PIPELINE: 'run-pipeline',
	// Audio, both directions
	AUDIO_START: 'audio-start',
	AUDIO_CHUNK: 'audio-chunk',
	AUDIO_STOP: 'audio-stop',
	PLAYED: 'played',
	// Wake word
	DETECT: 'detect',
	DETECTION: 'detection',
	NOT_DETECTED: 'not-detected',
	// Speech to text
	TRANSCRIBE: 'transcribe',
	TRANSCRIPT: 'transcript',
	TRANSCRIPT_START: 'transcript-start',
	TRANSCRIPT_CHUNK: 'transcript-chunk',
	TRANSCRIPT_STOP: 'transcript-stop',
	// Voice activity
	VOICE_STARTED: 'voice-started',
	VOICE_STOPPED: 'voice-stopped',
	// Text to speech
	SYNTHESIZE: 'synthesize',
	// Failure
	ERROR: 'error',
});

/** Pipeline stages, from `wyoming/pipeline.py`. */
export const STAGE = Object.freeze({
	WAKE: 'wake',
	ASR: 'asr',
	INTENT: 'intent',
	HANDLE: 'handle',
	TTS: 'tts',
});

/** Which end stages each start stage permits. Home Assistant raises on any other pair. */
const VALID_END_STAGES = Object.freeze({
	[STAGE.WAKE]: [STAGE.WAKE, STAGE.ASR, STAGE.INTENT, STAGE.HANDLE, STAGE.TTS],
	[STAGE.ASR]: [STAGE.ASR, STAGE.INTENT, STAGE.HANDLE, STAGE.TTS],
	[STAGE.INTENT]: [STAGE.INTENT, STAGE.HANDLE, STAGE.TTS],
	[STAGE.HANDLE]: [STAGE.HANDLE, STAGE.TTS],
	[STAGE.TTS]: [STAGE.TTS],
});

/** What a Home Assistant pipeline wants on the way in, so it has nothing to resample. */
export const MIC_FORMAT = Object.freeze({ rate: 16000, width: 2, channels: 1 });

/** What Home Assistant's text to speech stage sends back (`_TTS_SAMPLE_RATE` in its integration). */
export const SND_FORMAT = Object.freeze({ rate: 22050, width: 2, channels: 1 });

const NEWLINE = 0x0a;

/**
 * Serialize one event to the bytes that go on the wire.
 *
 * @param {{type: string, data?: object, payload?: Uint8Array|null}} event
 * @returns {Buffer}
 */
export function encodeEvent(event) {
	if (!event || typeof event.type !== 'string' || !event.type) {
		throw new Error('encodeEvent: an event needs a non-empty string type');
	}

	const header = { type: event.type, version: WYOMING_VERSION };

	let dataBytes = null;
	if (event.data && Object.keys(event.data).length > 0) {
		dataBytes = Buffer.from(JSON.stringify(event.data), 'utf8');
		header.data_length = dataBytes.length;
	}

	const payload = event.payload ? (Buffer.isBuffer(event.payload) ? event.payload : Buffer.from(event.payload)) : null;
	if (payload && payload.length > 0) {
		header.payload_length = payload.length;
	}

	const parts = [Buffer.from(`${JSON.stringify(header)}\n`, 'utf8')];
	if (dataBytes) parts.push(dataBytes);
	if (payload && payload.length > 0) parts.push(payload);
	return Buffer.concat(parts);
}

/**
 * Incremental decoder. TCP hands you arbitrary slices of the stream, so the
 * decoder has to survive a header split mid-key, a `data` block split from its
 * header, and four events arriving in one 8 KB read.
 *
 * Usage:
 *   const decoder = new EventDecoder();
 *   for (const event of decoder.push(chunk)) { ... }
 */
export class EventDecoder {
	/**
	 * @param {object} [options]
	 * @param {number} [options.maxHeaderBytes=65536]
	 *        Without a limit, a peer that never sends a newline fills memory.
	 * @param {number} [options.maxDataBytes=1048576]
	 * @param {number} [options.maxPayloadBytes=4194304]
	 */
	constructor({ maxHeaderBytes = 65536, maxDataBytes = 1024 * 1024, maxPayloadBytes = 4 * 1024 * 1024 } = {}) {
		this.maxHeaderBytes = maxHeaderBytes;
		this.maxDataBytes = maxDataBytes;
		this.maxPayloadBytes = maxPayloadBytes;
		/** Bytes are copied into one buffer, never kept as the reads they came in: a read of one byte holds far more. */
		this._buffer = Buffer.alloc(0);
		this._size = 0;
		/** The header of the event whose body is being read, or null while reading a header. */
		this._pending = null;
	}

	/**
	 * Feed bytes in, get whole events out.
	 * @param {Uint8Array} chunk
	 * @returns {Array<{type: string, data: object, payload: Buffer|null}>}
	 */
	push(chunk) {
		const events = [];
		let rest = chunk ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) : Buffer.alloc(0);
		while (rest.length > 0) {
			if (!this._pending) {
				const nl = rest.indexOf(NEWLINE);
				const part = nl === -1 ? rest : rest.subarray(0, nl);
				if (this._size + part.length > this.maxHeaderBytes) {
					throw new Error(`wyoming header exceeded ${this.maxHeaderBytes} bytes`);
				}
				this._append(part);
				if (nl === -1) break;
				rest = rest.subarray(nl + 1);
				const line = this._buffer.toString('utf8', 0, this._size);

				let header;
				try {
					header = JSON.parse(line);
				} catch {
					throw new Error('wyoming header was not valid JSON');
				}
				if (!header || typeof header.type !== 'string') {
					throw new Error('wyoming header had no type');
				}

				const dataLength = lengthOf(header.data_length, this.maxDataBytes, 'data');
				const payloadLength = lengthOf(header.payload_length, this.maxPayloadBytes, 'payload');
				this._pending = {
					type: header.type,
					inlineData: header.data && typeof header.data === 'object' ? header.data : null,
					version: typeof header.version === 'string' ? header.version : null,
					dataLength,
					payloadLength,
				};
				this._buffer = Buffer.allocUnsafe(dataLength + payloadLength);
				this._size = 0;
			}

			const p = this._pending;
			const body = this._buffer;
			const part = rest.subarray(0, body.length - this._size);
			this._append(part);
			rest = rest.subarray(part.length);
			if (this._size < body.length) break;

			let data = p.inlineData ? { ...p.inlineData } : {};
			if (p.dataLength > 0) {
				const raw = body.toString('utf8', 0, p.dataLength);
				let block;
				try {
					block = JSON.parse(raw);
				} catch {
					throw new Error(`wyoming ${p.type} data block was not valid JSON`);
				}
				if (block && typeof block === 'object') data = { ...data, ...block };
			}
			const payload = p.payloadLength > 0 ? body.subarray(p.dataLength) : null;
			this._pending = null;
			this._buffer = Buffer.alloc(0);
			this._size = 0;
			events.push({ type: p.type, data, payload, version: p.version });
		}
		return events;
	}

	/** Bytes held back waiting for the rest of an event. */
	get buffered() {
		return this._size;
	}

	_append(part) {
		const size = this._size + part.length;
		if (size > this._buffer.length) {
			// Doubling, so that a header in tiny reads is not copied on every read.
			const larger = Buffer.allocUnsafe(Math.max(size, 2 * this._buffer.length));
			this._buffer.copy(larger, 0, 0, this._size);
			this._buffer = larger;
		}
		part.copy(this._buffer, this._size);
		this._size = size;
	}
}

function lengthOf(value, max, what) {
	if (value === undefined || value === null) return 0;
	if (!Number.isInteger(value) || value < 0) {
		throw new Error(`wyoming ${what}_length was not a non-negative integer`);
	}
	if (value > max) {
		throw new Error(`wyoming ${what}_length ${value} exceeds the ${max} byte limit`);
	}
	return value;
}

/* Event builders */

/**
 * The `info` handshake. Home Assistant creates a satellite device only when
 * the `satellite` field is present.
 *
 * @param {object} options
 * @param {string} options.name          Shown as the device name in Home Assistant.
 * @param {string} options.description   Shown under the name.
 * @param {string} [options.area]        Suggested area for the device.
 * @param {string} options.version       This service's version.
 * @param {boolean} [options.hasVad=false]
 */
export function infoEvent({ name, description, area = null, version, hasVad = false }) {
	const attribution = {
		name: 'three.ws',
		url: 'https://three.ws',
	};
	const satellite = {
		name,
		description,
		attribution,
		installed: true,
		version,
		has_vad: hasVad,
		// Zero, not omitted: wake word detection happens in Home Assistant.
		max_active_wake_words: 0,
		active_wake_words: [],
	};
	if (area) satellite.area = area;

	return {
		type: EVENT.INFO,
		data: {
			asr: [],
			tts: [],
			handle: [],
			intent: [],
			wake: [],
			mic: [
				{
					name,
					description: 'Microphone streamed from the browser showing the agent',
					attribution,
					installed: true,
					version,
					mic_format: { ...MIC_FORMAT },
				},
			],
			snd: [
				{
					name,
					description: 'Speech played by the agent, lip-synced to its face',
					attribution,
					installed: true,
					version,
					snd_format: { ...SND_FORMAT },
				},
			],
			satellite,
		},
	};
}

export function describeEvent() {
	return { type: EVENT.DESCRIBE };
}

export function pingEvent(text = null) {
	return { type: EVENT.PING, data: { text } };
}

export function pongEvent(text = null) {
	return { type: EVENT.PONG, data: { text } };
}

/**
 * Ask Home Assistant to run a pipeline.
 *
 * @param {object} options
 * @param {string} options.startStage
 * @param {string} options.endStage
 * @param {boolean} [options.restartOnEnd=false]
 * @param {string[]|null} [options.wakeWordNames=null]
 */
export function runPipelineEvent({ startStage, endStage, restartOnEnd = false, wakeWordNames = null }) {
	const allowed = VALID_END_STAGES[startStage];
	if (!allowed) throw new Error(`run-pipeline: unknown start stage ${startStage}`);
	if (!allowed.includes(endStage)) {
		throw new Error(`run-pipeline: ${startStage} cannot end at ${endStage}`);
	}
	const data = { start_stage: startStage, end_stage: endStage, restart_on_end: !!restartOnEnd };
	if (wakeWordNames && wakeWordNames.length) data.wake_word_names = wakeWordNames;
	return { type: EVENT.RUN_PIPELINE, data };
}

export function audioStartEvent({ rate, width, channels, timestamp = 0 }) {
	return { type: EVENT.AUDIO_START, data: { rate, width, channels, timestamp } };
}

export function audioChunkEvent({ rate, width, channels, timestamp = null, audio }) {
	return { type: EVENT.AUDIO_CHUNK, data: { rate, width, channels, timestamp }, payload: audio };
}

export function audioStopEvent(timestamp = null) {
	return { type: EVENT.AUDIO_STOP, data: { timestamp } };
}

export function playedEvent() {
	return { type: EVENT.PLAYED };
}

export function streamingStartedEvent() {
	return { type: EVENT.STREAMING_STARTED };
}

export function streamingStoppedEvent() {
	return { type: EVENT.STREAMING_STOPPED };
}

export function errorEvent(text, code = null) {
	const data = { text: String(text) };
	if (code) data.code = String(code);
	return { type: EVENT.ERROR, data };
}

/* Event readers */

/** The audio format of an `audio-start` or `audio-chunk` event, or null if a browser could not play it. */
export function readAudioFormat(data) {
	const rate = Number(data?.rate);
	const width = Number(data?.width);
	const channels = Number(data?.channels);
	if (!Number.isFinite(rate) || rate < 4000 || rate > 192000) return null;
	if (width !== 2 && width !== 1 && width !== 4) return null;
	if (!Number.isInteger(channels) || channels < 1 || channels > 2) return null;
	return { rate, width, channels };
}

/** Text of a `transcript` / `transcript-chunk` event, or null. */
export function readText(data) {
	const text = data?.text;
	return typeof text === 'string' ? text : null;
}

/** `{ text, code }` of an `error` event. */
export function readError(data) {
	return {
		text: typeof data?.text === 'string' ? data.text : 'Home Assistant reported an error',
		code: typeof data?.code === 'string' ? data.code : null,
	};
}

/** Wake word name off a `detection` event, or null. */
export function readDetection(data) {
	const name = data?.name;
	return typeof name === 'string' && name ? name : null;
}
