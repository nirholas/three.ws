// Viewers on the local network, viewers behind a hub, and the tokens that admit them.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { describe, it } from 'node:test';
import { WebSocketServer } from 'ws';

import { createHub, createHubLink, createViewerServer } from '../src/bridge.js';
import { EVENT, audioChunkEvent, audioStartEvent, audioStopEvent } from '../src/protocol.js';
import { STATE, readServiceMessage, readViewerMessage } from '../src/session.js';
import { ROLE, newSecret, signToken, verifyToken } from '../src/token.js';
import { cleanup, fakeHomeAssistant, openRaw, openSocket, sendBrokenFrame, sleep, startConnected, startSatellite, until } from './helpers.js';

const SID = 'sat-1';

async function startLocal({ pingMs } = {}) {
	const { satellite, port, ha } = await startConnected();
	const secret = newSecret();
	const logged = [];
	const server = createViewerServer({
		satellite,
		satelliteId: SID,
		secret,
		identity: { name: 'Kitchen display', agent: { id: 'a', name: 'Ada', avatarUrl: null }, version: '1.0.0' },
		onLog: (entry) => logged.push(entry.event),
		pingMs,
	});
	const { port: viewerPort } = await server.listen(0, '127.0.0.1');
	cleanup(() => server.close());
	const url = (claims = {}) => `ws://127.0.0.1:${viewerPort}/viewer?token=${signToken({ sid: SID, role: ROLE.VIEWER, ...claims }, secret, 60)}`;
	return { satellite, server, port, viewerPort, ha, logged, url, path: () => url().replace(/^ws:..[^/]*/, ''), view: (options) => openSocket(url(), options) };
}

async function startHub({ pingMs } = {}) {
	const secret = newSecret();
	const logged = [];
	const hub = createHub({ secret, onLog: (entry) => logged.push(entry.event), pingMs });
	const { port } = await hub.listen(0, '127.0.0.1');
	cleanup(() => hub.close());
	const token = (role, sid = SID) => signToken({ sid, role }, secret, 60);
	const open = (role, { sid, extra = '', ...options } = {}) => openSocket(`ws://127.0.0.1:${port}/room?token=${token(role, sid)}${extra}`, options);
	return { hub, port, token, logged, url: `ws://127.0.0.1:${port}/room`, satellite: (o) => open(ROLE.SATELLITE, o), viewer: (o) => open(ROLE.VIEWER, o) };
}

describe('tokens', () => {
	const secret = newSecret();
	const token = signToken({ sid: SID, role: ROLE.VIEWER }, secret, 60);

	it('round trip', () => {
		const check = verifyToken(token, secret);
		assert.equal(check.ok, true);
		assert.equal(check.claims.sid, SID);
		assert.equal(check.claims.role, ROLE.VIEWER);
	});

	it('are refused with another key, edited claims or an old date', () => {
		assert.deepEqual(verifyToken(token, newSecret()), { ok: false, reason: 'signature' });
		const [version, , sig] = token.split('.');
		const forged = Buffer.from(JSON.stringify({ sid: 'another-house', role: ROLE.VIEWER, exp: 2 ** 40 })).toString('base64url');
		assert.deepEqual(verifyToken([version, forged, sig].join('.'), secret), { ok: false, reason: 'signature' });
		assert.deepEqual(verifyToken(token, secret, Math.floor(Date.now() / 1000) + 61), { ok: false, reason: 'expired' });
	});

	it('are refused without throwing when malformed', () => {
		for (const bad of ['', 'nope', 'v2.a.b', 'v1.a', null, undefined, 42]) assert.equal(verifyToken(bad, secret).ok, false);
	});

	it('are not minted without a room, a known role or a lifetime', () => {
		assert.throws(() => signToken({ role: ROLE.VIEWER }, secret, 60), /sid required/);
		assert.throws(() => signToken({ sid: 'x', role: 'admin' }, secret, 60), /unknown role/);
		assert.throws(() => signToken({ sid: 'x', role: ROLE.VIEWER }, secret, 0), /positive/);
	});
});

