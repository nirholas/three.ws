// The twin runtime: a per-instance pool of live bridges, one per twin.
//
// Cloud Run facts this is built around (same as the home runtime, which is why
// the numbers match): several instances, no session affinity, CPU throttled
// between requests. So a pooled bridge is a CACHE. A request that lands on a
// cold instance reconnects in a few hundred milliseconds and that is the normal
// path, not a failure. Idle bridges close after IDLE_MS; every acquire also
// sweeps, because an interval is unreliable under throttling.
//
// History is recorded by whichever instance holds the bridge. Samples are folded
// into per-minute aggregates in memory and flushed every FLUSH_MS and on close,
// so history has gaps when no browser or agent is watching a twin. That is the
// honest limit of a request-scoped runtime; the twin keeps recording for as long
// as anyone is looking at it, which is when a sparkline can be looked at.

import { getConnection } from '../home/store.js';
import { acquire as acquireHome } from '../home/runtime.js';
import { TWIN_ERR, TwinError } from './adapter.js';
import { HomeAssistantAdapter } from './adapters/homeassistant.js';
import { MqttAdapter } from './adapters/mqtt.js';
import { OpcUaAdapter } from './adapters/opcua.js';
import { TwinBridge } from './bridge.js';
import { dialConfig } from './guard.js';
import { aggregateSample, flushSamples, getDecryptedSecret, pruneSamples, recordStatus, TWIN_STATUS } from './store.js';

const IDLE_MS = 5 * 60_000;
const FLUSH_MS = 30_000;
const PRUNE_EVERY_MS = 6 * 3_600_000;
const MAX_POOLED = 40;
// Bridges one owner may hold in this instance's pool. Without it one account
// streaming 40 twins it owns (sources it points anywhere) leases the whole pool
// and every other user here is refused until those streams close.
const MAX_PER_OWNER = 8;

/** @type {Map<string, {owner: string, bridge: TwinBridge, refs: number, lastUsed: number, ready: Promise<void>, agg: Map<string, object>, flush: NodeJS.Timeout, release: (() => void)|null}>} */
const pool = new Map();
let lastPrune = 0;

function errorStatus(err) {
	if (err?.code === TWIN_ERR.AUTH_FAILED) return TWIN_STATUS.AUTH_FAILED;
	return TWIN_STATUS.UNREACHABLE;
}

async function build(twin) {
	if (twin.kind === 'homeassistant') {
		const homeId = twin.config?.homeId;
		if (!homeId) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'A Home Assistant twin needs the id of a connected home.');
		const conn = await getConnection(homeId, twin.user_id);
		if (!conn) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'That home is not connected to your account.');
		const lease = await acquireHome(homeId, twin.user_id);
		return { adapter: new HomeAssistantAdapter(lease.bridge), release: lease.release };
	}
	const secret = await getDecryptedSecret(twin.id, twin.user_id);
	const cfg = await dialConfig(twin.kind, twin.config || {}, secret, { twinId: twin.id });
	return { adapter: twin.kind === 'mqtt' ? new MqttAdapter(cfg) : new OpcUaAdapter(cfg), release: null };
}

async function flushEntry(twinId, entry) {
	if (!entry.agg.size) return;
	const rows = [...entry.agg.values()];
	entry.agg.clear();
	await flushSamples(twinId, rows).catch((err) => console.warn('[twin] history flush failed', err?.message));
}

