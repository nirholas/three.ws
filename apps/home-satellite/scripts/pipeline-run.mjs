#!/usr/bin/env node
/**
 * End-to-end check: speak a sentence into Home Assistant through the satellite
 * and print what came back.
 *
 * It takes the place of the browser. A text to speech service that speaks
 * Wyoming, such as Piper, makes the sentence; this script streams it to the
 * satellite as microphone audio and collects the transcript and the answer.
 *
 *   node scripts/pipeline-run.mjs --token "$(node src/index.js token)" \
 *     --piper 127.0.0.1:10200 --say "turn on the kitchen lights"
 *
 * With HOME_ASSISTANT_TOKEN set, `--ha <url> --watch <entity>` also prints that
 * entity before and after. `--drop-viewer` hangs up after the sentence, to check
 * that Home Assistant finishes with nobody watching.
 */

import { connect } from 'node:net';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { WebSocket } from 'ws';

import { EventDecoder, encodeEvent, EVENT, readAudioFormat } from '../src/protocol.js';

const text = (fallback = '') => ({ type: 'string', default: fallback });
const { values } = parseArgs({
	options: {
		viewer: text('ws://127.0.0.1:10701/viewer'),
		token: text(process.env.SATELLITE_VIEWER_TOKEN || ''),
		piper: text('127.0.0.1:10200'),
		say: text('turn on the kitchen lights'),
		ha: text(),
		'ha-token': text(process.env.HOME_ASSISTANT_TOKEN || ''),
		watch: text(),
		out: text(),
		mode: text('command'),
		'drop-viewer': { type: 'boolean', default: false },
	},
});

const VIEWER = values.viewer;
const HEALTH = new URL('/healthz', VIEWER.replace(/^ws/, 'http'));
const TOKEN = values.token;
const PIPER = values.piper;
const PHRASE = values.say;
const HA = values.ha.replace(/\/+$/, '');
const HA_TOKEN = values['ha-token'];
const WATCH = values.watch;
const OUT = values.out;
const MODE = values.mode;
const DROP_VIEWER = values['drop-viewer'];

const log = (...a) => console.error('[run]', ...a);

/** Ask a Wyoming text to speech service for a sentence. */
function synthesize(hostPort, text) {
	const [host, port] = hostPort.split(':');
	return new Promise((resolve, reject) => {
		const socket = connect(Number(port), host, () => {
			socket.write(encodeEvent({ type: EVENT.SYNTHESIZE, data: { text } }));
		});
		const decoder = new EventDecoder();
		const chunks = [];
		let format = null;
		socket.on('data', (data) => {
			for (const event of decoder.push(data)) {
				if (event.type === EVENT.AUDIO_START) format = readAudioFormat(event.data);
				else if (event.type === EVENT.AUDIO_CHUNK) {
					if (!format) format = readAudioFormat(event.data);
					if (event.payload) chunks.push(event.payload);
				} else if (event.type === EVENT.AUDIO_STOP) {
					socket.end();
					resolve({ format, audio: Buffer.concat(chunks) });
				} else if (event.type === EVENT.ERROR) {
					socket.end();
					reject(new Error(`piper: ${event.data?.text}`));
				}
			}
		});
		socket.on('error', reject);
		// Without this Node would exit as if all went well.
		socket.on('close', () => reject(new Error('piper hung up before the end of the speech')));
		socket.setTimeout(30_000, () => {
			socket.destroy();
			reject(new Error('piper did not answer in 30s'));
		});
	});
}

/** Linear resample of interleaved mono s16 to 16 kHz. */
function to16k(audio, rate) {
	if (rate === 16000) return audio;
	const inSamples = audio.length / 2;
	const ratio = rate / 16000;
	const outSamples = Math.floor(inSamples / ratio);
	const out = Buffer.alloc(outSamples * 2);
	for (let i = 0; i < outSamples; i += 1) {
		const pos = i * ratio;
		const idx = Math.floor(pos);
		const frac = pos - idx;
		const a = audio.readInt16LE(Math.min(idx, inSamples - 1) * 2);
		const b = audio.readInt16LE(Math.min(idx + 1, inSamples - 1) * 2);
		out.writeInt16LE(Math.round(a + (b - a) * frac), i * 2);
	}
	return out;
}

