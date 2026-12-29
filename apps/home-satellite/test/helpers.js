// A Home Assistant, near enough: a client that speaks the real protocol over a real socket.

import { after, afterEach } from 'node:test';
import { connect } from 'node:net';
import { once } from 'node:events';
import { WebSocket } from 'ws';

import { EVENT, EventDecoder, encodeEvent } from '../src/protocol.js';
import { WyomingSatellite } from '../src/satellite.js';

const cleanups = [];
export const cleanup = (fn) => cleanups.push(fn);
const runCleanups = async () => {
	while (cleanups.length) await cleanups.pop()();
};
afterEach(runCleanups);
after(runCleanups);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for a condition. Fails after `ms`. */
export async function until(check, ms = 5000) {
	const deadline = Date.now() + ms;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`still waiting for: ${check}`);
		await sleep(5);
	}
}

/** Collects items and hands out the first one that matches, now or later. */
function inbox() {
	const items = [];
	return {
		items,
		async take(match, ms = 5000) {
			await until(() => items.some(match), ms);
			return items.splice(items.findIndex(match), 1)[0];
		},
	};
}

export async function fakeHomeAssistant(port) {
	const socket = connect(port, '127.0.0.1');
	socket.on('error', () => {});
	const decoder = new EventDecoder();
	const box = inbox();
	socket.on('data', (chunk) => box.items.push(...decoder.push(chunk)));
	cleanup(() => socket.destroy());
	await once(socket, 'connect');
	return {
		socket,
		events: box.items,
		send: (event) => socket.write(encodeEvent(event)),
		next: (type, ms) => box.take((e) => e.type === type, ms),
		/** Everything sent so far has been handled once the pong is back. */
		async settled() {
			const text = String(Math.random());
			socket.write(encodeEvent({ type: EVENT.PING, data: { text } }));
			await box.take((e) => e.type === EVENT.PONG && e.data.text === text);
		},
	};
}

export async function startSatellite(options = {}) {
	const satellite = new WyomingSatellite({ name: 'Kitchen display', description: 'A face', version: '1.0.0', ...options });
	const { port } = await satellite.listen(0, '127.0.0.1');
	cleanup(() => satellite.close());
	return { satellite, port };
}

/** A satellite with Home Assistant connected and ready. */
export async function startConnected(options) {
	const { satellite, port } = await startSatellite(options);
	const ha = await fakeHomeAssistant(port);
	ha.send({ type: EVENT.RUN_SATELLITE });
	await ha.settled();
	return { satellite, port, ha };
}

/** A WebSocket client that keeps every message from the first byte on. */
export async function openSocket(url, options) {
	const ws = new WebSocket(url, options);
	const box = inbox();
	ws.on('error', () => {});
	ws.on('message', (raw, isBinary) => box.items.push(isBinary ? { binary: raw } : JSON.parse(raw.toString('utf8'))));
	ws.closed = new Promise((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
	cleanup(() => ws.terminate());
	await once(ws, 'open');
	return Object.assign(ws, {
		inbox: box.items,
		say: (message) => ws.send(JSON.stringify(message)),
		next: (t, ms) => box.take((m) => m.t === t, ms),
	});
}

/** A WebSocket client by hand, which never answers a close or a ping. */
export async function openRaw(port, path) {
	const socket = connect(port, '127.0.0.1');
	socket.on('error', () => {});
	cleanup(() => socket.destroy());
	socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
	await once(socket, 'data');
	const frame = (opcode, payload) => {
		const { length } = payload;
		const size = length < 126 ? [0x80 | length] : [0x80 | 127, 0, 0, 0, 0, length >>> 24, (length >> 16) & 255, (length >> 8) & 255, length & 255];
		// A mask of zeros leaves the payload as it is.
		return Buffer.concat([Buffer.from([0x80 | opcode, ...size, 0, 0, 0, 0]), payload]);
	};
	return Object.assign(socket, {
		say: (message) => socket.write(frame(1, Buffer.from(JSON.stringify(message)))),
		audio: (bytes) => socket.write(frame(2, Buffer.alloc(bytes))),
	});
}

/** Send bytes that are not a WebSocket frame. */
export async function sendBrokenFrame(port, path) {
	const socket = await openRaw(port, path);
	socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
	await once(socket, 'close');
}
