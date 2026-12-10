// three.ws liquidation-collector: standalone always-on Node service.
//
// Subscribes to the PUBLIC futures liquidation WebSocket streams of Binance,
// Bybit, and OKX, classifies each liquidation by USD size, keeps a rolling
// 4-hour in-memory window, and serves an aggregate REST snapshot consumed by
// `api/coin/liquidations.js` (proxy), which feeds the "liquidations pulse"
// strip on three.ws/coins.
//
// This file owns the wiring only: sockets, reconnects, lane health, and the
// HTTP surface. Message parsing and the aggregate math live in
// `src/collector.js` so they are testable without a network.
//
// This process holds long-lived WebSocket connections, so it is NOT deployable
// as a Vercel serverless function. Run it on any always-on Node host (see
// README.md) and point `LIQUIDATION_COLLECTOR_URL` at it.

import { createServer } from 'node:http';
import { WebSocket } from 'ws';

import {
	BINANCE_FORCE_ORDER_WS,
	BINANCE_SILENT_MS,
	TRACKED,
	binanceLaneVerdict,
	buildSnapshot,
	bybitTopics,
	createStore,
	parseBinanceMessage,
	parseBybitMessage,
	parseOkxMessage,
	readBybitAck,
} from './collector.js';
import { createOkxContractRegistry } from './okx-contracts.js';

const RECONNECT_MS = 5_000;
const PING_MS = 20_000;
const BINANCE_RECHECK_MS = 60 * 60 * 1000;
// Both Binance endpoints can be overridden (a regional mirror, or a local
// stand-in in the boot test); the defaults are Binance's public hosts.
const BINANCE_PING_URL = process.env.BINANCE_PING_URL || 'https://fapi.binance.com/fapi/v1/ping';
const BINANCE_STREAM_URL = process.env.BINANCE_STREAM_URL || BINANCE_FORCE_ORDER_WS;

const store = createStore();
const okxContracts = createOkxContractRegistry();

// ---------------------------------------------------------------------------
// Lane health
//
// A silently dead lane is the failure mode this service is most exposed to:
// both Bybit (a retired topic name) and Binance (a geo-restricted host) kept
// an open, quiet socket while contributing nothing. /health reports each lane
// so "connected" can never be mistaken for "delivering".
// ---------------------------------------------------------------------------

const streams = {
	Binance: { state: 'starting', events: 0, lastEventAt: null, note: '' },
	Bybit: { state: 'starting', events: 0, lastEventAt: null, note: '' },
	OKX: { state: 'starting', events: 0, lastEventAt: null, note: '' },
};

function setState(exchange, state, note = '') {
	streams[exchange].state = state;
	streams[exchange].note = note;
}

function record(exchange, entries) {
	if (entries.length === 0) return;
	for (const entry of entries) store.push(entry);
	streams[exchange].events += entries.length;
	streams[exchange].lastEventAt = Date.now();
}

/** @type {Set<WebSocket>} */
const sockets = new Set();
let shuttingDown = false;

function track(ws) {
	sockets.add(ws);
	ws.on('close', () => sockets.delete(ws));
}

// ---------------------------------------------------------------------------
// Binance: BINANCE_FORCE_ORDER_WS (the /market/ws route, see collector.js)
//
// The lane is judged by the stream it uses. Binance's REST API answers 451 to
// some hosts (ours included) whose market WebSocket still streams, so the REST
// ping never gates the connect. The socket itself is the probe:
//   - an upgrade refused with 451/403 benches the lane as `restricted`;
//   - BINANCE_SILENT_MS without a frame recycles the socket, and if that socket
//     never delivered anything, the REST ping explains why (451/403 benches it).
// A benched lane is retried hourly, so a host move lights it up with no code
// change. The decision itself is binanceLaneVerdict(), shared with the Worker.
// ---------------------------------------------------------------------------

/** Status of the Binance REST ping, or null when it is unreachable. Diagnostic only. */
async function binanceRestStatus() {
	try {
		const resp = await fetch(BINANCE_PING_URL, { signal: AbortSignal.timeout(10_000) });
		return resp.status;
	} catch {
		return null;
	}
}

function connectBinance() {
	if (shuttingDown) return;
	setState('Binance', 'connecting');
	const ws = new WebSocket(BINANCE_STREAM_URL);
	track(ws);
	let ping;
	let silence;
	let framesSeen = false;
	let wentSilent = false;
	let refusedStatus = null;

	const armSilence = () => {
		clearTimeout(silence);
		silence = setTimeout(() => {
			wentSilent = true;
			console.warn(`[Binance] no frames for ${BINANCE_SILENT_MS / 60_000} min, recycling socket`);
			ws.terminate();
		}, BINANCE_SILENT_MS);
		silence.unref?.();
	};

	ws.on('unexpected-response', (_req, res) => {
		refusedStatus = res.statusCode;
		ws.terminate();
	});

	ws.on('open', () => {
		setState('Binance', 'connected');
		console.log('[Binance] connected');
		ping = setInterval(() => ws.ping(), PING_MS);
		armSilence();
	});

	ws.on('message', (data) => {
		framesSeen = true;
		armSilence();
		record('Binance', parseBinanceMessage(data.toString(), TRACKED));
	});

	ws.on('close', async () => {
		clearInterval(ping);
		clearTimeout(silence);
		if (shuttingDown) return;
		let verdict = { restricted: false, note: '' };
		if (refusedStatus !== null) {
			verdict = binanceLaneVerdict({ upgradeStatus: refusedStatus });
		} else if (wentSilent && !framesSeen) {
			verdict = binanceLaneVerdict({ framesSeen, restStatus: await binanceRestStatus() });
		}
		if (shuttingDown) return;
		if (verdict.restricted) {
			setState('Binance', 'restricted', verdict.note);
			console.warn(`[Binance] lane benched for an hour: ${verdict.note}`);
			setTimeout(connectBinance, BINANCE_RECHECK_MS).unref?.();
			return;
		}
		const note = refusedStatus !== null ? `stream upgrade answered HTTP ${refusedStatus}` : '';
		setState('Binance', 'reconnecting', note);
		console.log(`[Binance] disconnected, reconnecting in ${RECONNECT_MS / 1000}s`);
		setTimeout(connectBinance, RECONNECT_MS).unref?.();
	});

	ws.on('error', (err) => {
		setState('Binance', 'error', err.message);
		console.error('[Binance] error', err.message);
		ws.terminate();
	});
}