function wav(pcm, { rate, width, channels }) {
	const header = Buffer.alloc(44);
	header.write('RIFF', 0);
	header.writeUInt32LE(36 + pcm.length, 4);
	header.write('WAVE', 8);
	header.write('fmt ', 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(channels, 22);
	header.writeUInt32LE(rate, 24);
	header.writeUInt32LE(rate * width * channels, 28);
	header.writeUInt16LE(width * channels, 32);
	header.writeUInt16LE(width * 8, 34);
	header.write('data', 36);
	header.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([header, pcm]);
}

async function haState(entity) {
	if (!HA || !HA_TOKEN || !entity) return null;
	const res = await fetch(`${HA}/api/states/${entity}`, { headers: { authorization: `Bearer ${HA_TOKEN}` } });
	if (!res.ok) return null;
	return (await res.json()).state;
}

const health = () => fetch(HEALTH).then((r) => r.json()).catch(() => null);

const main = async () => {
	if (!TOKEN) throw new Error('a viewer token is required: --token, or SATELLITE_VIEWER_TOKEN');

	log(`asking piper for "${PHRASE}"`);
	const speech = await synthesize(PIPER, PHRASE);
	const micPcm = to16k(speech.audio, speech.format?.rate || 22050);
	log(`got ${(micPcm.length / 32000).toFixed(2)}s of speech at 16 kHz`);

	const before = await haState(WATCH);
	if (WATCH) log(`${WATCH} before: ${before}`);

	const chunksBefore = (await health())?.counters.ttsChunks ?? 0;

	const events = [];
	const ttsChunks = [];
	let ttsFormat = null;
	let transcript = null;
	let answer = null;

	const socket = new WebSocket(`${VIEWER}?token=${encodeURIComponent(TOKEN)}`);
	socket.binaryType = 'arraybuffer';

	const finished = new Promise((resolve, reject) => {
		const done = () => resolve();
		socket.on('open', async () => {
			log('viewer socket open');
			socket.send(JSON.stringify({ t: 'mic-start', mode: MODE }));
			// At about the speed of a microphone, as voice activity detection expects.
			const CHUNK = 1024 * 2; // 1024 samples, 64ms
			for (let offset = 0; offset < micPcm.length; offset += CHUNK) {
				socket.send(micPcm.subarray(offset, offset + CHUNK));
				await new Promise((r) => setTimeout(r, 55));
			}
			// Then silence, so that it can hear the sentence end.
			const silence = Buffer.alloc(CHUNK);
			for (let i = 0; i < 12; i += 1) {
				socket.send(silence);
				await new Promise((r) => setTimeout(r, 55));
			}
			socket.send(JSON.stringify({ t: 'mic-stop' }));
			log('finished streaming');
			if (DROP_VIEWER) {
				socket.close(1000, 'closing the page mid-run on purpose');
				log('viewer socket closed: nothing is watching from here on');
			}
		});
		socket.on('message', (raw, isBinary) => {
			if (isBinary) {
				ttsChunks.push(Buffer.from(raw));
				return;
			}
			const message = JSON.parse(raw.toString('utf8'));
			events.push(message);
			if (message.t === 'state') log(`state: ${message.state}${message.detail ? ` (${message.detail})` : ''}`);
			if (message.t === 'transcript' && message.final) {
				transcript = message.text;
				log(`transcript: ${JSON.stringify(message.text)}`);
			}
			if (message.t === 'speech') {
				answer = message.text;
				log(`answer: ${JSON.stringify(message.text)}`);
			}
			if (message.t === 'audio-start') {
				ttsFormat = { rate: message.rate, width: message.width, channels: message.channels };
				log(`speaking at ${message.rate} Hz`);
			}
			if (message.t === 'audio-stop') {
				socket.send(JSON.stringify({ t: 'played' }));
				setTimeout(done, 400);
			}
			if (message.t === 'error') reject(new Error(`pipeline error: ${message.code} ${message.text}`));
		});
		socket.on('error', reject);
		socket.on('close', (code, reason) => {
			if (code !== 1000 && code !== 1005) reject(new Error(`viewer socket closed ${code} ${reason}`));
			else done();
		});
		setTimeout(() => reject(new Error('no answer within 90s')), 90_000);
	});

	if (DROP_VIEWER) {
		// Nobody is watching now, so ask the satellite whether the answer arrived.
		await finished;
		const deadline = Date.now() + 60_000;
		let after = null;
		let done = false;
		while (!done && Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 500));
			after = await health();
			done = after?.counters.ttsChunks > chunksBefore && after.state === 'idle';
		}
		console.log(JSON.stringify({
			said: PHRASE,
			finished_without_viewer: done,
			tts_chunks: after ? after.counters.ttsChunks - chunksBefore : null,
			watched: WATCH ? { entity: WATCH, before, after: await haState(WATCH) } : null,
		}, null, '\t'));
		process.exit(done ? 0 : 1);
	}

	await finished;
	socket.close();

	const after = await haState(WATCH);
	const ttsAudio = Buffer.concat(ttsChunks);
	if (OUT && ttsAudio.length) {
		writeFileSync(OUT, wav(ttsAudio, ttsFormat));
		log(`wrote ${OUT}`);
	}

	console.log(JSON.stringify({
		said: PHRASE,
		transcript,
		answer,
		tts_bytes: ttsAudio.length,
		tts_format: ttsFormat,
		states: events.filter((e) => e.t === 'state').map((e) => e.state),
		watched: WATCH ? { entity: WATCH, before, after } : null,
	}, null, '\t'));
	process.exit(0);
};

main().catch((err) => {
	console.error(`[run] failed: ${err.message}`);
	process.exit(1);
});
