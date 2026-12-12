// Per-request context the API handlers can read from anywhere in the call
// tree, without threading `req` through every helper.
//
// server/index.mjs opens a context around every API dispatch and records the
// request. Deep helpers that only receive a token (authenticateBearer is the
// one that matters: 270 call sites hand it a bare string) can still apply
// per-request rules such as a key's IP allowlist. Outside a request (tests,
// scripts, crons) the store is empty and every reader gets null.
//
// Kept free of imports so the server can load it at boot without pulling in
// the database or Redis clients.

import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

/** Run `fn` with `ctx` visible to every async continuation inside it. */
export function runWithRequestContext(ctx, fn) {
	return store.run(ctx, fn);
}

/** The current request's context, or null outside one. */
export function requestContext() {
	return store.getStore() ?? null;
}

/**
 * Run `fn` with Solana RPC calls attributed to `tag` (api/_lib/solana/rpc-spend.js).
 * The API server tags each dispatch with its route; a cron runner, worker or
 * script that is not behind that dispatch tags its own work with this.
 */
export function runWithRpcCaller(tag, fn) {
	return store.run({ ...(store.getStore() || {}), rpcCaller: String(tag) }, fn);
}

/** The request being served, or null outside one. */
export function currentRequest() {
	return store.getStore()?.req ?? null;
}

/**
 * Record a rate-limiter result against the request being served
 * (api/_lib/rate-limit.js calls this for every bucket it checks). The server
 * advertises the tightest one as RateLimit-* headers on the response
 * (server/rate-limit-headers.mjs), so an agent can pace itself from any
 * answer, not only from a 429. The holder is created by the server, and nested
 * contexts (runWithRpcCaller) copy the reference, so a limiter deep inside one
 * still reaches the response.
 *
 * @param {{ limit?: number, remaining?: number, reset?: number }} result
 */
export function noteRateLimit(result) {
	const holder = store.getStore()?.rateLimit;
	if (!holder || !result) return;
	if (!Number.isFinite(result.limit) || result.limit <= 0 || !Number.isFinite(result.remaining)) return;
	const share = (r) => Math.max(0, r.remaining) / r.limit;
	if (!holder.result || share(result) < share(holder.result)) holder.result = result;
}