// ---------------------------------------------------------------------------
// Bybit: wss://stream.bybit.com/v5/public/linear
//
// One subscribe frame per topic, each tagged with a req_id, so a single
// unlisted instrument cannot reject the whole batch and every ack is
// attributable. The retired `liquidation.{SYMBOL}` topic answered
// "handler not found" for years while the lane looked healthy; failed acks
// are now logged and surfaced on /health.
// ---------------------------------------------------------------------------

function connectBybit() {
	setState('Bybit', 'connecting');
	const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
	track(ws);
	let ping;
	const rejected = [];

	ws.on('open', () => {
		setState('Bybit', 'connected');
		console.log('[Bybit] connected');
		for (const topic of bybitTopics(TRACKED)) {
			ws.send(JSON.stringify({ op: 'subscribe', req_id: topic, args: [topic] }));
		}
		ping = setInterval(() => ws.send(JSON.stringify({ op: 'ping' })), PING_MS);
	});

	ws.on('message', (data) => {
		const raw = data.toString();
		const ack = readBybitAck(raw);
		if (ack) {
			if (ack.op === 'subscribe' && !ack.ok) {
				rejected.push(ack.topic || ack.message);
				setState('Bybit', 'degraded', `rejected topics: ${rejected.join(', ')}`);
				console.error(`[Bybit] subscribe rejected for ${ack.topic}: ${ack.message}`);
			}
			return;
		}
		record('Bybit', parseBybitMessage(raw, TRACKED));
	});

	ws.on('close', () => {
		clearInterval(ping);
		if (shuttingDown) return;
		setState('Bybit', 'reconnecting');
		console.log('[Bybit] disconnected, reconnecting in 5s');
		setTimeout(connectBybit, RECONNECT_MS).unref?.();
	});

	ws.on('error', (err) => {
		setState('Bybit', 'error', err.message);
		console.error('[Bybit] error', err.message);
		ws.terminate();
	});
}

// ---------------------------------------------------------------------------
// OKX: wss://ws.okx.com:8443/ws/v5/public, channel liquidation-orders
// (all SWAP instruments, real-time). Sizes are converted from contracts to
// base units via the instrument registry.
// ---------------------------------------------------------------------------

function connectOKX() {
	setState('OKX', 'connecting');
	const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
	track(ws);
	let ping;

	ws.on('open', () => {
		setState('OKX', 'connected');
		console.log('[OKX] connected');
		ws.send(
			JSON.stringify({
				op: 'subscribe',
				args: [{ channel: 'liquidation-orders', instType: 'SWAP' }],
			}),
		);
		ping = setInterval(() => ws.send('ping'), PING_MS);
	});

	ws.on('message', (data) => {
		record('OKX', parseOkxMessage(data.toString(), okxContracts, TRACKED));
	});

	ws.on('close', () => {
		clearInterval(ping);
		if (shuttingDown) return;
		setState('OKX', 'reconnecting');
		console.log('[OKX] disconnected, reconnecting in 5s');
		setTimeout(connectOKX, RECONNECT_MS).unref?.();
	});

	ws.on('error', (err) => {
		setState('OKX', 'error', err.message);
		console.error('[OKX] error', err.message);
		ws.terminate();
	});
}

// ---------------------------------------------------------------------------
// REST API (consumed by api/coin/liquidations.js)
// ---------------------------------------------------------------------------

function sendJson(res, status, body) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': Buffer.byteLength(payload),
		'access-control-allow-origin': '*',
	});
	res.end(payload);
}

const server = createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://localhost');

	if (req.method === 'OPTIONS') {
		res.writeHead(204, {
			'access-control-allow-origin': '*',
			'access-control-allow-methods': 'GET, OPTIONS',
		});
		res.end();
		return;
	}

	if (req.method !== 'GET') {
		sendJson(res, 405, { error: 'method_not_allowed' });
		return;
	}

	if (url.pathname === '/health') {
		sendJson(res, 200, {
			ok: true,
			cached: store.size,
			uptime: process.uptime(),
			okxContracts: okxContracts.size,
			streams,
		});
		return;
	}

	if (url.pathname === '/liquidations') {
		sendJson(res, 200, buildSnapshot(store.entries));
		return;
	}

	sendJson(res, 404, { error: 'not_found' });
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function shutdown(signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	console.log(`[collector] ${signal} received, closing streams`);
	okxContracts.stop();
	for (const ws of sockets) ws.close();
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(0), 5_000).unref?.();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await okxContracts.refresh();
okxContracts.start();

connectBinance();
connectBybit();
connectOKX();

const port = parseInt(process.env.PORT ?? '3033', 10);
server.listen(port, () => {
	console.log(`liquidation-collector listening on :${port}`);
});
