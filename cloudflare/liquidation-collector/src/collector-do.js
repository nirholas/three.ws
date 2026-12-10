// LiquidationCollector Durable Object: the Cloudflare home of
// services/liquidation-collector.
//
// One instance holds the three outbound exchange WebSockets (Binance, Bybit,
// OKX), the rolling 4-hour window, and per-lane health. The parsing, sizing
// and aggregate math are imported from the Node service's own modules
// (services/liquidation-collector/src/collector.js and okx-contracts.js), so
// the numbers this serves are computed by exactly the same code.
//
// Lifecycle (see README.md for the doc references):
// - Outbound WebSockets keep a Durable Object from being evicted only for up
//   to 15 minutes per operation, and an idle object is evicted after
//   70-140 s without an incoming event. A 30 s alarm chain (src/schedule.js
//   TICK_MS) is the keep-alive: every tick is an event, so the object stays
//   resident 24/7 even if every exchange goes quiet.
// - The alarm is also the reconnect engine: a dropped lane schedules an
//   earlier alarm (5 s backoff), and the tick reconnects it.
// - The object is reset on deploys and Cloudflare runtime updates. The window
//   is persisted to SQLite (src/window-store.js, written at most 5 s after
//   each liquidation arrives) and reloaded in the
//   constructor, and alarms survive resets, so the next tick reconnects.
//   The Worker's cron trigger also pings the object every 5 minutes as a
//   second, independent way back up.

import { DurableObject } from 'cloudflare:workers';

import {
	BINANCE_FORCE_ORDER_WS,
	MAX_AGE_MS,
	TRACKED,
	binanceLaneVerdict,
	buildSnapshot,
	bybitTopics,
	createStore,
	parseBinanceMessage,
	parseBybitMessage,
	parseOkxMessage,
	readBybitAck,
} from '../../../services/liquidation-collector/src/collector.js';
import { createOkxContractRegistry } from '../../../services/liquidation-collector/src/okx-contracts.js';

import {
	BINANCE_RECHECK_MS,
	CONNECT_TIMEOUT_MS,
	FLUSH_DEBOUNCE_MS,
	OKX_CONTRACTS_REFRESH_MS,
	PING_MS,
	RECONNECT_MS,
	isStale,
	nextAlarmAt,
} from './schedule.js';
import { createWindowStore } from './window-store.js';

const BINANCE_PING_URL = 'https://fapi.binance.com/fapi/v1/ping';

// Workers open client WebSockets with a fetch() carrying `Upgrade: websocket`,
// addressed with the https:// form of the endpoint. Port 8443 is on the list
// of ports Workers may fetch.
const ENDPOINTS = {
	Binance: BINANCE_FORCE_ORDER_WS.replace(/^wss:/, 'https:'),
	Bybit: 'https://stream.bybit.com/v5/public/linear',
	OKX: 'https://ws.okx.com:8443/ws/v5/public',
};

const EXCHANGES = /** @type {const} */ (['Binance', 'Bybit', 'OKX']);

function newLane() {
	return {
		/** @type {WebSocket|null} */
		ws: null,
		connecting: false,
		/** @type {number|null} when the next connect attempt is due; null while connected/connecting */
		retryAt: 0,
		/** @type {number|null} */
		connectedAt: null,
		/** @type {number|null} */
		lastFrameAt: null,
		/** @type {ReturnType<typeof setInterval>|null} */
		ping: null,
	};
}

function frameText(data) {
	return typeof data === 'string' ? data : new TextDecoder().decode(data);
}