describe('messages', () => {
	it('accept what a viewer may say and nothing else', () => {
		assert.deepEqual(readViewerMessage({ t: 'mic-start' }), { t: 'mic-start', mode: 'wake' });
		assert.deepEqual(readViewerMessage({ t: 'mic-start', mode: 'command', extra: 1 }), { t: 'mic-start', mode: 'command' });
		assert.deepEqual(readViewerMessage({ t: 'played' }), { t: 'played' });
		for (const bad of [null, 'mic-start', [], {}, { t: 'call-service' }, { t: 'viewers', count: 0 }]) assert.equal(readViewerMessage(bad), null);
	});

	it('from the satellite are checked too', () => {
		assert.equal(readServiceMessage({ t: 'state', state: 'nonsense' }), null);
		assert.equal(readServiceMessage({ t: 'audio-start', rate: 0, width: 2, channels: 1 }), null);
		assert.equal(readServiceMessage({ t: 'transcript' }), null);
		assert.deepEqual(readServiceMessage({ t: 'audio-start', rate: 22050, width: 2, channels: 1 }), { t: 'audio-start', rate: 22050, width: 2, channels: 1 });
	});
});

describe('a viewer on the local network', () => {
	it('is greeted, hears the answer and streams its microphone', async () => {
		const { ha, view } = await startLocal();
		const viewer = await view();
		const hello = await viewer.next('hello');
		assert.equal(hello.satellite.agent.name, 'Ada');
		assert.equal(hello.viewers, 1);

		viewer.say({ t: 'mic-start', mode: 'command' });
		viewer.send(Buffer.alloc(320, 5));
		assert.deepEqual((await ha.next(EVENT.AUDIO_CHUNK)).payload, Buffer.alloc(320, 5));

		const format = { rate: 22050, width: 2, channels: 1 };
		ha.send(audioStartEvent(format));
		ha.send(audioChunkEvent({ ...format, audio: Buffer.alloc(64, 9) }));
		ha.send(audioStopEvent(0));
		await viewer.next('audio-stop');
		assert.deepEqual(viewer.inbox.find((m) => m.binary).binary, Buffer.alloc(64, 9));
	});

	it('is told every step of a run', async () => {
		const { ha, view } = await startLocal();
		const viewer = await view();
		await viewer.next('hello');
		const format = { rate: 22050, width: 2, channels: 1 };
		ha.send({ type: EVENT.DETECTION, data: { name: 'okay_nabu' } });
		ha.send({ type: EVENT.VOICE_STARTED });
		ha.send({ type: EVENT.VOICE_STOPPED });
		ha.send({ type: EVENT.TRANSCRIPT_CHUNK, data: { text: 'turn off' } });
		ha.send({ type: EVENT.TRANSCRIPT, data: { text: 'turn off the lights' } });
		ha.send({ type: EVENT.SYNTHESIZE, data: { text: 'Done' } });
		ha.send(audioStartEvent(format));
		ha.send(audioStopEvent(0));
		ha.send({ type: EVENT.ERROR, data: { text: 'No engine', code: 'tts-failed' } });
		await viewer.next('error').then((message) => assert.deepEqual(message, { t: 'error', text: 'No engine', code: 'tts-failed' }));
		await until(() => viewer.inbox.some((m) => m.state === STATE.ERROR));
		assert.deepEqual(viewer.inbox.filter((m) => m.t !== 'state'), [
			{ t: 'wake', name: 'okay_nabu' },
			{ t: 'voice', speaking: true },
			{ t: 'voice', speaking: false },
			{ t: 'transcript', text: 'turn off', final: false },
			{ t: 'transcript', text: 'turn off the lights', final: true },
			{ t: 'speech', text: 'Done' },
			{ t: 'audio-start', ...format },
			{ t: 'audio-stop' },
		]);
		const states = viewer.inbox.filter((m) => m.t === 'state').map((m) => m.state);
		assert.deepEqual([...new Set(states)], ['wake', 'listening', 'thinking', 'speaking', 'idle', 'error']);
	});

	it('leaves nothing behind when it goes', async () => {
		const { satellite, server, view } = await startLocal();
		const listeners = () => satellite.eventNames().map((name) => [name, satellite.listenerCount(name)]);
		const before = listeners();
		const viewer = await view();
		viewer.close();
		await until(() => server.viewers === 0);
		assert.deepEqual(listeners(), before);
	});

	it('gets no audio of an answer that began before it came', async () => {
		const { ha, view } = await startLocal();
		const format = { rate: 22050, width: 2, channels: 1 };
		const chunk = audioChunkEvent({ ...format, audio: Buffer.alloc(8) });
		ha.send(audioStartEvent(format));
		await ha.settled();
		const viewer = await view();
		ha.send(chunk);
		ha.send(audioStopEvent(0));
		ha.send(audioStartEvent(format));
		ha.send(chunk);
		ha.send(audioStopEvent(0));
		await viewer.next('audio-stop');
		assert.deepEqual(viewer.inbox.filter((m) => m.binary || m.t.startsWith('audio')).map((m) => m.t ?? 'binary'), ['audio-start', 'binary']);
	});

	it('is dropped when it stops answering, and frees the microphone', async () => {
		const { satellite, view } = await startLocal({ pingMs: 50 });
		const other = await view();
		const frozen = await view({ autoPong: false });
		frozen.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
		await until(() => !satellite.micOpen);
		assert.equal((await frozen.closed).code, 1006);
		await sleep(200);
		other.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
	});

	it('is not listened to after it was closed for breaking the rules', async () => {
		const { satellite, viewerPort, path, logged, view } = await startLocal();
		const rude = await openRaw(viewerPort, path());
		rude.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
		for (let i = 0; i < 3; i += 1) rude.audio(100_000);
		// It never answers the close, and still loses the microphone at once.
		await until(() => !satellite.micOpen);
		rude.say({ t: 'mic-start', mode: 'command' });
		for (let i = 0; i < 100; i += 1) rude.audio(1);
		await sleep(100);
		assert.equal(rude.destroyed, false);
		assert.equal(satellite.micOpen, false);
		assert.equal(logged.filter((event) => event === 'viewer.mic_flood').length, 1);
		(await view()).say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
	});

	it('is dropped when it does not read what it is sent', async () => {
		const { satellite, server, view } = await startLocal();
		const viewer = await view();
		await viewer.next('hello');
		viewer.pause();
		satellite.emit('audio-start', { rate: 22050, width: 2, channels: 1 });
		for (let i = 0; i < 60 && server.viewers; i += 1) {
			satellite.emit('audio', { audio: Buffer.alloc(1024 * 1024) });
			await sleep(5);
		}
		assert.equal(server.viewers, 0);
	});

	it('is refused with a reason when its token is missing or for another satellite', async () => {
		const { viewerPort, url } = await startLocal();
		assert.deepEqual(await (await openSocket(`ws://127.0.0.1:${viewerPort}/viewer`)).closed, { code: 4401, reason: 'malformed' });
		assert.deepEqual(await (await openSocket(url({ sid: 'another-house' }))).closed, { code: 4401, reason: 'wrong satellite' });
		assert.equal((await (await openSocket(url({ role: ROLE.SATELLITE }))).closed).code, 4401);
	});

	it('is closed for an unknown message, too much audio or an oversized frame', async () => {
		const { view } = await startLocal();
		const unknown = await view();
		unknown.say({ t: 'unlock-the-front-door' });
		assert.equal((await unknown.closed).code, 4400);
		const flood = await view();
		for (let i = 0; i < 3; i += 1) flood.send(Buffer.alloc(100_000));
		assert.deepEqual(await flood.closed, { code: 4400, reason: 'microphone rate' });
		const huge = await view();
		huge.send(Buffer.alloc(1_000_000));
		assert.equal((await huge.closed).code, 1009);
	});

	it('cannot pretend to be a hub', async () => {
		const { view } = await startLocal();
		const viewer = await view();
		viewer.say({ t: 'viewers', count: 0 });
		assert.equal((await viewer.closed).code, 4400);
	});

	it('does not interrupt the microphone of another viewer', async () => {
		const { satellite, ha, view } = await startLocal();
		const holder = await view();
		const other = await view();
		holder.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);

		// Not by talking over it, not by closing it, not by leaving.
		other.say({ t: 'mic-start', mode: 'command' });
		other.send(Buffer.alloc(32));
		other.say({ t: 'mic-stop' });
		other.say({ t: 'ping', at: 1 });
		await other.next('pong');
		other.close();
		await other.closed;
		await sleep(20);
		assert.equal(satellite.micOpen, true);

		holder.send(Buffer.alloc(16));
		assert.equal((await ha.next(EVENT.AUDIO_CHUNK)).payload.length, 16);
		holder.close();
		await ha.next(EVENT.AUDIO_STOP);
		assert.equal(satellite.micOpen, false);
	});

	it('is told when Home Assistant has muted the satellite', async () => {
		const { ha, view } = await startLocal();
		ha.send({ type: EVENT.PAUSE_SATELLITE });
		await ha.settled();
		const viewer = await view();
		viewer.say({ t: 'mic-start' });
		assert.equal((await viewer.next('error')).code, 'paused');
	});

	it('is limited in number', async () => {
		const { server, view } = await startLocal();
		await Promise.all(Array.from({ length: 32 }, view));
		assert.equal(server.viewers, 32);
		assert.equal((await (await view()).closed).code, 4429);
	});
});

