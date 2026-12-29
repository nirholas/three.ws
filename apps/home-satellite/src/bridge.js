/**
 * The bridge between one Wyoming session and the browsers watching it.
 *
 *   `attachViewer`        binds one viewer socket to the satellite.
 *   `createViewerServer`  does that for browsers on the local network.
 *   `createHub`           joins satellites to browsers elsewhere.
 *   `createHubLink`       dials out from the satellite to a hub.
 *
 * The hub exists because an https page may not open `ws://192.168.x.x`, so the
 * satellite dials out and no port is opened at home. The satellite treats the
 * hub link as one more viewer, and nothing in the voice path waits for it.
 */

import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

import { DOWN, UP, STATE, readViewerMessage } from './session.js';
import { ROLE, verifyToken } from './token.js';
import { WYOMING_VERSION } from './protocol.js';

/** Close codes. 4000+ is the application range. */
export const CLOSE = Object.freeze({
	UNAUTHORIZED: 4401,
	REPLACED: 4409,
	PROTOCOL: 4400,
	FULL: 4429,
	GOING_AWAY: 1001,
});

/** 16 kHz mono 16-bit is 32 kB/s. This leaves room for bursts and stops an upload. */
const MAX_MIC_BYTES_PER_SECOND = 200_000;

/** Largest message a viewer may send, and the largest a satellite may send (one Wyoming payload). */
const MAX_VIEWER_MESSAGE = 200_000;
const MAX_SATELLITE_MESSAGE = 4 * 1024 * 1024;

/** Viewers per satellite. */
const MAX_VIEWERS = 32;

/** Unsent bytes allowed per socket (over six minutes of speech) before it is dropped. */
const MAX_PENDING_BYTES = 16 * 1024 * 1024;

/** Time a socket gets to finish its close handshake at shutdown. */
const CLOSE_GRACE_MS = 1_000;

/** Time the hub gets to answer the dial. */
const HUB_HANDSHAKE_MS = 10_000;

/**
 * How long a hub link must stay open before the next dial is quick again. More
 * than the longest delay, so that two satellites with the same identity, which
 * replace each other, slow down too.
 */
const HUB_STABLE_MS = 60_000;

/** How often every socket is asked whether it is still there. */
const PING_MS = 30_000;

/** The hub's message to a satellite that asked for it: how many viewers its room has. */
const VIEWERS = 'viewers';

/** A close reason may hold 123 bytes, and `ws` throws on more. */
const closeReason = (text) => Buffer.from(String(text)).subarray(0, 120).toString('utf8').replace(/\uFFFD$/, '');

/** Counts bytes in one-second windows. Returns false once a window is over the limit. */
function micMeter(limit) {
	let start = 0;
	let used = 0;
	return (bytes) => {
		const now = Date.now();
		if (now - start >= 1000) {
			start = now;
			used = 0;
		}
		used += bytes;
		return used <= limit;
	};
}

/** Send, unless the socket is gone. A peer that stopped reading is dropped, not buffered forever. */
function sendTo(socket, data, options) {
	if (socket.readyState !== WebSocket.OPEN) return;
	if (socket.bufferedAmount > MAX_PENDING_BYTES) {
		socket.terminate();
		return;
	}
	socket.send(data, options);
}

/**
 * Drop a socket that did not answer the last ping. A tablet that lost its Wi-Fi
 * sends no close, and would hold the microphone until TCP gives up.
 */
function keepAlive(socket, everyMs) {
	let alive = true;
	const heard = () => { alive = true; };
	socket.on('pong', heard);
	socket.on('message', heard);
	const timer = setInterval(() => {
		if (!alive) {
			socket.terminate();
			return;
		}
		alive = false;
		socket.ping();
	}, everyMs);
	timer.unref();
	socket.on('close', () => clearInterval(timer));
}

/**
 * Finish the upgrade. Every WebSocket gets an error listener here, because `ws`
 * emits `error` for a malformed frame and an unhandled one ends the process.
 */
function upgrade(wss, req, socket, head, onLog, then) {
	wss.handleUpgrade(req, socket, head, (ws) => {
		ws.on('error', (err) => onLog({ level: 'warn', event: 'socket.error', message: err.message }));
		then(ws);
	});
}

