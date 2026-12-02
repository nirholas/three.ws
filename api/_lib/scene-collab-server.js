// WebSocket server for Scene Studio co-editing: the y-websocket wire protocol
// (sync + awareness, MIT y-protocols) behind three.ws access rules.
//
//   GET /api/scene/collab/<room>[?k=<invite token>]   (Upgrade: websocket)
//
// Access: the room owner by session cookie, or a live invite token. A viewer's
// document writes are dropped here, on the server, whatever the client sends.
// Persistence: each room's Yjs updates are batched into scene_room_updates;
// other API instances read those rows, so two Cloud Run instances serving one
// room converge within one poll interval. Layout and rules:
// docs/scene-studio-co-editing.md.
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { getSessionUser } from './auth.js';
import * as store from './scene-collab-store.js';

export const COLLAB_PATH = '/api/scene/collab';
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const FLUSH_MS = 250;
const POLL_MS = 1000;
const COMPACT_AT = 200;
const MAX_MESSAGE = 64 * 1024 * 1024;
const INSTANCE = randomUUID();

/** @type {Map<string, Promise<Room>>} */
const rooms = new Map();

class Room {
	constructor(id) {
		this.id = id;
		this.doc = new Y.Doc();
		this.awareness = new awarenessProtocol.Awareness(this.doc);
		this.awareness.setLocalState(null);
		/** @type {Map<import('ws').WebSocket, {role: string, clientIds: Set<number>}>} */
		this.conns = new Map();
		this.pending = [];
		this.lastId = 0;
		this.logged = 0;
		this.flushTimer = null;
		this.pollTimer = null;
		this.closing = false;

		this.doc.on('update', (update, origin) => {
			this.broadcast(encodeSync((enc) => syncProtocol.writeUpdate(enc, update)), origin);
			if (origin !== 'db') {
				this.pending.push(update);
				this.scheduleFlush();
			}
		});
		this.awareness.on('update', ({ added, updated, removed }, origin) => {
			const changed = added.concat(updated, removed);
			if (origin && this.conns.has(origin)) {
				const ids = this.conns.get(origin).clientIds;
				added.forEach((c) => ids.add(c));
				removed.forEach((c) => ids.delete(c));
			}
			const enc = encoding.createEncoder();
			encoding.writeVarUint(enc, MSG_AWARENESS);
			encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
			this.broadcast(encoding.toUint8Array(enc), null);
		});
	}

	async load() {
		const { updates, lastId, pending } = await store.loadState(this.id);
		if (updates.length) Y.applyUpdate(this.doc, Y.mergeUpdates(updates), 'db');
		this.lastId = lastId;
		this.logged = pending;
		this.pollTimer = setInterval(() => this.poll().catch(logError), POLL_MS);
		this.pollTimer.unref?.();
	}

	broadcast(message, except) {
		for (const ws of this.conns.keys()) {
			if (ws !== except && ws.readyState === 1) ws.send(message, (err) => err && ws.terminate());
		}
	}

	scheduleFlush() {
		if (this.flushTimer) return;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = null;
			this.flush().catch(logError);
		}, FLUSH_MS);
	}

	async flush() {
		if (!this.pending.length) return;
		const batch = this.pending;
		this.pending = [];
		try {
			const id = await store.appendUpdate({ roomId: this.id, update: Y.mergeUpdates(batch), instance: INSTANCE });
			this.logged += 1;
			if (id > this.lastId) this.lastId = id;
			if (this.logged >= COMPACT_AT) {
				this.logged = 0;
				await store.compact(this.id);
			}
		} catch (err) {
			// Keep the unsaved updates so the next flush retries them.
			this.pending = batch.concat(this.pending);
			throw err;
		}
	}

	async poll() {
		const { updates, lastId } = await store.readUpdatesAfter({ roomId: this.id, afterId: this.lastId, instance: INSTANCE });
		this.lastId = Math.max(this.lastId, lastId);
		if (updates.length) Y.applyUpdate(this.doc, Y.mergeUpdates(updates), 'db');
	}

	async close() {
		this.closing = true;
		clearInterval(this.pollTimer);
		clearTimeout(this.flushTimer);
		await this.flush().catch(logError);
		await store.compact(this.id).catch(logError);
		this.awareness.destroy();
		this.doc.destroy();
	}
}

function encodeSync(write) {
	const enc = encoding.createEncoder();
	encoding.writeVarUint(enc, MSG_SYNC);
	write(enc);
	return encoding.toUint8Array(enc);
}

function logError(err) {
	console.error('[scene-collab]', err?.message || err);
}

