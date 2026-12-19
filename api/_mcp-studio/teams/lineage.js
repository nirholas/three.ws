// Which model a teams output was made from, so a rule that depends on the
// original request (make_printable re-checking the prompt a workspace's model
// was made from) still applies to a low-poly version, a level of detail, a
// stylized copy or a rig made from it. Each derived GLB URL points at its
// source in one Redis hash; sourcesOf walks back a few steps.
//
// Best effort by design: without Redis nothing is recorded and the print check
// falls back to the model's own row and its title (docs/grok-bot-3d-studio.md).

import { getRedis } from '../../_lib/redis.js';

export const LINEAGE_KEY = 'studio:teams:lineage';
const MAX_HOPS = 6;

/** Remember that `derivedUrl` was made from `sourceUrl`. */
export async function recordLineage(derivedUrl, sourceUrl, { redis = getRedis() } = {}) {
	if (!redis || !derivedUrl || !sourceUrl || derivedUrl === sourceUrl) return false;
	try {
		await redis.hset(LINEAGE_KEY, { [String(derivedUrl)]: String(sourceUrl) });
		return true;
	} catch {
		return false;
	}
}

/** `url` and every model it was made from, nearest first (at most MAX_HOPS back). */
export async function sourcesOf(url, { redis = getRedis() } = {}) {
	const chain = [String(url)];
	if (!redis) return chain;
	try {
		for (let i = 0; i < MAX_HOPS; i += 1) {
			const next = await redis.hget(LINEAGE_KEY, chain[chain.length - 1]);
			if (!next || chain.includes(String(next))) break;
			chain.push(String(next));
		}
	} catch {
		// what we have so far
	}
	return chain;
}
