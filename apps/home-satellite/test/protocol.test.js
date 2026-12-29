// The Wyoming wire format.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	EVENT, STAGE, WYOMING_VERSION, MIC_FORMAT, SND_FORMAT, EventDecoder,
	encodeEvent, infoEvent, runPipelineEvent, audioChunkEvent, pongEvent, errorEvent,
	readAudioFormat, readText, readError, readDetection,
} from '../src/protocol.js';

const decodeAll = (...buffers) => {
	const decoder = new EventDecoder();
	return buffers.flatMap((buffer) => decoder.push(buffer));
};

describe('framing', () => {
	it('writes a header line, then the data block, then the payload', () => {
		const bytes = encodeEvent(audioChunkEvent({ ...MIC_FORMAT, timestamp: 0, audio: Buffer.from([1, 2, 3, 4]) }));
		const newline = bytes.indexOf(0x0a);
		const header = JSON.parse(bytes.subarray(0, newline).toString('utf8'));
		assert.equal(header.type, EVENT.AUDIO_CHUNK);
		assert.equal(header.version, WYOMING_VERSION);
		assert.equal(header.payload_length, 4);
		assert.equal(header.data, undefined);

		const dataStart = newline + 1;
		const data = JSON.parse(bytes.subarray(dataStart, dataStart + header.data_length).toString('utf8'));
		assert.equal(data.rate, 16000);
		assert.deepEqual([...bytes.subarray(dataStart + header.data_length)], [1, 2, 3, 4]);
	});

	it('measures data_length in bytes, not characters', () => {
		const text = '¿Encendiste la luz del salón?';
		const bytes = encodeEvent({ type: EVENT.TRANSCRIPT, data: { text } });
		const header = JSON.parse(bytes.subarray(0, bytes.indexOf(0x0a)).toString('utf8'));
		assert.equal(header.data_length, Buffer.byteLength(JSON.stringify({ text }), 'utf8'));
		assert.equal(readText(decodeAll(bytes)[0].data), text);
	});

	it('reassembles an event cut at any byte', () => {
		const bytes = encodeEvent(audioChunkEvent({ ...SND_FORMAT, audio: Buffer.alloc(64, 7) }));
		for (let cut = 1; cut < bytes.length; cut += 1) {
			const events = decodeAll(bytes.subarray(0, cut), bytes.subarray(cut));
			assert.equal(events.length, 1);
			assert.deepEqual(events[0].payload, Buffer.alloc(64, 7));
		}
	});

	it('decodes several events arriving in one read', () => {
		const bytes = Buffer.concat([
			encodeEvent({ type: EVENT.DESCRIBE }),
			encodeEvent(pongEvent(null)),
			encodeEvent(audioChunkEvent({ ...MIC_FORMAT, audio: Buffer.alloc(8) })),
		]);
		assert.deepEqual(decodeAll(bytes).map((e) => e.type), [EVENT.DESCRIBE, EVENT.PONG, EVENT.AUDIO_CHUNK]);
	});

	it('accepts data inline in the header, and lets the block win', () => {
		const block = Buffer.from(JSON.stringify({ text: 'from the block' }), 'utf8');
		const header = JSON.stringify({ type: EVENT.TRANSCRIPT, data: { text: 'from the header', language: 'en' }, data_length: block.length });
		const [event] = decodeAll(Buffer.concat([Buffer.from(`${header}\n`), block]));
		assert.deepEqual(event.data, { text: 'from the block', language: 'en' });
	});

	it('copies the payload instead of viewing the read buffer', () => {
		const bytes = encodeEvent(audioChunkEvent({ ...MIC_FORMAT, audio: Buffer.alloc(32, 3) }));
		const [event] = decodeAll(bytes);
		bytes.fill(0);
		assert.deepEqual(event.payload, Buffer.alloc(32, 3));
	});

	it('does not copy everything again for every tiny read', () => {
		// 4 MB in 32-byte reads. Joining on every read copies about 260 GB.
		const bytes = encodeEvent(audioChunkEvent({ ...MIC_FORMAT, audio: Buffer.alloc(4 * 1024 * 1024) }));
		const decoder = new EventDecoder();
		const start = process.cpuUsage();
		let events = [];
		for (let i = 0; i < bytes.length && !events.length; i += 32) {
			events = decoder.push(bytes.subarray(i, i + 32));
			if (process.cpuUsage(start).user > 5e6) assert.fail('took more than 5 s of CPU');
		}
		assert.equal(events[0].payload.length, 4 * 1024 * 1024);
	});

	it('does not keep a buffer for every tiny read', () => {
		// 2 MB in one-byte reads. A Buffer object for each takes about 200 MB.
		const decoder = new EventDecoder();
		decoder.push(Buffer.from(`${JSON.stringify({ type: EVENT.AUDIO_CHUNK, payload_length: 4 * 1024 * 1024 })}\n`));
		const before = process.memoryUsage();
		const byte = Buffer.alloc(1);
		for (let i = 0; i < 2 * 1024 * 1024; i += 1) decoder.push(byte);
		const after = process.memoryUsage();
		const grown = after.heapUsed + after.external - before.heapUsed - before.external;
		assert.ok(grown < 60e6, `grew by ${Math.round(grown / 1e6)} MB`);
		assert.equal(decoder.buffered, 2 * 1024 * 1024);
	});

	it('does not copy a long header again for every tiny read', (t) => {
		const bytes = encodeEvent({ type: EVENT.DESCRIBE });
		const header = Buffer.concat([Buffer.alloc(60_000, ' '), bytes]);
		let copied = 0;
		const { concat } = Buffer;
		t.mock.method(Buffer, 'concat', (list) => {
			const joined = concat(list);
			copied += joined.length;
			return joined;
		});
		const copy = Buffer.prototype.copy;
		t.mock.method(Buffer.prototype, 'copy', function (...args) {
			const n = copy.apply(this, args);
			copied += n;
			return n;
		});
		const decoder = new EventDecoder();
		const events = [];
		for (const byte of header) events.push(...decoder.push(Buffer.from([byte])));
		assert.deepEqual(events.map((e) => e.type), [EVENT.DESCRIBE]);
		assert.ok(copied < 4 * header.length, `copied ${copied} bytes`);
	});

	it('reads several events cut into single bytes', () => {
		const bytes = Buffer.concat([
			encodeEvent({ type: EVENT.DESCRIBE }),
			encodeEvent(audioChunkEvent({ ...MIC_FORMAT, audio: Buffer.from('a\nb') })),
			encodeEvent({ type: EVENT.TRANSCRIPT, data: { text: 'é' } }),
		]);
		const events = decodeAll(...[...bytes].map((byte) => Buffer.from([byte])));
		assert.deepEqual(events.map((e) => e.type), [EVENT.DESCRIBE, EVENT.AUDIO_CHUNK, EVENT.TRANSCRIPT]);
		assert.equal(events[1].payload.toString(), 'a\nb');
		assert.equal(events[2].data.text, 'é');
	});

	it('refuses a header that never ends, is not JSON or has no type', () => {
		assert.throws(() => new EventDecoder({ maxHeaderBytes: 64 }).push(Buffer.alloc(65, 0x41)), /header exceeded/);
		assert.throws(() => new EventDecoder().push(Buffer.from('not json\n')), /not valid JSON/);
		assert.throws(() => new EventDecoder().push(Buffer.from('{"nope":1}\n')), /no type/);
	});

	it('refuses an absurd declared length', () => {
		const header = `${JSON.stringify({ type: EVENT.AUDIO_CHUNK, payload_length: 99_999_999 })}\n`;
		assert.throws(() => new EventDecoder({ maxPayloadBytes: 1024 }).push(Buffer.from(header)), /exceeds the 1024 byte limit/);
	});

	it('refuses to encode an event with no type', () => {
		assert.throws(() => encodeEvent({ data: {} }), /non-empty string type/);
	});
});

