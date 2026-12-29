// The TCP session Home Assistant drives.

import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { once } from 'node:events';
import { describe, it } from 'node:test';

import { EVENT, audioChunkEvent, audioStartEvent, audioStopEvent, encodeEvent, pingEvent, readAudioFormat } from '../src/protocol.js';
import { STATE, MIC_MODE } from '../src/session.js';
import { cleanup, fakeHomeAssistant, sleep, startConnected, startSatellite, until } from './helpers.js';

const SPEECH = { rate: 22050, width: 2, channels: 1 };

describe('the session', () => {
	it('answers describe and ping', async () => {
		const { port } = await startSatellite();
		const ha = await fakeHomeAssistant(port);
		ha.send({ type: EVENT.DESCRIBE });
		assert.equal((await ha.next(EVENT.INFO)).data.satellite.name, 'Kitchen display');
		ha.send(pingEvent('are you there'));
		assert.equal((await ha.next(EVENT.PONG)).data.text, 'are you there');
	});

	it('goes from disconnected to idle and back', async () => {
		const { satellite, port } = await startSatellite();
		assert.equal(satellite.state, STATE.DISCONNECTED);
		const ha = await fakeHomeAssistant(port);
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		assert.equal(satellite.state, STATE.IDLE);
		ha.socket.destroy();
		await until(() => satellite.state === STATE.DISCONNECTED);
	});

	it('survives the info probe Home Assistant opens beside the live socket', async () => {
		const { satellite, port } = await startConnected();
		const probe = await fakeHomeAssistant(port);
		probe.send({ type: EVENT.DESCRIBE });
		await probe.next(EVENT.INFO);
		// Pipeline events on a probe are ignored.
		probe.send({ type: EVENT.TRANSCRIPT, data: { text: 'ignored' } });
		await probe.settled();
		assert.equal(satellite.state, STATE.IDLE);
		probe.socket.destroy();
		await until(() => satellite.openSockets === 1);
		assert.equal(satellite.connected, true);
	});

	it('walks the states of a run', async () => {
		const { satellite, ha } = await startConnected();
		const seen = [];
		const transcripts = [];
		satellite.on('state', ({ state }) => seen.push(state));
		satellite.on('transcript', (t) => transcripts.push(t));
		ha.send({ type: EVENT.DETECTION, data: { name: 'okay_nabu' } });
		ha.send({ type: EVENT.TRANSCRIBE, data: { language: 'en' } });
		ha.send({ type: EVENT.VOICE_STARTED, data: { timestamp: 0 } });
		ha.send({ type: EVENT.VOICE_STOPPED, data: { timestamp: 900 } });
		ha.send({ type: EVENT.TRANSCRIPT, data: { text: 'turn off the lights' } });
		ha.send(audioStartEvent(SPEECH));
		await ha.settled();
		assert.deepEqual([...new Set(seen)], [STATE.WAKE, STATE.LISTENING, STATE.THINKING, STATE.SPEAKING]);
		assert.deepEqual(transcripts, [{ text: 'turn off the lights', final: true }]);
	});
});

