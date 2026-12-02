// The twin dial-out relay, platform side.
//
// A plant network that cannot accept inbound connections runs the relay agent
// (scripts/twin-relay-agent.mjs). The agent dials OUT to
//
//   GET /api/twin-relay/<twinId>   (Upgrade: websocket, Authorization: Bearer <token>)
//
// and this module turns that one socket into a loopback TCP listener on the
// platform. The OPC UA adapter connects to 127.0.0.1:<that port> exactly as it
// would to the plant, and every byte is carried back through the agent to the
// plant server. The platform never dials anything for a relayed twin, so the
// SSRF guard has nothing to relax; the agent, not the platform, decides what it
// dials, so a stolen token cannot be used to scan the plant network.
//
// Tokens: minted once for the owner, stored only as a sha256 hash, compared in
// constant time. Revoking a twin or minting a new token drops the live session.
//
// One session lives in one server process. Cloud Run may route the agent and
// the browser to different instances; an instance without the session answers
// "relay is not connected here" and the agent's reconnect plus session affinity
// on the service (an owner setting) make that rare. docs/industrial-twin.md.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import { WebSocketServer } from 'ws';
import { TWIN_ERR, TwinError } from './adapter.js';
import { decodeFrame, encodeFrame, FRAME, MAX_FRAME } from './relay-protocol.js';

export const RELAY_PATH = '/api/twin-relay';
const PING_MS = 25_000;
const UUID = /^[0-9a-f-]{36}$/i;

/** @type {Map<string, { ws: import('ws').WebSocket, server: net.Server, port: number, conns: Map<number, net.Socket>, since: number }>} */
const sessions = new Map();

export function newRelayToken() {
	return `twr_${randomBytes(32).toString('base64url')}`;
}

export function hashRelayToken(token) {
	return createHash('sha256').update(String(token)).digest('hex');
}

function tokenMatches(token, hash) {
	if (!token || !hash) return false;
	const a = Buffer.from(hashRelayToken(token), 'hex');
	const b = Buffer.from(String(hash), 'hex');
	return a.length === b.length && timingSafeEqual(a, b);
}

/** The loopback endpoint of this twin's live relay session, or throws a coded error. */
export function relayEndpoint(twinId) {
	const s = sessions.get(twinId);
	if (!s) throw new TwinError(TWIN_ERR.CONNECT_FAILED, 'The plant relay is not connected to this server. Start the relay agent on the plant network; if it is running, it reconnects within seconds.');
	return { host: '127.0.0.1', port: s.port };
}

export function relayStatus(twinId) {
	const s = sessions.get(twinId);
	return { connected: Boolean(s), since: s?.since ?? null };
}

export function dropRelay(twinId) {
	const s = sessions.get(twinId);
	if (!s) return;
	sessions.delete(twinId);
	for (const c of s.conns.values()) c.destroy();
	s.server.close();
	try {
		s.ws.close(1000, 'relay replaced or revoked');
	} catch {
		s.ws.terminate();
	}
}

function openSession(twinId, ws) {
	dropRelay(twinId);
	const conns = new Map();
	let nextId = 1;
	const server = net.createServer((socket) => {
		const id = nextId++;
		conns.set(id, socket);
		ws.send(encodeFrame(FRAME.OPEN, id));
		socket.on('data', (chunk) => {
			for (let i = 0; i < chunk.length; i += MAX_FRAME - 16) ws.send(encodeFrame(FRAME.DATA, id, chunk.subarray(i, i + MAX_FRAME - 16)));
		});
		socket.on('close', () => {
			if (conns.delete(id) && ws.readyState === ws.OPEN) ws.send(encodeFrame(FRAME.CLOSE, id));
		});
		socket.on('error', () => {});
	});
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const session = { ws, server, port: server.address().port, conns, since: Date.now() };
			sessions.set(twinId, session);
			ws.on('message', (data) => {
				const f = decodeFrame(data);
				if (!f) return;
				const sock = conns.get(f.conn);
				if (!sock) return;
				if (f.type === FRAME.DATA) sock.write(f.payload);
				else if (f.type === FRAME.CLOSE) sock.end();
			});
			const finish = () => {
				if (sessions.get(twinId) === session) dropRelay(twinId);
			};
			ws.on('close', finish);
			ws.on('error', finish);
			resolve(session);
		});
	});
}

function refuse(socket, code, text) {
	socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	socket.destroy();
}

/**
 * @param {import('node:http').Server} server
 * @param {(twinId: string) => Promise<string|null>} hashOf the stored token hash for a live twin, or null
 */
export function attachTwinRelay(server, hashOf) {
	const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME + 16 });
	server.on('upgrade', (req, socket, head) => {
		const path = (req.url || '').split('?')[0];
		if (!path.startsWith(`${RELAY_PATH}/`)) return;
		socket.on('error', () => {});
		const twinId = path.slice(RELAY_PATH.length + 1).replace(/\/$/, '');
		const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
		if (!UUID.test(twinId) || !token) return refuse(socket, 401, 'Unauthorized');
		hashOf(twinId)
			.then((hash) => {
				if (!tokenMatches(token, hash)) return refuse(socket, 401, 'Unauthorized');
				wss.handleUpgrade(req, socket, head, async (ws) => {
					let alive = true;
					ws.on('pong', () => (alive = true));
					const ping = setInterval(() => {
						if (!alive) return ws.terminate();
						alive = false;
						ws.ping();
					}, PING_MS);
					ping.unref?.();
					ws.on('close', () => clearInterval(ping));
					try {
						await openSession(twinId, ws);
					} catch {
						ws.close(1011, 'relay listener failed');
					}
				});
			})
			.catch(() => refuse(socket, 500, 'Internal Server Error'));
	});
}

export function closeAllRelays() {
	for (const id of [...sessions.keys()]) dropRelay(id);
}