describe('broken frames', () => {
	it('do not stop the viewer server, with or without a token', async () => {
		const { viewerPort, url, view, logged } = await startLocal();
		await sendBrokenFrame(viewerPort, '/viewer');
		await sendBrokenFrame(viewerPort, new URL(url()).pathname + new URL(url()).search);
		assert.equal(logged.filter((event) => event === 'socket.error').length, 2);
		await (await view()).next('hello');
	});

	it('do not stop the hub, with or without a token', async () => {
		const { port, token, viewer, logged } = await startHub();
		await sendBrokenFrame(port, '/room?token=x');
		for (const role of [ROLE.VIEWER, ROLE.SATELLITE]) await sendBrokenFrame(port, `/room?token=${token(role)}`);
		assert.equal(logged.filter((event) => event === 'socket.error').length, 3);
		await (await viewer()).next('state');
	});
});

describe('a satellite without an identity', () => {
	it('serves its health and gives viewers a reason', async () => {
		const { satellite } = await startSatellite({ paired: false });
		const reason = 'pairing failed: '.padEnd(400, 'é');
		const server = createViewerServer({ satellite, identity: {}, pairingError: reason });
		const { port } = await server.listen(0, '127.0.0.1');
		cleanup(() => server.close());
		const health = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.json());
		assert.equal(health.ok, false);
		assert.equal(health.state, 'unpaired');
		// A close reason holds 123 bytes. A longer one must be cut, not thrown.
		const closed = await (await openSocket(`ws://127.0.0.1:${port}/viewer?token=x`)).closed;
		assert.equal(closed.code, 4401);
		assert.match(closed.reason, /^pairing failed: é+$/);
	});
});