describe('hostile and broken peers', () => {
	it('closes silent sockets, so they cannot lock Home Assistant out', async () => {
		const { satellite, port } = await startSatellite({ idleSocketMs: 100 });
		for (let i = 0; i < 8; i += 1) await fakeHomeAssistant(port);
		await until(() => satellite.openSockets === 8);
		await until(() => satellite.openSockets === 0);
		const ha = await fakeHomeAssistant(port);
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		assert.equal(satellite.connected, true);
	});

	it('lets Home Assistant in when other sockets hold every place and keep pinging', async () => {
		const { satellite, port, ha } = await startConnected();
		const others = [];
		for (let i = 0; i < 12; i += 1) {
			others.push(await fakeHomeAssistant(port));
			await sleep(5);
		}
		await until(() => satellite.openSockets === 8);
		// The live session stays, and the oldest of the others had to go.
		await ha.settled();
		assert.equal(satellite.connected, true);
		assert.equal(others[0].socket.destroyed, true);

		ha.socket.destroy();
		await until(() => !satellite.connected);
		others.push(await fakeHomeAssistant(port));
		for (const other of others.slice(-8, -1)) await other.settled();
		const again = await fakeHomeAssistant(port);
		again.send({ type: EVENT.RUN_SATELLITE });
		await again.settled();
		assert.equal(satellite.connected, true);
	});

	it('does not log what a broken peer sent', async () => {
		const { satellite, ha } = await startConnected();
		const logged = [];
		satellite.on('log', (entry) => logged.push(entry));
		ha.send({ type: EVENT.AUDIO_START, data: { rate: 1, junk: 'x'.repeat(1000) } });
		await ha.settled();
		assert.deepEqual(logged, [{ level: 'warn', event: 'wyoming.bad_audio_start' }]);
	});

	it('does not let another socket keep a dead session alive', async () => {
		const { satellite, port } = await startConnected({ idleSocketMs: 150 });
		const probe = await fakeHomeAssistant(port);
		const timer = setInterval(() => probe.send(pingEvent()), 30);
		cleanup(() => clearInterval(timer));
		await until(() => satellite.state === STATE.DISCONNECTED, 2000);
	});

	it('keeps a muted session, on which Home Assistant is silent', async () => {
		const { satellite, ha } = await startConnected({ idleSocketMs: 100 });
		ha.send({ type: EVENT.PAUSE_SATELLITE });
		await ha.settled();
		await sleep(300);
		assert.equal(satellite.connected, true);
	});

	it('drops a peer that sends requests and never reads', async () => {
		const { satellite, port } = await startSatellite();
		const socket = connect(port, '127.0.0.1');
		socket.on('error', () => {});
		cleanup(() => socket.destroy());
		await once(socket, 'connect');
		socket.pause();
		const logged = [];
		satellite.on('log', (entry) => logged.push(entry.event));
		const flood = Buffer.concat(Array(2000).fill(encodeEvent({ type: EVENT.DESCRIBE })));
		for (let i = 0; i < 40 && !logged.includes('wyoming.peer_not_reading'); i += 1) {
			socket.write(flood);
			await sleep(10);
		}
		await until(() => logged.includes('wyoming.peer_not_reading'));
		await until(() => satellite.openSockets === 0);
	});

	it('closes a socket that does not speak Wyoming', async () => {
		const { satellite, port } = await startSatellite();
		const peer = await fakeHomeAssistant(port);
		peer.socket.write('GET / HTTP/1.1\r\n\r\n');
		await once(peer.socket, 'close');
		assert.equal(satellite.openSockets, 0);
	});
});

describe('without an identity', () => {
	it('says why it refuses, then hangs up', async () => {
		const { port } = await startSatellite({ paired: false });
		const ha = await fakeHomeAssistant(port);
		const error = await ha.next(EVENT.ERROR);
		assert.equal(error.data.code, 'unpaired');
		assert.match(error.data.text, /no identity/);
	});

	it('survives peers that reset the connection', async () => {
		const { satellite, port } = await startSatellite({ paired: false });
		for (let i = 0; i < 100; i += 1) {
			const socket = connect(port, '127.0.0.1', () => {
				socket.write('x'.repeat(100_000));
				socket.resetAndDestroy();
			});
			socket.on('error', () => {});
		}
		await until(() => satellite.counters.connections === 100);
		await sleep(100);
		const ha = await fakeHomeAssistant(port);
		await ha.next(EVENT.ERROR);
	});

	it('shuts down while a refused peer is still holding on', async () => {
		const { satellite, port } = await startSatellite({ paired: false });
		const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
		socket.on('error', () => {});
		cleanup(() => socket.destroy());
		await once(socket, 'data');
		const start = Date.now();
		await satellite.close();
		assert.ok(Date.now() - start < 1000);
	});
});