/** The least recently used idle entry among `entries`, or undefined. */
function oldestIdle(entries) {
	return entries.filter(([, e]) => e.refs === 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
}

function sweep(now = Date.now()) {
	for (const [id, entry] of pool) {
		if (entry.refs === 0 && now - entry.lastUsed > IDLE_MS) void evict(id);
	}
}

async function evict(id) {
	const entry = pool.get(id);
	if (!entry) return;
	pool.delete(id);
	clearInterval(entry.flush);
	await flushEntry(id, entry);
	await entry.bridge.close().catch(() => {});
	entry.release?.();
}

/**
 * Acquire a live bridge for a twin. Returns `{ bridge, release }`; the caller
 * must call release() exactly once. Rejects with a TwinError that says why the
 * source could not be reached, and records that on the twin row.
 *
 * @param {object} twin a row from store.getTwin
 */
export async function acquire(twin) {
	sweep();
	let entry = pool.get(twin.id);
	if (!entry) {
		const owned = [...pool.entries()].filter(([, e]) => e.owner === twin.user_id);
		if (owned.length >= MAX_PER_OWNER) {
			const idle = oldestIdle(owned);
			if (!idle) {
				throw new TwinError(TWIN_ERR.CONNECT_FAILED, `You already have ${MAX_PER_OWNER} twins streaming live. Close one of them, then open this one.`);
			}
			// evict() leaves the pool synchronously; not awaiting it keeps the cap
			// check and the insert below in one tick, so concurrent acquires cannot
			// both pass the check.
			void evict(idle[0]);
		}
		if (pool.size >= MAX_POOLED) {
			const idle = oldestIdle([...pool.entries()]);
			if (!idle) throw new TwinError(TWIN_ERR.CONNECT_FAILED, 'This server is holding as many live twins as it can. Try again in a moment.');
			void evict(idle[0]);
		}
		entry = { owner: twin.user_id, bridge: null, refs: 0, lastUsed: Date.now(), agg: new Map(), flush: null, release: null, ready: null };
		const created = entry;
		pool.set(twin.id, created);
		created.ready = (async () => {
			const { adapter, release } = await build(twin);
			created.release = release;
			created.bridge = new TwinBridge(adapter);
			created.bridge.on('sample', (s) => {
				if (s.quality === 'good') aggregateSample(created.agg, s.tag, s.value, s.at);
			});
			const watched = (twin.bindings || []).map((b) => b.tag);
			await created.bridge.start(watched);
			created.flush = setInterval(() => void flushEntry(twin.id, created), FLUSH_MS);
			created.flush.unref?.();
			await recordStatus(twin.id, TWIN_STATUS.CONNECTED);
			if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
				lastPrune = Date.now();
				void pruneSamples().catch(() => {});
			}
		})();
		created.ready.catch(async (err) => {
			pool.delete(twin.id);
			created.release?.();
			await created.bridge?.close().catch(() => {});
			await recordStatus(twin.id, errorStatus(err), err?.message).catch(() => {});
		});
	}
	entry.refs += 1;
	try {
		await entry.ready;
	} catch (err) {
		entry.refs -= 1;
		throw err;
	}
	entry.lastUsed = Date.now();
	let released = false;
	return {
		bridge: entry.bridge,
		entry,
		release() {
			if (released) return;
			released = true;
			entry.refs -= 1;
			entry.lastUsed = Date.now();
		},
	};
}

export async function withTwin(twin, fn) {
	const { bridge, release } = await acquire(twin);
	try {
		return await fn(bridge);
	} finally {
		release();
	}
}

/** Write the pooled aggregates now, so a history read sees the last seconds too. */
export async function flushHistory(twinId) {
	const entry = pool.get(twinId);
	if (entry) await flushEntry(twinId, entry);
}

/** Drop a twin's pooled bridge (after its config changed or it was revoked). */
export async function closeTwin(twinId) {
	await evict(twinId);
}

export async function closeAll() {
	await Promise.all([...pool.keys()].map(evict));
}

export function stats() {
	return { pooled: pool.size, max: MAX_POOLED, maxPerOwner: MAX_PER_OWNER, refs: [...pool.values()].reduce((a, e) => a + e.refs, 0) };
}

/**
 * Open a source once, prove it answers, and close it. Used by the connect route
 * so a twin that never worked is never stored. Resolves to the adapter kind's
 * health detail; rejects with a TwinError.
 */
export async function probe({ kind, config, secret, userId, twinId }) {
	if (kind === 'homeassistant') {
		const homeId = config?.homeId;
		const conn = homeId ? await getConnection(homeId, userId) : null;
		if (!conn) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'That home is not connected to your account.');
		return { detail: `Home "${conn.label}"` };
	}
	const cfg = await dialConfig(kind, config || {}, secret || {}, { twinId });
	const adapter = kind === 'mqtt' ? new MqttAdapter(cfg) : new OpcUaAdapter(cfg);
	try {
		await adapter.connect();
		return { detail: adapter.health().detail };
	} finally {
		await adapter.close().catch(() => {});
	}
}