function listenOn(http, port, host) {
	return new Promise((resolve, reject) => {
		http.on('error', reject);
		http.listen(port, host, () => {
			http.off('error', reject);
			resolve(http.address());
		});
	});
}

/** Close every socket, politely first. */
async function closeAll(http, servers) {
	const sockets = servers.flatMap((wss) => [...wss.clients]);
	for (const ws of sockets) ws.close(CLOSE.GOING_AWAY, 'shutting down');
	const timer = setTimeout(() => {
		for (const ws of sockets) ws.terminate();
		http.closeAllConnections();
	}, CLOSE_GRACE_MS);
	await Promise.all(servers.map((wss) => new Promise((resolve) => wss.close(resolve))));
	await new Promise((resolve) => http.close(resolve));
	clearTimeout(timer);
}

/**
 * Bind a viewer socket to a satellite session.
 *
 * @param {import('./satellite.js').WyomingSatellite} satellite
 * @param {import('ws').WebSocket} socket
 * @param {object} options
 * @param {object} options.identity     `{ name, agent, version }` for the hello.
 * @param {number} [options.viewers=1]  Viewer count for the hello.
 * @param {(count: number) => void} [options.onViewers]  Set on a hub link only.
 * @param {(entry: object) => void} [options.onLog]
 * @returns {{ detach: () => void }}
 */
export function attachViewer(satellite, socket, { identity, viewers = 1, onViewers = null, onLog = () => {} } = {}) {
	let detached = false;
	// The hub has already limited its viewers, so its link gets slack for the two clocks differing.
	const micAllowed = micMeter(onViewers ? 3 * MAX_MIC_BYTES_PER_SECOND : MAX_MIC_BYTES_PER_SECOND);

	const send = (message) => {
		if (!detached) sendTo(socket, JSON.stringify(message));
	};
	// One house has one microphone. Whoever opens it holds it until they close it or leave.
	const holdsMic = () => satellite.micOpen && satellite.micHolder === socket;
	// A hub that sends counts also wants to know when its viewer does not hold the microphone after all.
	let hubCounts = false;
	const releaseAtHub = () => {
		if (hubCounts) send({ t: UP.MIC_STOP });
	};
	const breakOff = (reason) => {
		socket.close(CLOSE.PROTOCOL, reason);
		// Now, because a client may take 30 seconds to answer the close, or not answer at all.
		detach();
	};

	send({
		t: DOWN.HELLO,
		satellite: {
			name: identity?.name || satellite.name,
			agent: identity?.agent || null,
			version: identity?.version || satellite.version,
			wyoming: WYOMING_VERSION,
		},
		state: satellite.state,
		viewers,
	});

	const onState = ({ state, detail }) => send({ t: DOWN.STATE, state, detail });
	const onWake = ({ name }) => send({ t: DOWN.WAKE, name });
	const onVoice = ({ speaking }) => send({ t: DOWN.VOICE, speaking });
	const onTranscript = ({ text, final }) => send({ t: DOWN.TRANSCRIPT, text, final });
	const onSpeech = ({ text }) => send({ t: DOWN.SPEECH, text });
	// A viewer that joins during an answer does not know its format, so it gets the next one.
	let hearing = false;
	const onAudioStart = (format) => {
		hearing = true;
		send({ t: DOWN.AUDIO_START, ...format });
	};
	const onAudioStop = () => {
		if (hearing) send({ t: DOWN.AUDIO_STOP });
		hearing = false;
	};
	const onError = ({ text, code }) => send({ t: DOWN.ERROR, text, code });
	const onAudio = ({ audio }) => {
		if (!detached && hearing) sendTo(socket, audio, { binary: true });
	};
	const onMicRevoked = ({ holder }) => {
		if (holder === socket) releaseAtHub();
	};
	const onHaDisconnected = () => send({ t: DOWN.STATE, state: STATE.DISCONNECTED, detail: 'Home Assistant is not connected' });

	satellite.on('state', onState);
	satellite.on('wake', onWake);
	satellite.on('voice', onVoice);
	satellite.on('transcript', onTranscript);
	satellite.on('speech', onSpeech);
	satellite.on('audio-start', onAudioStart);
	satellite.on('audio', onAudio);
	satellite.on('audio-stop', onAudioStop);
	satellite.on('pipeline-error', onError);
	satellite.on('ha-disconnected', onHaDisconnected);
	satellite.on('mic-revoked', onMicRevoked);

	socket.on('message', (raw, isBinary) => {
		// `ws` still delivers messages while a close is under way.
		if (detached || socket.readyState !== WebSocket.OPEN) return;
		if (isBinary) {
			if (!micAllowed(raw.length)) {
				onLog({ level: 'warn', event: 'viewer.mic_flood' });
				breakOff('microphone rate');
				return;
			}
			if (holdsMic()) satellite.pushMic(raw);
			return;
		}
		let parsed;
		try {
			parsed = JSON.parse(raw.toString('utf8'));
		} catch {
			breakOff('bad json');
			return;
		}
		if (onViewers && parsed?.t === VIEWERS && Number.isInteger(parsed.count) && parsed.count >= 0) {
			hubCounts = true;
			onViewers(parsed.count);
			return;
		}
		const message = readViewerMessage(parsed);
		if (!message) {
			breakOff('unknown message');
			return;
		}
		switch (message.t) {
			case UP.MIC_START:
				if (satellite.micOpen && !holdsMic()) {
					releaseAtHub();
				} else if (!satellite.startMic(message.mode, socket)) {
					send({ t: DOWN.ERROR, ...satellite.micRefusal });
					releaseAtHub();
				}
				return;
			case UP.MIC_STOP:
				if (holdsMic()) satellite.stopMic();
				return;
			case UP.PLAYED:
				satellite.reportPlayed();
				return;
			case UP.PING:
				send({ t: DOWN.PONG, at: message.at });
				return;
			default:
				return;
		}
	});

	const detach = () => {
		if (detached) return;
		detached = true;
		satellite.off('state', onState);
		satellite.off('wake', onWake);
		satellite.off('voice', onVoice);
		satellite.off('transcript', onTranscript);
		satellite.off('speech', onSpeech);
		satellite.off('audio-start', onAudioStart);
		satellite.off('audio', onAudio);
		satellite.off('audio-stop', onAudioStop);
		satellite.off('pipeline-error', onError);
		satellite.off('ha-disconnected', onHaDisconnected);
		satellite.off('mic-revoked', onMicRevoked);
		if (holdsMic()) satellite.stopMic();
	};

	socket.on('close', detach);
	socket.on('error', detach);
	return { detach };
}