function openRoom(id) {
	let p = rooms.get(id);
	if (!p) {
		const room = new Room(id);
		p = room.load().then(() => room);
		rooms.set(id, p);
		p.catch(() => rooms.delete(id));
	}
	return p;
}

function handleMessage(room, ws, conn, data) {
	const dec = decoding.createDecoder(data);
	const type = decoding.readVarUint(dec);
	if (type === MSG_SYNC) {
		// Peek the sync sub-type: 0 = step1 (a state request, safe), 1 = step2 and
		// 2 = update (writes). A viewer may ask for state but never write it.
		const peek = decoding.createDecoder(data);
		decoding.readVarUint(peek);
		const subtype = decoding.readVarUint(peek);
		if (conn.role === 'viewer' && subtype !== 0) return;
		const enc = encoding.createEncoder();
		encoding.writeVarUint(enc, MSG_SYNC);
		syncProtocol.readSyncMessage(dec, enc, room.doc, ws);
		if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
	} else if (type === MSG_AWARENESS) {
		awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(dec), ws);
	}
}

function reject(socket, status, reason) {
	socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	socket.destroy();
}

function originAllowed(req) {
	const origin = req.headers.origin;
	if (!origin) return true;
	let host;
	try {
		host = new URL(origin).host;
	} catch {
		return false;
	}
	const allowed = new Set([req.headers.host, req.headers['x-forwarded-host']].filter(Boolean));
	for (const h of String(process.env.SCENE_COLLAB_ORIGINS || '').split(',')) if (h.trim()) allowed.add(h.trim());
	if (allowed.has(host)) return true;
	return process.env.NODE_ENV !== 'production' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
}

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });

async function onUpgrade(req, socket, head) {
	let access;
	let room;
	try {
		const url = new URL(req.url, 'http://x');
		if (!originAllowed(req)) return reject(socket, 403, 'Forbidden');
		// y-websocket's client dials <serverUrl>/<room>; a plain ?room= works too.
		const roomId = decodeURIComponent(url.pathname.slice(COLLAB_PATH.length + 1)) || url.searchParams.get('room') || '';
		if (!store.isRoomId(roomId)) return reject(socket, 400, 'Bad Request');
		const user = await getSessionUser(req, null).catch(() => null);
		access = await store.resolveAccess({ roomId, userId: user?.id, token: url.searchParams.get('k') });
		if (!access) return reject(socket, 403, 'Forbidden');
		room = await openRoom(roomId);
	} catch (err) {
		logError(err);
		return reject(socket, 503, 'Service Unavailable');
	}
	wss.handleUpgrade(req, socket, head, (ws) => attach(ws, room, access.role));
}

function attach(ws, room, role) {
	ws.binaryType = 'arraybuffer';
	const conn = { role, clientIds: new Set() };
	room.conns.set(ws, conn);

	ws.send(encodeSync((enc) => syncProtocol.writeSyncStep1(enc, room.doc)));
	const states = room.awareness.getStates();
	if (states.size) {
		const enc = encoding.createEncoder();
		encoding.writeVarUint(enc, MSG_AWARENESS);
		encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
		ws.send(encoding.toUint8Array(enc));
	}

	let alive = true;
	ws.on('pong', () => (alive = true));
	const ping = setInterval(() => {
		if (!alive) return ws.terminate();
		alive = false;
		ws.ping();
	}, 25_000);
	ping.unref?.();

	ws.on('message', (data) => {
		try {
			handleMessage(room, ws, conn, new Uint8Array(data));
		} catch (err) {
			logError(err);
		}
	});
	ws.on('close', () => {
		clearInterval(ping);
		room.conns.delete(ws);
		awarenessProtocol.removeAwarenessStates(room.awareness, [...conn.clientIds], null);
		if (room.conns.size === 0) {
			// Hold the room briefly so a reload or a flaky link reuses it.
			setTimeout(() => {
				if (room.conns.size > 0 || room.closing) return;
				rooms.delete(room.id);
				room.close().catch(logError);
			}, 15_000).unref?.();
		}
	});
}

/** Attach the co-editing upgrade handler to the HTTP server. */
export function attachSceneCollab(server) {
	server.on('upgrade', (req, socket, head) => {
		const path = (req.url || '').split('?')[0];
		if (path !== COLLAB_PATH && !path.startsWith(`${COLLAB_PATH}/`)) return;
		socket.on('error', () => {});
		onUpgrade(req, socket, head).catch((err) => {
			logError(err);
			reject(socket, 500, 'Internal Server Error');
		});
	});
}

/** Flush every open room (SIGTERM drain). */
export async function flushSceneCollab() {
	const all = await Promise.allSettled([...rooms.values()]);
	await Promise.allSettled(all.filter((r) => r.status === 'fulfilled').map((r) => r.value.flush()));
}
