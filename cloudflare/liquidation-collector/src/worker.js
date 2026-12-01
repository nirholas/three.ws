// Worker entry point for the Cloudflare liquidation collector.
//
// fetch:     serves GET /health and GET /liquidations with the same response
//            shapes as services/liquidation-collector (see src/http.js), by
//            calling the single LiquidationCollector Durable Object over RPC.
// scheduled: a 5-minute cron that wakes the Durable Object. The object's own
//            30 s alarm chain is the primary keep-alive; this cron starts it
//            after the first deploy and restarts it if the chain ever breaks.

import { route } from './http.js';

export { LiquidationCollector } from './collector-do.js';

const LOCATION_HINTS = new Set(['wnam', 'enam', 'sam', 'weur', 'eeur', 'apac', 'apac-ne', 'apac-se', 'oc', 'afr', 'me']);

/** The one collector instance. Its name and placement come from wrangler vars. */
function collector(env) {
	const id = env.COLLECTOR.idFromName(env.COLLECTOR_INSTANCE || 'global');
	const hint = LOCATION_HINTS.has(env.LOCATION_HINT) ? env.LOCATION_HINT : undefined;
	return env.COLLECTOR.get(id, hint ? { locationHint: hint } : undefined);
}

export default {
	async fetch(request, env) {
		const stub = collector(env);
		return route(request, {
			health: () => stub.health(),
			snapshot: () => stub.snapshot(),
		});
	},

	async scheduled(_controller, env, ctx) {
		ctx.waitUntil(collector(env).wake());
	},
};