/**
 * Serve viewers directly from the satellite, on the same network as the house.
 *
 * @param {object} options
 * @param {import('./satellite.js').WyomingSatellite} options.satellite
 * @param {string} options.satelliteId
 * @param {string} options.secret        Viewer-token signing key for this satellite.
 * @param {object} options.identity
 * @param {(entry: object) => void} [options.onLog]
 * @param {number} [options.pingMs]
 */
export function createViewerServer({ satellite, satelliteId = null, secret = null, identity, health = null, pairingError = null, onLog = () => {}, pingMs = PING_MS }) {
	const http = createServer((req, res) => {
		if (req.url === '/healthz' || req.url === '/') {
			const body = JSON.stringify(
				health
					? health()
					: { ok: !!secret, satellite_id: satelliteId, ...satellite.snapshot(), viewers: viewers.size },
			);
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(body);
			return;
		}
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end('{"error":"not_found"}');
	});

	const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_VIEWER_MESSAGE });
	const viewers = new Set();

	http.on('upgrade', (req, socket, head) => {
		let url;
		try {
			url = new URL(req.url, 'http://satellite.local');
		} catch {
			socket.destroy();
			return;
		}
		if (url.pathname !== '/viewer') {
			socket.destroy();
			return;
		}
		// Refusals finish the upgrade first. A browser can read a close reason; a
		// destroyed socket only looks like a network failure.
		const refuse = (code, reason) => upgrade(wss, req, socket, head, onLog, (ws) => ws.close(code, closeReason(reason)));
		if (!secret) {
			onLog({ level: 'warn', event: 'viewer.rejected', reason: 'unpaired' });
			refuse(CLOSE.UNAUTHORIZED, pairingError || 'this satellite is not paired');
			return;
		}
		const check = verifyToken(url.searchParams.get('token') || '', secret);
		if (!check.ok || check.claims.role !== ROLE.VIEWER || check.claims.sid !== satelliteId) {
			onLog({ level: 'warn', event: 'viewer.rejected', reason: check.ok ? 'wrong_room' : check.reason });
			refuse(CLOSE.UNAUTHORIZED, check.ok ? 'wrong satellite' : check.reason);
			return;
		}
		if (viewers.size >= MAX_VIEWERS) {
			onLog({ level: 'warn', event: 'viewer.rejected', reason: 'full' });
			refuse(CLOSE.FULL, 'too many viewers');
			return;
		}
		upgrade(wss, req, socket, head, onLog, (ws) => {
			viewers.add(ws);
			keepAlive(ws, pingMs);
			const bound = attachViewer(satellite, ws, { identity, viewers: viewers.size, onLog });
			ws.on('close', () => {
				viewers.delete(ws);
				bound.detach();
			});
			onLog({ level: 'info', event: 'viewer.attached', viewers: viewers.size });
		});
	});

	return {
		listen: (port, host = '0.0.0.0') => listenOn(http, port, host),
		close: () => closeAll(http, [wss]),
		get viewers() {
			return viewers.size;
		},
	};
}