export class LiquidationCollector extends DurableObject {
	/**
	 * @param {DurableObjectState} ctx
	 * @param {Record<string, unknown>} env
	 */
	constructor(ctx, env) {
		super(ctx, env);
		this.bootedAt = Date.now();
		this.store = createStore();
		this.okxContracts = createOkxContractRegistry();
		this.okxContractsLoadedAt = 0;
		this.windowStore = createWindowStore(ctx.storage.sql, { maxAgeMs: MAX_AGE_MS });
		/** @type {Array<object>} entries recorded since the last flush */
		this.pending = [];
		/** @type {ReturnType<typeof setTimeout>|null} */
		this.flushTimer = null;
		this.started = false;
		/** @type {Promise<void>|null} */
		this.ticking = null;

		// Same health shape as the Node service's `streams` object.
		this.streams = {
			Binance: { state: 'starting', events: 0, lastEventAt: null, note: '' },
			Bybit: { state: 'starting', events: 0, lastEventAt: null, note: '' },
			OKX: { state: 'starting', events: 0, lastEventAt: null, note: '' },
		};
		this.lanes = { Binance: newLane(), Bybit: newLane(), OKX: newLane() };

		ctx.blockConcurrencyWhile(async () => {
			for (const entry of this.windowStore.load(Date.now())) this.store.push(entry);
		});
	}

	// -------------------------------------------------------------------------
	// RPC surface (called by the Worker in src/worker.js)
	// -------------------------------------------------------------------------

	async health() {
		this.ensureStarted();
		return {
			ok: true,
			cached: this.store.size,
			uptime: (Date.now() - this.bootedAt) / 1000,
			okxContracts: this.okxContracts.size,
			streams: this.streams,
		};
	}

	async snapshot() {
		this.ensureStarted();
		return buildSnapshot(this.store.entries);
	}

	/** Cron keep-alive: starts the object (and its alarm chain) if it is not running. */
	async wake() {
		this.ensureStarted();
		return { ok: true };
	}

	async alarm() {
		this.started = true;
		await this.tick();
	}

	// -------------------------------------------------------------------------
	// Tick: flush, prune, reconnect, watchdog, reschedule
	// -------------------------------------------------------------------------

	ensureStarted() {
		if (this.started) return;
		this.started = true;
		this.tick();
	}

	tick() {
		if (!this.ticking) {
			this.ticking = this.runTick().finally(() => {
				this.ticking = null;
			});
		}
		return this.ticking;
	}

	async runTick() {
		const now = Date.now();
		try {
			this.flush(now);

			if (now - this.okxContractsLoadedAt >= OKX_CONTRACTS_REFRESH_MS || this.okxContracts.size === 0) {
				this.okxContractsLoadedAt = now;
				await this.okxContracts.refresh();
			}

			for (const exchange of EXCHANGES) {
				const lane = this.lanes[exchange];
				if (lane.ws && isStale(exchange, lane, now)) {
					console.warn(`[${exchange}] no frames for too long, recycling socket`);
					const ws = lane.ws;
					const neverDelivered = lane.lastFrameAt === null;
					this.dropLane(exchange, ws);
					try {
						ws.close(4000, 'stale');
					} catch {
						// Already closing; the lane is detached either way.
					}
					if (exchange === 'Binance' && neverDelivered) {
						const verdict = binanceLaneVerdict({ framesSeen: false, restStatus: await this.binanceRestStatus() });
						if (verdict.restricted) this.benchBinance(verdict.note);
					}
				}
			}

			const due = EXCHANGES.filter((exchange) => {
				const lane = this.lanes[exchange];
				return !lane.ws && !lane.connecting && lane.retryAt !== null && lane.retryAt <= now;
			});
			await Promise.all(due.map((exchange) => this.start(exchange)));
		} catch (err) {
			console.error('[collector] tick failed', err?.stack ?? err);
		} finally {
			await this.scheduleAlarm();
		}
	}

	async scheduleAlarm() {
		const at = nextAlarmAt(
			Date.now(),
			EXCHANGES.map((exchange) => this.lanes[exchange].retryAt),
		);
		const current = await this.ctx.storage.getAlarm();
		if (current === null || current > at || current < Date.now()) {
			await this.ctx.storage.setAlarm(at);
		}
	}