describe('the hub', () => {
	it('refuses a socket with no valid token', async () => {
		const { url } = await startHub();
		assert.equal((await (await openSocket(`${url}?token=nonsense`)).closed).code, 4401);
	});

	it('forwards to every viewer of the room and to no other room', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const viewers = [await hub.viewer(), await hub.viewer()];
		const stranger = await hub.viewer({ sid: 'sat-2' });
		await stranger.next('state');
		satellite.say({ t: 'state', state: 'speaking' });
		for (const viewer of viewers) assert.equal((await viewer.next('state')).state, 'speaking');
		await sleep(30);
		assert.deepEqual(stranger.inbox, []);
	});

	it('replays the hello a late viewer missed', async () => {
		const hub = await startHub();
		const first = await hub.viewer();
		const satellite = await hub.satellite();
		satellite.say({ t: 'hello', satellite: { name: 'Kitchen display' }, state: 'idle' });
		satellite.say({ t: 'state', state: 'thinking' });
		await first.next('hello');
		await until(() => first.inbox.some((m) => m.state === 'thinking'));
		const late = await hub.viewer();
		assert.equal((await late.next('hello')).satellite.name, 'Kitchen display');
		assert.equal((await late.next('state')).state, 'thinking');
	});

	it('gives a viewer no audio of an answer that began before it came', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const first = await hub.viewer();
		const answer = () => {
			satellite.send(Buffer.alloc(8));
			satellite.say({ t: 'audio-stop' });
		};
		satellite.say({ t: 'audio-start', rate: 22050, width: 2, channels: 1 });
		await first.next('audio-start');
		const late = await hub.viewer();
		answer();
		satellite.say({ t: 'audio-start', rate: 22050, width: 2, channels: 1 });
		answer();
		await late.next('audio-stop');
		assert.deepEqual(late.inbox.map((m) => m.t ?? 'binary'), ['audio-start', 'binary']);
		await until(() => first.inbox.filter((m) => m.binary).length === 2);
	});

	it('replaces a satellite with a newer one', async () => {
		const hub = await startHub();
		const old = await hub.satellite();
		const next = await hub.satellite();
		assert.equal((await old.closed).code, 4409);
		(await hub.viewer()).say({ t: 'ping', at: 1 });
		await next.next('ping');
	});

	it('limits viewers and the size of a message', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const viewers = await Promise.all(Array.from({ length: 32 }, () => hub.viewer()));
		assert.equal((await (await hub.viewer()).closed).code, 4429);
		viewers[0].send(Buffer.alloc(300_000));
		assert.equal((await viewers[0].closed).code, 1009);
		satellite.say({ t: 'audio-start', rate: 22050, width: 2, channels: 1 });
		satellite.send(Buffer.alloc(4 * 1024 * 1024));
		await until(() => viewers[1].inbox.some((m) => m.binary));
		satellite.send(Buffer.alloc(4 * 1024 * 1024 + 1));
		assert.equal((await satellite.closed).code, 1009);
	});

	it('drops a viewer that stops answering, and frees the microphone', async () => {
		const hub = await startHub({ pingMs: 50 });
		const satellite = await hub.satellite();
		const frozen = await hub.viewer({ autoPong: false });
		frozen.say({ t: 'mic-start' });
		await satellite.next('mic-start');
		await satellite.next('mic-stop');
		assert.equal((await frozen.closed).code, 1006);
		await sleep(200);
		assert.equal(satellite.readyState, 1);
	});

	it('does not listen to a viewer it has closed', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const rude = await openRaw(hub.port, `/room?token=${hub.token(ROLE.VIEWER)}`);
		rude.say({ t: 'mic-start' });
		await satellite.next('mic-start');
		for (let i = 0; i < 3; i += 1) rude.audio(100_000);
		await satellite.next('mic-stop');
		rude.say({ t: 'mic-start' });
		for (let i = 0; i < 100; i += 1) rude.audio(1);
		await sleep(100);
		assert.equal(rude.destroyed, false);
		assert.deepEqual(satellite.inbox.filter((m) => m.t), []);
		assert.equal(hub.logged.filter((event) => event === 'hub.mic_flood').length, 1);
	});

	it('tells viewers when there is no satellite, or it leaves', async () => {
		const hub = await startHub();
		const viewer = await hub.viewer();
		assert.equal((await viewer.next('state')).state, STATE.DISCONNECTED);
		const satellite = await hub.satellite();
		satellite.close();
		assert.equal((await viewer.next('state')).state, STATE.DISCONNECTED);
	});

	it('gives the microphone to one viewer at a time, and takes it back', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const first = await hub.viewer();
		const second = await hub.viewer();
		first.say({ t: 'mic-start', mode: 'command' });
		await satellite.next('mic-start');
		second.say({ t: 'mic-start', mode: 'command' });
		second.send(Buffer.alloc(32));
		second.say({ t: 'ping', at: 1 });
		await satellite.next('ping');
		first.send(Buffer.alloc(16));
		await until(() => satellite.inbox.length === 1);
		assert.equal(satellite.inbox[0].binary.length, 16);
		first.close();
		await satellite.next('mic-stop');
		second.say({ t: 'mic-start', mode: 'command' });
		await satellite.next('mic-start');
	});

	it('closes only the viewer that sends too much audio', async () => {
		const hub = await startHub();
		const satellite = await hub.satellite();
		const viewer = await hub.viewer();
		viewer.say({ t: 'mic-start' });
		for (let i = 0; i < 3; i += 1) viewer.send(Buffer.alloc(100_000));
		assert.equal((await viewer.closed).code, 4400);
		await satellite.next('mic-stop');
		assert.equal(satellite.readyState, 1);
	});

	it('sends the viewer count only to a satellite that asks', async () => {
		const hub = await startHub();
		const old = await hub.satellite({ sid: 'old' });
		await hub.viewer({ sid: 'old' });
		const satellite = await hub.satellite({ extra: '&counts=1' });
		assert.equal((await satellite.next('viewers')).count, 0);
		const viewer = await hub.viewer();
		assert.equal((await satellite.next('viewers')).count, 1);
		viewer.close();
		assert.equal((await satellite.next('viewers')).count, 0);
		assert.deepEqual(old.inbox, []);
	});
});