/**
 * Joins each satellite to the browsers allowed to watch it.
 *
 * Membership is proved by the signature on the token each socket presents, and
 * all the hub does is move messages between sockets of the same room. It holds
 * no Home Assistant credential. Rooms live in this process, so a satellite and
 * its viewers must reach the same instance.
 */
export function createHub({ secret, onLog = () => {}, pingMs = PING_MS } = {}) {
	if (!secret) throw new Error('createHub: secret required');
	const rooms = new Map();

	const room = (sid) => {
		let r = rooms.get(sid);
		if (!r) {
			r = { sid, satellite: null, viewers: new Set(), hearing: new Set(), hello: null, state: null, micHolder: null, wantsCount: false };
			rooms.set(sid, r);
		}
		return r;
	};

	const http = createServer((req, res) => {
		if (req.url === '/healthz') {
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify({
				ok: true,
				rooms: rooms.size,
				satellites: [...rooms.values()].filter((r) => r.satellite).length,
				viewers: [...rooms.values()].reduce((n, r) => n + r.viewers.size, 0),
			}));
			return;
		}
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end('{"error":"not_found"}');
	});

	const viewerSockets = new WebSocketServer({ noServer: true, maxPayload: MAX_VIEWER_MESSAGE });
	const satelliteSockets = new WebSocketServer({ noServer: true, maxPayload: MAX_SATELLITE_MESSAGE });

	http.on('upgrade', (req, socket, head) => {
		let url;
		try {
			url = new URL(req.url, 'http://hub.local');
		} catch {
			socket.destroy();
			return;
		}
		if (url.pathname !== '/room') {
			socket.destroy();
			return;
		}
		const check = verifyToken(url.searchParams.get('token') || '', secret);
		if (!check.ok) {
			onLog({ level: 'warn', event: 'hub.rejected', reason: check.reason });
			upgrade(viewerSockets, req, socket, head, onLog, (ws) => ws.close(CLOSE.UNAUTHORIZED, check.reason));
			return;
		}
		const isSatellite = check.claims.role === ROLE.SATELLITE;
		if (!isSatellite && rooms.get(check.claims.sid)?.viewers.size >= MAX_VIEWERS) {
			onLog({ level: 'warn', event: 'hub.rejected', reason: 'full' });
			upgrade(viewerSockets, req, socket, head, onLog, (ws) => ws.close(CLOSE.FULL, 'too many viewers'));
			return;
		}
		// Only a satellite that asks is told the viewer count: an older one closes on a message it does not know.
		const wantsCount = url.searchParams.get('counts') === '1';
		upgrade(isSatellite ? satelliteSockets : viewerSockets, req, socket, head, onLog, (ws) => join(ws, check.claims, wantsCount));
	});

	function sendCount(r) {
		if (r.satellite && r.wantsCount) sendTo(r.satellite, JSON.stringify({ t: VIEWERS, count: r.viewers.size }));
	}

	function join(ws, claims, wantsCount) {
		keepAlive(ws, pingMs);
		const r = room(claims.sid);
		if (claims.role === ROLE.SATELLITE) {
			if (r.satellite && r.satellite.readyState === WebSocket.OPEN) {
				// It reconnected before the hub noticed the old socket died.
				r.satellite.close(CLOSE.REPLACED, 'replaced by a newer connection');
			}
			r.satellite = ws;
			r.wantsCount = wantsCount;
			r.micHolder = null;
			r.hearing.clear();
			sendCount(r);
			onLog({ level: 'info', event: 'hub.satellite_joined', sid: claims.sid, viewers: r.viewers.size });
			ws.on('message', (raw, isBinary) => {
				if (r.satellite !== ws) return;
				const to = isBinary ? r.hearing : readDownstream(r, raw);
				for (const viewer of to) sendTo(viewer, raw, { binary: isBinary });
			});
			ws.on('close', () => {
				if (r.satellite !== ws) return;
				r.satellite = null;
				r.hello = null;
				r.state = null;
				r.micHolder = null;
				const gone = JSON.stringify({ t: DOWN.STATE, state: STATE.DISCONNECTED, detail: 'The satellite went offline' });
				for (const viewer of r.viewers) sendTo(viewer, gone);
				onLog({ level: 'info', event: 'hub.satellite_left', sid: claims.sid });
				if (!r.viewers.size) rooms.delete(claims.sid);
			});
			return;
		}

		r.viewers.add(ws);
		sendCount(r);
		onLog({ level: 'info', event: 'hub.viewer_joined', sid: claims.sid, viewers: r.viewers.size });
		// Replay what a late viewer missed. The next state change can be hours away.
		if (r.hello) ws.send(r.hello);
		if (r.state) ws.send(r.state);
		if (!r.satellite) ws.send(JSON.stringify({ t: DOWN.STATE, state: STATE.DISCONNECTED, detail: 'The satellite is offline' }));

		const releaseMic = () => {
			if (r.micHolder !== ws) return;
			r.micHolder = null;
			if (r.satellite) sendTo(r.satellite, JSON.stringify({ t: UP.MIC_STOP }));
		};
		const breakOff = (reason) => {
			ws.close(CLOSE.PROTOCOL, reason);
			releaseMic();
		};

		const micAllowed = micMeter(MAX_MIC_BYTES_PER_SECOND);
		ws.on('message', (raw, isBinary) => {
			if (ws.readyState !== WebSocket.OPEN) return;
			if (isBinary && !micAllowed(raw.length)) {
				onLog({ level: 'warn', event: 'hub.mic_flood', sid: claims.sid });
				breakOff('microphone rate');
				return;
			}
			if (!r.satellite || r.satellite.readyState !== WebSocket.OPEN) return;
			// One microphone at a time, as on the local network.
			if (isBinary) {
				if (r.micHolder !== ws) return;
				sendTo(r.satellite, raw, { binary: true });
				return;
			}
			let parsed;
			try {
				parsed = JSON.parse(raw.toString('utf8'));
			} catch {
				breakOff('bad json');
				return;
			}
			const message = readViewerMessage(parsed);
			if (!message) {
				breakOff('unknown message');
				return;
			}
			if (message.t === UP.MIC_START) {
				if (r.micHolder && r.micHolder !== ws && r.micHolder.readyState === WebSocket.OPEN) return;
				r.micHolder = ws;
			}
			if (message.t === UP.MIC_STOP) {
				if (r.micHolder !== ws) return;
				r.micHolder = null;
			}
			sendTo(r.satellite, JSON.stringify(message));
		});

		ws.on('close', () => {
			r.viewers.delete(ws);
			r.hearing.delete(ws);
			releaseMic();
			sendCount(r);
			onLog({ level: 'info', event: 'hub.viewer_left', sid: claims.sid, viewers: r.viewers.size });
			if (!r.viewers.size && !r.satellite) rooms.delete(claims.sid);
		});
	}

	/** Note what a text message from the satellite changes. Returns the viewers it is for. */
	function readDownstream(r, raw) {
		const text = raw.toString('utf8');
		let parsed;
		try {
			parsed = JSON.parse(text);
		} catch {
			return r.viewers;
		}
		if (parsed?.t === DOWN.HELLO) r.hello = text;
		else if (parsed?.t === DOWN.STATE) r.state = text;
		else if (parsed?.t === DOWN.AUDIO_START) r.hearing = new Set(r.viewers);
		else if (parsed?.t === DOWN.AUDIO_STOP) {
			const heard = r.hearing;
			r.hearing = new Set();
			return heard;
		} else if (parsed?.t === UP.MIC_STOP) {
			// The satellite refused the microphone or closed it, for example because Home Assistant left.
			r.micHolder = null;
			return [];
		}
		return r.viewers;
	}

	return {
		listen: (port, host = '0.0.0.0') => listenOn(http, port, host),
		close: () => closeAll(http, [viewerSockets, satelliteSockets]),
		stats: () => ({
			rooms: rooms.size,
			satellites: [...rooms.values()].filter((r) => r.satellite).length,
			viewers: [...rooms.values()].reduce((n, r) => n + r.viewers.size, 0),
		}),
	};
}