describe('the microphone', () => {
	it('asks for a wake word run and streams audio into it', async () => {
		const { satellite, ha } = await startConnected();
		assert.equal(satellite.startMic(MIC_MODE.WAKE), true);
		assert.deepEqual((await ha.next(EVENT.RUN_PIPELINE)).data, { start_stage: 'wake', end_stage: 'tts', restart_on_end: true });
		await ha.next(EVENT.AUDIO_START);
		satellite.pushMic(Buffer.alloc(640, 1));
		const chunk = await ha.next(EVENT.AUDIO_CHUNK);
		assert.deepEqual(readAudioFormat(chunk.data), { rate: 16000, width: 2, channels: 1 });
		assert.deepEqual(chunk.payload, Buffer.alloc(640, 1));
		satellite.stopMic();
		await ha.next(EVENT.AUDIO_STOP);
		await ha.next(EVENT.STREAMING_STOPPED);
	});

	it('skips the wake stage for push to talk', async () => {
		const { satellite, ha } = await startConnected();
		satellite.startMic(MIC_MODE.COMMAND);
		assert.deepEqual((await ha.next(EVENT.RUN_PIPELINE)).data, { start_stage: 'asr', end_stage: 'tts', restart_on_end: false });
	});

	it('uses the wake word run Home Assistant left waiting, instead of asking for a second one', async () => {
		const { satellite, ha } = await startConnected();
		const runs = () => ha.events.filter((e) => e.type === EVENT.RUN_PIPELINE).length;
		satellite.startMic(MIC_MODE.WAKE);
		satellite.stopMic();
		ha.send({ type: EVENT.DETECT });
		await ha.settled();
		assert.equal(runs(), 1);
		satellite.startMic(MIC_MODE.WAKE);
		await ha.settled();
		assert.equal(runs(), 1);

		// Once that run has fired, the next session needs its own.
		ha.send({ type: EVENT.DETECTION, data: { name: 'okay_nabu' } });
		await ha.settled();
		satellite.stopMic();
		satellite.startMic(MIC_MODE.WAKE);
		await ha.settled();
		assert.equal(runs(), 2);
	});

	it('reconnects before push to talk when a wake word run is left waiting', async () => {
		const { satellite, port, ha } = await startConnected();
		satellite.startMic(MIC_MODE.WAKE);
		satellite.stopMic();
		ha.send({ type: EVENT.DETECT });
		await ha.settled();
		assert.equal(satellite.startMic(MIC_MODE.COMMAND), false);
		assert.equal(satellite.micRefusal.code, 'restarting');
		await until(() => ha.socket.destroyed);

		const again = await fakeHomeAssistant(port);
		again.send({ type: EVENT.RUN_SATELLITE });
		await again.settled();
		assert.equal(satellite.startMic(MIC_MODE.COMMAND), true);
	});

	it('refuses to open when Home Assistant is not connected', async () => {
		const { satellite } = await startSatellite();
		assert.equal(satellite.startMic(), false);
	});

	it('is dropped while an answer plays', async () => {
		const { satellite, ha } = await startConnected();
		satellite.startMic();
		assert.equal(satellite.pushMic(Buffer.alloc(320)), true);
		ha.send(audioStartEvent(SPEECH));
		await ha.settled();
		assert.equal(satellite.pushMic(Buffer.alloc(320)), false);
	});

	it('stays closed while Home Assistant has the satellite muted', async () => {
		const { satellite, ha } = await startConnected();
		satellite.startMic();
		ha.send({ type: EVENT.PAUSE_SATELLITE });
		await ha.settled();
		assert.equal(satellite.micOpen, false);
		assert.equal(satellite.startMic(), false);
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		assert.equal(satellite.startMic(), true);
	});
});

