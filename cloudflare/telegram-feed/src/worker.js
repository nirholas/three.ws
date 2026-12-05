// Worker entry point for the three.ws Telegram feed.
//
// scheduled: every 5 minutes, asks the single TelegramFeed Durable Object to
//            run one tick (commit lane, then changelog lane).
// fetch:     GET /health answers the feed's progress (last posted sha, last run
//            result). Read-only: there is no way to trigger a post over HTTP.
//
// The Durable Object exists for two reasons: its storage is strongly consistent
// (Workers KV is not, and a stale read would re-post a message), and one object
// runs one tick at a time, so a slow tick never overlaps the next one.

import { DurableObject } from 'cloudflare:workers';
import { healthView, runFeed } from './feed.js';
import seed from '../seed.json';

export class TelegramFeed extends DurableObject {
	/** @type {Promise<object> | null} */
	#running = null;

	async tick() {
		if (this.#running) return { ok: true, skipped: 'running' };
		this.#running = runFeed({
			env: this.env,
			storage: this.ctx.storage,
			seed,
			fetchImpl: (input, init) => fetch(input, init),
			log: (message) => console.warn(message),
		});
		try {
			return await this.#running;
		} finally {
			this.#running = null;
		}
	}

	async health() {
		return healthView(this.ctx.storage);
	}
}

function feed(env) {
	return env.TELEGRAM_FEED.get(env.TELEGRAM_FEED.idFromName('three_ws'));
}

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		if (request.method !== 'GET' || pathname !== '/health') {
			return new Response('Not found', { status: 404 });
		}
		const body = await feed(env).health();
		return Response.json(body, { headers: { 'cache-control': 'no-store' } });
	},

	async scheduled(_controller, env, ctx) {
		ctx.waitUntil(
			feed(env)
				.tick()
				.then((result) => console.log(JSON.stringify(result))),
		);
	},
};