describe('the link from a satellite to a hub', () => {
	const link = (satellite, url, token, onLog) => {
		const made = createHubLink({ satellite, url, token, identity: { name: 'Kitchen display', version: '1.0.0' }, onLog });
		cleanup(() => made.close());
		return made;
	};

	it('counts the viewers behind the hub, not the link itself', async () => {
		const hub = await startHub();
		const { satellite } = await startSatellite();
		const made = link(satellite, hub.url, () => hub.token(ROLE.SATELLITE));
		assert.equal(made.viewers, 0);
		await until(() => made.connected && made.viewers === 0);
		const viewer = await hub.viewer();
		assert.equal((await viewer.next('hello')).satellite.name, 'Kitchen display');
		await until(() => made.viewers === 1);
		viewer.close();
		await until(() => made.viewers === 0);
	});

	/** A hub that does only what the test tells it to. */
	async function standIn(options) {
		const server = new WebSocketServer({ port: 0, host: '127.0.0.1', ...options });
		await once(server, 'listening');
		cleanup(() => new Promise((resolve) => {
			for (const ws of server.clients) ws.terminate();
			server.close(resolve);
		}));
		return server;
	}

	/** A satellite behind a hub, with viewers there. */
	async function throughHub(satellite) {
		const hub = await startHub();
		const made = link(satellite, hub.url, () => hub.token(ROLE.SATELLITE));
		await until(() => made.connected && made.viewers === 0);
		return { first: await hub.viewer(), second: await hub.viewer() };
	}

	it('frees the microphone at the hub when the satellite refused it', async () => {
		const { satellite, port } = await startSatellite();
		const { first, second } = await throughHub(satellite);
		first.say({ t: 'mic-start', mode: 'command' });
		assert.equal((await first.next('error')).code, 'not_connected');
		const ha = await fakeHomeAssistant(port);
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		second.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
		second.send(Buffer.alloc(16));
		await ha.next(EVENT.AUDIO_CHUNK);
	});

	it('frees it when Home Assistant mutes the satellite or leaves', async () => {
		const { satellite, port, ha } = await startConnected();
		const { first, second } = await throughHub(satellite);
		first.say({ t: 'mic-start' });
		await until(() => satellite.micOpen);
		ha.send({ type: EVENT.PAUSE_SATELLITE });
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		assert.equal(satellite.micOpen, false);
		await sleep(50);
		second.say({ t: 'mic-start' });
		await until(() => satellite.micOpen);

		ha.socket.destroy();
		await until(() => !satellite.micOpen);
		const again = await fakeHomeAssistant(port);
		again.send({ type: EVENT.RUN_SATELLITE });
		await again.settled();
		await sleep(50);
		first.say({ t: 'mic-start' });
		await until(() => satellite.micOpen);
	});

	it('frees it when a viewer at home was holding the microphone', async () => {
		const { satellite } = await startConnected();
		const { first, second } = await throughHub(satellite);
		satellite.startMic('command', 'a viewer at home');
		first.say({ t: 'mic-start', mode: 'command' });
		first.say({ t: 'ping', at: 1 });
		await first.next('pong');
		assert.equal(satellite.micHolder, 'a viewer at home');
		satellite.stopMic();
		second.say({ t: 'mic-start', mode: 'command' });
		await until(() => satellite.micOpen);
	});

	it('leaves the microphone with its viewer after a failed run', async () => {
		const { satellite, ha } = await startConnected();
		const { first } = await throughHub(satellite);
		first.say({ t: 'mic-start' });
		await until(() => satellite.micOpen);
		ha.send({ type: EVENT.ERROR, data: { text: 'No speech', code: 'stt-no-text-recognized' } });
		await first.next('error');
		first.send(Buffer.alloc(16));
		await ha.next(EVENT.AUDIO_CHUNK);
	});

	it('sends no new message to a hub that does not count viewers', async () => {
		const old = await standIn();
		const seen = [];
		old.on('connection', (ws) => {
			ws.on('message', (raw) => seen.push(JSON.parse(raw).t));
			ws.send('{"t":"mic-start"}');
			ws.send('{"t":"ping","at":1}');
		});
		const { satellite } = await startSatellite();
		link(satellite, `ws://127.0.0.1:${old.address().port}`, () => 't');
		await until(() => seen.includes('pong'));
		assert.deepEqual(seen, ['hello', 'error', 'pong']);
	});

	it('dials again with the latest token, and ever more slowly when it is refused', async (t) => {
		const refusing = await standIn();
		const tokens = [];
		refusing.on('connection', (ws, req) => {
			tokens.push(new URL(req.url, 'http://x').searchParams.get('token'));
			if (tokens.length <= 7) ws.close(4401, 'expired');
		});
		const real = globalThis.setTimeout;
		const delays = [];
		let stable = null;
		t.mock.method(Math, 'random', () => 1);
		t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
			if (ms === 60_000) stable = fn;
			if (ms < 500 || ms >= 60_000 || !fn.name.startsWith('connect')) return real(fn, ms, ...args);
			delays.push(ms);
			return real(fn, 1, ...args);
		});
		const { satellite } = await startSatellite();
		let n = 0;
		const made = link(satellite, `ws://127.0.0.1:${refusing.address().port}`, () => `token-${n += 1}`);
		await until(() => tokens.length === 8);
		assert.deepEqual(tokens.slice(0, 3), ['token-1', 'token-2', 'token-3']);
		assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);

		// Once a link has held for a minute, the next dial is quick again.
		await until(() => made.connected && refusing.clients.size === 1);
		await sleep(50);
		stable();
		delays.length = 0;
		for (const ws of refusing.clients) ws.terminate();
		await until(() => delays.length === 1);
		assert.equal(delays[0], 1000);
	});

	it('notices a hub that no longer answers', async () => {
		const frozen = await standIn({ autoPong: false });
		let dials = 0;
		frozen.on('connection', () => { dials += 1; });
		const { satellite } = await startSatellite();
		const made = createHubLink({ satellite, url: `ws://127.0.0.1:${frozen.address().port}`, token: () => 't', identity: {}, pingMs: 50 });
		cleanup(() => made.close());
		await until(() => dials >= 2);
	});

	it('assumes a viewer when the hub does not send a count', async () => {
		const old = await standIn();
		const { satellite } = await startSatellite();
		const made = link(satellite, `ws://127.0.0.1:${old.address().port}`, () => 't');
		await until(() => made.connected);
		await sleep(30);
		assert.equal(made.viewers, 1);
	});

	it('reports a bad hub address without the token, and does not throw', async () => {
		const { satellite } = await startSatellite();
		const logged = [];
		link(satellite, 'not a url', () => 'SECRET-TOKEN', (entry) => logged.push(entry));
		assert.deepEqual(logged, [{ level: 'error', event: 'hub.bad_url' }]);
	});
});