	flush(now) {
		this.flushPending();
		this.windowStore.prune(now);
	}

	flushPending() {
		if (this.flushTimer) clearTimeout(this.flushTimer);
		this.flushTimer = null;
		if (this.pending.length === 0) return;
		const batch = this.pending;
		this.pending = [];
		this.windowStore.append(batch);
	}

	// -------------------------------------------------------------------------
	// Lane health (same semantics as the Node service)
	// -------------------------------------------------------------------------

	setState(exchange, state, note = '') {
		this.streams[exchange].state = state;
		this.streams[exchange].note = note;
	}

	record(exchange, entries) {
		if (entries.length === 0) return;
		for (const entry of entries) {
			this.store.push(entry);
			this.pending.push(entry);
		}
		// Debounced write: a reset (no shutdown hook) loses at most
		// FLUSH_DEBOUNCE_MS of entries, and quiet periods write nothing.
		if (!this.flushTimer) {
			this.flushTimer = setTimeout(() => this.flushPending(), FLUSH_DEBOUNCE_MS);
		}
		this.streams[exchange].events += entries.length;
		this.streams[exchange].lastEventAt = Date.now();
	}

	// -------------------------------------------------------------------------
	// Connecting
	// -------------------------------------------------------------------------

	async start(exchange) {
		await this.connect(exchange);
	}

	/**
	 * The Binance lane is judged by the stream it uses, exactly like the Node
	 * service: Binance's REST API can answer 451/403 to a host whose market
	 * WebSocket still streams, so the REST ping never gates the connect. It is
	 * only consulted to explain a socket that went stale without a single
	 * frame (see binanceLaneVerdict in collector.js).
	 *
	 * @returns {Promise<number|null>} the ping's HTTP status, or null when unreachable
	 */
	async binanceRestStatus() {
		try {
			const resp = await fetch(BINANCE_PING_URL, { signal: AbortSignal.timeout(10_000) });
			return resp.status;
		} catch {
			return null;
		}
	}

	/** Bench the Binance lane as `restricted` and re-probe it in an hour. */
	benchBinance(note) {
		this.setState('Binance', 'restricted', note);
		this.lanes.Binance.retryAt = Date.now() + BINANCE_RECHECK_MS;
		console.warn(`[Binance] lane benched for an hour: ${note}`);
	}

