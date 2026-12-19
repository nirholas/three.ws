// Which model a teams output was made from, so a rule that depends on the
// original request (make_printable re-checking the prompt a workspace's model
// was made from) still applies to a low-poly version, a level of detail, a
// stylized copy or a rig made from it. Each derived GLB URL points at its
// source in a Redis hash per workspace, written once (HSETNX), so neither
// another workspace nor a later call can repoint an output at a harmless
// source; sourcesOf walks back a few steps.
//
// Best effort by design: without Redis nothing is recorded and the print check
// falls back to the model's own row and its title (docs/grok-bot-3d-studio.md).

import { getRedis } from '../../_lib/redis.js';

export const lineageKey = (ws) => `studio:teams:lineage:${ws}`;
const MAX_HOPS = 6;

/** Remember that `derivedUrl` was made from `sourceUrl`. */
export async function recordLineage(ws, derivedUrl, sourceUrl, { redis = getRedis() } = {}) {
	if (!redis || !ws || !derivedUrl || !sourceUrl || derivedUrl === sourceUrl) return false;
	try {
		return Boolean(await redis.hsetnx(lineageKey(ws), String(derivedUrl), String(sourceUrl)));
	} catch {
		return false;
	}
}

/** `url` and every model it was made from, nearest first (at most MAX_HOPS back). */
export async function sourcesOf(ws, url, { redis = getRedis() } = {}) {
	const chain = [String(url)];
	if (!redis || !ws) return chain;
	try {
		for (let i = 0; i < MAX_HOPS; i += 1) {
			const next = await redis.hget(lineageKey(ws), chain[chain.length - 1]);
			if (!next || chain.includes(String(next))) break;
			chain.push(String(next));
		}
	} catch {
		// what we have so far
	}
	return chain;
}