/**
 * Dial out to a hub and present that socket to the satellite as one viewer.
 *
 * Reconnects with a bounded, jittered backoff, so satellites do not all return
 * at the same moment after a hub restart.
 */
export function createHubLink({ satellite, url, token, identity, onLog = () => {}, pingMs = PING_MS }) {
	let socket = null;
	let bound = null;
	let stopped = false;
	let attempt = 0;
	let timer = null;
	let stable = null;
	/** Viewers behind the hub, or null when the hub does not say. */
	let count = null;

	const connect = () => {
		if (stopped) return;
		try {
			const target = `${url}${url.includes('?') ? '&' : '?'}counts=1&token=${encodeURIComponent(token())}`;
			socket = new WebSocket(target, { handshakeTimeout: HUB_HANDSHAKE_MS, maxPayload: MAX_VIEWER_MESSAGE });
		} catch {
			// Not the error text: it quotes the address, and the token is in it.
			onLog({ level: 'error', event: 'hub.bad_url' });
			return;
		}

		socket.on('open', () => {
			// Not at once: a hub that refuses the token opens the socket first and then closes it.
			stable = setTimeout(() => { attempt = 0; }, HUB_STABLE_MS);
			stable.unref();
			keepAlive(socket, pingMs);
			count = null;
			bound = attachViewer(satellite, socket, { identity, onViewers: (n) => { count = n; }, onLog });
			onLog({ level: 'info', event: 'hub.link_open' });
		});
		socket.on('close', (code, reason) => {
			clearTimeout(stable);
			bound?.detach();
			bound = null;
			socket = null;
			count = null;
			onLog({ level: 'warn', event: 'hub.link_closed', code, reason: reason?.toString() });
			schedule();
		});
		socket.on('error', (err) => {
			onLog({ level: 'warn', event: 'hub.link_error', message: err.message });
		});
	};

	const schedule = () => {
		if (stopped) return;
		attempt += 1;
		const base = Math.min(30_000, 500 * 2 ** Math.min(attempt, 6));
		const delay = Math.round(base * (0.5 + Math.random() / 2));
		timer = setTimeout(connect, delay);
		timer.unref?.();
	};

	connect();

	return {
		close: () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			clearTimeout(stable);
			bound?.detach();
			socket?.close(CLOSE.GOING_AWAY, 'shutting down');
		},
		get connected() {
			return socket?.readyState === WebSocket.OPEN;
		},
		/** Viewers watching through the hub. One is assumed when the hub does not say. */
		get viewers() {
			return socket?.readyState === WebSocket.OPEN ? (count ?? 1) : 0;
		},
	};
}
