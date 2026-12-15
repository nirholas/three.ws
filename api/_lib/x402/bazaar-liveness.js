// Liveness of the listings on the arbitrage tape.
//
// "Pay cheapest" used to send a buyer to the lowest price whether or not that
// endpoint answered. A cheap listing that is down is not an opportunity: the
// buyer's request fails, and with x402 a failure after payment can strand the
// payment. The tape now carries a verdict per listing and points the pay
// action at the cheapest listing not known to be down.
//
// Verdicts come from one unpaid probe per listing, the same rule the external
// service uptime monitor (pipelines/service-uptime-monitor.js) applies:
//   402            live (a healthy x402 paywall)
//   2xx / 3xx      live
//   other 4xx      live (the server answers; this verb or route is refused)
//   5xx            down
//   no response    down (timeout, DNS, refused)
// That monitor is not reused directly for two reasons: its probe uses a plain
// fetch, and these URLs are publisher-supplied, so a request triggered by a
// public page has to go through the SSRF guard; and it runs from cron, which
// nothing schedules on the current host (docs/ops/oracle-production.md).
//
// Probes never block a response. A request reads whatever verdicts are cached
// (10 minutes) and queues probes for the rest in the background, the cheapest
// listing of each opportunity first, at most PROBE_CONCURRENCY at a time. A
// listing with no verdict yet is `live: null`, which the page shows as "not
// checked yet" rather than guessing. No probe sends a payment header, a body,
// or a POST: a POST-only endpoint answers HEAD or GET with 404/405, which
// still proves the server is up.

import { fetchSafePublicUrlPinned, MaxBytesExceededError, SsrfBlockedError } from '../ssrf-guard.js';

const TTL_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 6_000;
const PROBE_CONCURRENCY = 8;
const PROBE_MAX_BYTES = 64 * 1024;
// A catalog carries ~3k listings per type; bound memory and the queue anyway.
const MAX_VERDICTS = 5_000;
const MAX_QUEUE = 1_000;
const USER_AGENT = 'threews-bazaar-liveness/1.0 (+https://three.ws/arbitrage)';

const verdicts = new Map(); // url -> { live, status, checkedAt }
const queued = new Set();
const queue = [];
let active = 0;
let idleWaiters = [];

// Live unless the server errored (5xx) or never answered (null).
export function classifyStatus(status) {
	if (status == null) return false;
	return status < 500;
}

async function probeOnce(url) {
	let status = null;
	for (const method of ['HEAD', 'GET']) {
		try {
			const res = await fetchSafePublicUrlPinned(
				url,
				{ method, headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) },
				{ maxBytes: PROBE_MAX_BYTES },
			);
			status = res.status;
			// HEAD refused (405/501) says nothing about GET; try it before judging.
			if (method === 'HEAD' && (status === 405 || status === 501)) continue;
			return { live: classifyStatus(status), status };
		} catch (e) {
			// The guard reports a name that resolves nowhere as a block with a
			// dnsCode: that host is down. Any other block (a private address, a
			// non-https scheme) is not a public service at all: no verdict, and it
			// is not retried within the TTL.
			if (e instanceof SsrfBlockedError) return e.dnsCode ? { live: false, status: null } : { live: null, status: null };
			// A body over the cap still means the server answered.
			if (e instanceof MaxBytesExceededError) return { live: true, status };
			// Some servers drop HEAD on the floor; GET decides.
			if (method === 'HEAD') continue;
			return { live: false, status: null };
		}
	}
	return { live: classifyStatus(status), status };
}

function remember(url, v) {
	verdicts.delete(url);
	if (verdicts.size >= MAX_VERDICTS) {
		// Oldest first: Map iteration order is insertion order.
		verdicts.delete(verdicts.keys().next().value);
	}
	verdicts.set(url, { ...v, checkedAt: Date.now() });
}

function pump() {
	while (active < PROBE_CONCURRENCY && queue.length) {
		const url = queue.shift();
		active += 1;
		probeOnce(url)
			.catch(() => ({ live: false, status: null }))
			.then((v) => remember(url, v))
			.finally(() => {
				queued.delete(url);
				active -= 1;
				pump();
			});
	}
	if (active === 0 && queue.length === 0 && idleWaiters.length) {
		const waiters = idleWaiters;
		idleWaiters = [];
		for (const w of waiters) w();
	}
}

function fresh(url) {
	const v = verdicts.get(url);
	return v && Date.now() - v.checkedAt < TTL_MS ? v : null;
}

// The cached verdict for a URL: true, false, or null when unknown or stale.
export function livenessOf(url) {
	const v = fresh(url);
	return v ? v.live : null;
}

// Queue background probes for URLs with no fresh verdict, in the given order.
export function requestProbes(urls) {
	for (const url of urls) {
		if (!/^https?:\/\//i.test(String(url || ''))) continue;
		if (fresh(url) || queued.has(url)) continue;
		if (queue.length >= MAX_QUEUE) break;
		queued.add(url);
		queue.push(url);
	}
	pump();
}

// Resolves once no probe is queued or running. For tests and scripts.
export function probesIdle() {
	if (active === 0 && queue.length === 0) return Promise.resolve();
	return new Promise((resolve) => idleWaiters.push(resolve));
}

export function clearLiveness() {
	verdicts.clear();
}

// Stamp each listing of each opportunity with its verdict, add `payTarget`
// (the cheapest listing not known to be down; the cheapest itself when every
// listing is down or unknown), and queue probes for what is not known yet.
// Returns new objects; the input is not mutated.
export function withLiveness(opportunities, { probe = true } = {}) {
	const out = opportunities.map((o) => {
		// findOpportunities sorts providers cheapest first.
		const providers = o.providers.map((p) => ({ ...p, live: livenessOf(p.resource) }));
		const target = providers.find((p) => p.live !== false) || providers[0];
		return {
			...o,
			cheapest: { ...o.cheapest, live: livenessOf(o.cheapest.resource) },
			providers,
			payTarget: target
				? {
					host: target.host,
					facilitator: target.facilitator,
					resource: target.resource,
					toolName: target.toolName,
					method: target.method,
					exampleBody: target.exampleBody ?? null,
					priceLabel: target.priceLabel,
					priceAtomic: target.priceAtomic,
					live: target.live,
					isCheapest: target.resource === o.cheapest.resource && (target.toolName || null) === (o.cheapest.toolName || null),
				}
				: null,
		};
	});
	if (probe) {
		// The cheapest listing of every opportunity first, so the pay action is
		// covered before the rest of each ladder.
		requestProbes([
			...opportunities.map((o) => o.cheapest.resource),
			...opportunities.flatMap((o) => o.providers.map((p) => p.resource)),
		]);
	}
	return out;
}
