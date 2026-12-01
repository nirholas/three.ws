// Timing policy for the collector Durable Object. Pure functions so the
// keep-alive / reconnect / watchdog decisions are unit-testable.

/**
 * Base alarm cadence. Two jobs:
 *  1. Keep-alive. An idle, non-hibernateable Durable Object is evicted after
 *     70-140 s with no incoming request or event, and an outbound WebSocket
 *     only holds eviction off for 15 minutes per operation. An alarm is an
 *     event, so ticking well inside 70 s keeps the object resident even when
 *     every exchange goes quiet.
 *  2. Housekeeping: flush the window to storage, prune, reconnect, watchdog.
 */
export const TICK_MS = 30_000;

/**
 * Longest a recorded liquidation waits in memory before it is written to
 * SQLite. Bounds what a reset (deploys, runtime updates; no shutdown hook)
 * can lose to 5 s, at no more than one row write per 5 s while busy.
 */
export const FLUSH_DEBOUNCE_MS = 5_000;

/** Delay before reconnecting a dropped lane (same 5 s backoff as the Node service). */
export const RECONNECT_MS = 5_000;

/** Application-level ping cadence for Bybit and OKX (same as the Node service). */
export const PING_MS = 20_000;

/** Binance geo-restriction re-probe cadence (same as the Node service). */
export const BINANCE_RECHECK_MS = 60 * 60 * 1000;

/** OKX contract-size refresh cadence (same as src/okx-contracts.js REFRESH_MS). */
export const OKX_CONTRACTS_REFRESH_MS = 6 * 60 * 60 * 1000;

/** Give up on a WebSocket upgrade that has not completed after this long. */
export const CONNECT_TIMEOUT_MS = 15_000;

/**
 * Silence after which a "connected" lane is treated as dead and recycled.
 * Bybit and OKX answer our 20 s pings, so 90 s of silence means the socket is
 * gone even if no close event arrived (half-open TCP). Binance gets no app
 * ping (Workers expose no control-frame API; the runtime answers Binance's
 * protocol pings itself), and its all-market stream can legitimately pause, so
 * it gets a much longer leash.
 */
export const STALE_MS = {
	Binance: 15 * 60 * 1000,
	Bybit: 90_000,
	OKX: 90_000,
};

/**
 * @param {string} exchange
 * @param {{ connectedAt: number|null, lastFrameAt: number|null }} lane
 * @param {number} now
 */
export function isStale(exchange, lane, now) {
	if (lane.connectedAt === null) return false;
	const last = Math.max(lane.connectedAt, lane.lastFrameAt ?? 0);
	return now - last > STALE_MS[exchange];
}

/**
 * When the next alarm should fire: the regular tick, or sooner when a lane is
 * due to reconnect. Never in the past, never sooner than 1 s from now.
 *
 * @param {number} now
 * @param {Array<number|null>} retryAts
 */
export function nextAlarmAt(now, retryAts) {
	let at = now + TICK_MS;
	for (const r of retryAts) {
		if (r !== null && r < at) at = r;
	}
	return Math.max(at, now + 1_000);
}