describe('what the screen is told', () => {
	// Home Assistant re-arms its wake stage right after each run, so `detect` also
	// arrives during the answer and after the microphone was closed.
	it('does not claim to listen when the microphone is closed', async () => {
		const { satellite, ha } = await startConnected();
		satellite.startMic(MIC_MODE.WAKE);
		satellite.stopMic();
		ha.send({ type: EVENT.DETECT });
		await ha.settled();
		assert.equal(satellite.state, STATE.IDLE);
	});

	it('keeps speaking until the answer is over, then waits for the wake word again', async () => {
		const { satellite, ha } = await startConnected({ hasViewer: () => true });
		satellite.startMic(MIC_MODE.WAKE);
		ha.send(audioStartEvent(SPEECH));
		ha.send({ type: EVENT.DETECT });
		ha.send(audioStopEvent(0));
		await ha.settled();
		assert.equal(satellite.state, STATE.SPEAKING);
		satellite.reportPlayed();
		assert.equal(satellite.state, STATE.LISTENING);
	});

	it('shows an open microphone when push to talk is pressed during an answer', async () => {
		const { satellite, ha } = await startConnected({ hasViewer: () => true });
		ha.send(audioStartEvent(SPEECH));
		ha.send(audioStopEvent(0));
		await ha.settled();
		assert.equal(satellite.startMic(MIC_MODE.COMMAND), true);
		// Its audio is dropped until the answer is over.
		assert.equal(satellite.state, STATE.SPEAKING);
		assert.equal(satellite.pushMic(Buffer.alloc(320)), false);
		satellite.reportPlayed();
		assert.equal(satellite.state, STATE.LISTENING);
		assert.equal(satellite.pushMic(Buffer.alloc(320)), true);
		satellite.stopMic();
		assert.equal(satellite.state, STATE.IDLE);
	});

	it('shows an error, then asks for a new run if Home Assistant did not start one', async (t) => {
		const { satellite, ha } = await startConnected();
		satellite.startMic(MIC_MODE.WAKE);
		await ha.next(EVENT.RUN_PIPELINE);
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const failed = once(satellite, 'pipeline-error');
		ha.send({ type: EVENT.ERROR, data: { text: 'No wake word engine', code: 'wake-engine-missing' } });
		assert.deepEqual((await failed)[0], { text: 'No wake word engine', code: 'wake-engine-missing' });
		assert.equal(satellite.state, STATE.ERROR);
		t.mock.timers.tick(6000);
		t.mock.timers.reset();
		assert.equal(satellite.state, STATE.LISTENING);
		await ha.next(EVENT.RUN_PIPELINE);
	});
});

describe('played', () => {
	const speak = (ha, bytes) => {
		ha.send(audioStartEvent(SPEECH));
		ha.send(audioChunkEvent({ ...SPEECH, audio: Buffer.alloc(bytes) }));
		ha.send(audioStopEvent(0));
	};
	const count = (ha) => ha.events.filter((e) => e.type === EVENT.PLAYED).length;

	it('is sent at once when nobody is watching', async () => {
		const { ha } = await startConnected({ hasViewer: () => false });
		speak(ha, 441_000); // ten seconds
		await ha.next(EVENT.PLAYED, 1000);
	});

	it('waits for a viewer and is sent once', async () => {
		const { satellite, ha } = await startConnected({ hasViewer: () => true });
		speak(ha, 44_100);
		await ha.settled();
		assert.equal(count(ha), 0);
		satellite.reportPlayed();
		satellite.reportPlayed();
		await ha.settled();
		assert.equal(count(ha), 1);
	});

	it('is sent once when Home Assistant ends the audio twice', async () => {
		const { ha } = await startConnected({ hasViewer: () => false });
		speak(ha, 4410);
		ha.send(audioStopEvent(0));
		await ha.settled();
		assert.equal(count(ha), 1);
	});

	it('is not sent to a new connection for an answer from the old one', async () => {
		const { satellite, port, ha } = await startConnected({ hasViewer: () => true });
		speak(ha, 4410);
		await ha.settled();
		const again = await fakeHomeAssistant(port);
		again.send({ type: EVENT.RUN_SATELLITE });
		await again.settled();
		await until(() => ha.socket.destroyed);
		satellite.reportPlayed();
		again.send(audioStopEvent(0));
		await again.settled();
		await sleep(2400);
		assert.equal(count(again), 0);
	});

	it('is sent when a viewer never reports back', async () => {
		const { ha } = await startConnected({ hasViewer: () => true });
		speak(ha, 4410);
		await ha.next(EVENT.PLAYED, 4000);
	});

	it('ignores a late report from the previous answer', async () => {
		const { satellite, ha } = await startConnected({ hasViewer: () => true });
		satellite.startMic();
		ha.send(audioStartEvent(SPEECH));
		await ha.settled();
		satellite.reportPlayed();
		await ha.settled();
		assert.equal(count(ha), 0);
		assert.equal(satellite.pushMic(Buffer.alloc(320)), false, 'the microphone opened during the answer');
	});
});