	async upgrade(exchange) {
		let timer;
		const timeout = new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(`WebSocket upgrade timed out after ${CONNECT_TIMEOUT_MS / 1000}s`)), CONNECT_TIMEOUT_MS);
		});
		const attempt = fetch(ENDPOINTS[exchange], { headers: { Upgrade: 'websocket' } });
		try {
			const resp = await Promise.race([attempt, timeout]);
			const ws = resp.webSocket;
			if (!ws) {
				const refused = new Error(`WebSocket upgrade refused (HTTP ${resp.status})`);
				refused.status = resp.status;
				throw refused;
			}
			return ws;
		} catch (err) {
			// If the upgrade lands after we gave up, close it instead of leaking it.
			attempt.then((resp) => resp.webSocket?.close(1000, 'abandoned')).catch(() => {});
			throw err;
		} finally {
			clearTimeout(timer);
		}
	}

	async connect(exchange) {
		const lane = this.lanes[exchange];
		lane.connecting = true;
		lane.retryAt = null;
		this.setState(exchange, 'connecting');

		let ws;
		try {
			ws = await this.upgrade(exchange);
		} catch (err) {
			lane.connecting = false;
			if (exchange === 'Binance' && err.status) {
				const verdict = binanceLaneVerdict({ upgradeStatus: err.status });
				if (verdict.restricted) {
					this.benchBinance(verdict.note);
					return;
				}
			}
			this.setState(exchange, 'error', err.message);
			console.error(`[${exchange}] error`, err.message);
			this.scheduleReconnect(exchange);
			return;
		}

		ws.accept();
		lane.ws = ws;
		lane.connecting = false;
		lane.connectedAt = Date.now();
		lane.lastFrameAt = null;
		this.setState(exchange, 'connected');
		console.log(`[${exchange}] connected`);

		const handle = this.handlers()[exchange];
		ws.addEventListener('message', (event) => {
			if (lane.ws !== ws) return;
			lane.lastFrameAt = Date.now();
			handle(frameText(event.data));
		});
		ws.addEventListener('close', () => {
			if (lane.ws !== ws) return;
			this.dropLane(exchange, ws);
		});
		ws.addEventListener('error', (event) => {
			if (lane.ws !== ws) return;
			const message = event?.message || event?.error?.message || 'websocket error';
			this.setState(exchange, 'error', message);
			console.error(`[${exchange}] error`, message);
			this.dropLane(exchange, ws);
			try {
				ws.close(1011, 'error');
			} catch {
				// Socket already gone.
			}
		});

		this.onOpen(exchange, ws);
	}

	onOpen(exchange, ws) {
		const lane = this.lanes[exchange];
		if (exchange === 'Bybit') {
			// One subscribe frame per topic, each tagged with a req_id, so every
			// ack is attributable and one bad topic cannot reject the batch.
			for (const topic of bybitTopics(TRACKED)) {
				ws.send(JSON.stringify({ op: 'subscribe', req_id: topic, args: [topic] }));
			}
			lane.ping = setInterval(() => this.safeSend(ws, JSON.stringify({ op: 'ping' })), PING_MS);
		} else if (exchange === 'OKX') {
			ws.send(
				JSON.stringify({
					op: 'subscribe',
					args: [{ channel: 'liquidation-orders', instType: 'SWAP' }],
				}),
			);
			lane.ping = setInterval(() => this.safeSend(ws, 'ping'), PING_MS);
		}
		// Binance needs no subscribe frame (the stream is in the URL), and the
		// Workers runtime answers Binance's protocol-level pings itself.
	}

	safeSend(ws, payload) {
		try {
			ws.send(payload);
		} catch {
			// The close/error listener (or the stale watchdog) recycles the lane.
		}
	}

	handlers() {
		const rejected = [];
		return {
			Binance: (raw) => this.record('Binance', parseBinanceMessage(raw, TRACKED)),
			Bybit: (raw) => {
				const ack = readBybitAck(raw);
				if (ack) {
					if (ack.op === 'subscribe' && !ack.ok) {
						rejected.push(ack.topic || ack.message);
						this.setState('Bybit', 'degraded', `rejected topics: ${rejected.join(', ')}`);
						console.error(`[Bybit] subscribe rejected for ${ack.topic}: ${ack.message}`);
					}
					return;
				}
				this.record('Bybit', parseBybitMessage(raw, TRACKED));
			},
			OKX: (raw) => this.record('OKX', parseOkxMessage(raw, this.okxContracts, TRACKED)),
		};
	}

	/** Detach a dead socket from its lane and schedule the reconnect. */
	dropLane(exchange, ws) {
		const lane = this.lanes[exchange];
		if (lane.ws !== ws) return;
		if (lane.ping) clearInterval(lane.ping);
		lane.ping = null;
		lane.ws = null;
		lane.connectedAt = null;
		this.setState(exchange, 'reconnecting');
		console.log(`[${exchange}] disconnected, reconnecting in ${RECONNECT_MS / 1000}s`);
		this.scheduleReconnect(exchange);
	}

	scheduleReconnect(exchange) {
		this.lanes[exchange].retryAt = Date.now() + RECONNECT_MS;
		if (!this.ticking) {
			this.scheduleAlarm().catch((err) => console.error('[collector] setAlarm failed', err?.message ?? err));
		}
		// A tick in flight reschedules from the updated retryAt in its finally block.
	}
}