describe('the info handshake', () => {
	const info = infoEvent({ name: 'Kitchen display', description: 'A face', area: 'Kitchen', version: '1.0.0' });

	it('carries the satellite field Home Assistant looks for', () => {
		const { name, installed, area, version } = info.data.satellite;
		assert.deepEqual({ name, installed, area, version }, { name: 'Kitchen display', installed: true, area: 'Kitchen', version: '1.0.0' });
	});

	it('declares no local wake words', () => {
		assert.equal(info.data.satellite.max_active_wake_words, 0);
		assert.deepEqual(info.data.wake, []);
	});

	it('advertises the audio formats the pipeline wants', () => {
		assert.deepEqual(info.data.mic[0].mic_format, { rate: 16000, width: 2, channels: 1 });
		assert.deepEqual(info.data.snd[0].snd_format, { rate: 22050, width: 2, channels: 1 });
	});

	it('omits the area when there is none', () => {
		assert.equal('area' in infoEvent({ name: 'x', description: 'y', version: '1' }).data.satellite, false);
	});
});

describe('run-pipeline', () => {
	it('builds an always-on run and a push-to-talk run', () => {
		assert.deepEqual(runPipelineEvent({ startStage: STAGE.WAKE, endStage: STAGE.TTS, restartOnEnd: true }).data,
			{ start_stage: 'wake', end_stage: 'tts', restart_on_end: true });
		assert.equal(runPipelineEvent({ startStage: STAGE.ASR, endStage: STAGE.TTS }).data.restart_on_end, false);
	});

	it('refuses a pair of stages Home Assistant would reject', () => {
		assert.throws(() => runPipelineEvent({ startStage: STAGE.TTS, endStage: STAGE.ASR }), /cannot end at/);
		assert.throws(() => runPipelineEvent({ startStage: 'nonsense', endStage: STAGE.TTS }), /unknown start stage/);
	});
});

describe('readers', () => {
	it('accepts a real audio format and rejects a broken one', () => {
		assert.deepEqual(readAudioFormat({ rate: 22050, width: 2, channels: 1 }), { rate: 22050, width: 2, channels: 1 });
		for (const bad of [{ rate: 0, width: 2, channels: 1 }, { rate: 16000, width: 3, channels: 1 }, { rate: 16000, width: 2, channels: 9 }, null]) {
			assert.equal(readAudioFormat(bad), null);
		}
	});

	it('reads errors and wake words, with and without a value', () => {
		assert.deepEqual(readError({ text: 'boom', code: 'stt-provider-missing' }), { text: 'boom', code: 'stt-provider-missing' });
		assert.equal(readError({}).code, null);
		assert.equal(readDetection({ name: 'okay_nabu' }), 'okay_nabu');
		assert.equal(readDetection({}), null);
		assert.deepEqual(errorEvent('nope', 'unpaired').data, { text: 'nope', code: 'unpaired' });
		assert.deepEqual(errorEvent('nope').data, { text: 'nope' });
	});
});
