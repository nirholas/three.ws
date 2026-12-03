/**
 * What a cron tick's heartbeat records when the handler refuses the tick
 * instead of running it (api/_lib/http.js wrapCron), and how the dispatcher
 * (api/cron/[name].js) looks a job up.
 *
 * The bug this pins: wrapCron counted every non-5xx answer as healthy, so a
 * scheduler whose credential rotated out (401/403 from requireCron) or a job
 * name the dispatcher no longer knows (404) showed a green heartbeat on the ops
 * board for as long as nobody looked at the response. Those are refusals: the
 * job did not run. A 4xx that is not about auth or routing (a 409 "another tick
 * holds the lease", say) is still a deliberate skip and stays healthy.
 *
 * The dispatcher looked handlers up with HANDLERS[name], so a name such as
 * "constructor" or "toString" resolved to an Object.prototype function and was
 * "run" instead of answered 404.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const cache = new Map();
vi.mock('../api/_lib/cache.js', () => ({
	cacheGet: async (k) => (cache.has(k) ? cache.get(k) : null),
	cacheSet: async (k, v) => { cache.set(k, v); },
}));

const { wrapCron, error, json } = await import('../api/_lib/http.js');

function fakeRes() {
	const headers = {};
	return {
		statusCode: 200,
		body: undefined,
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
		getHeader(k) { return headers[String(k).toLowerCase()]; },
		end(b) { this.body = b; this.writableEnded = true; this.headersSent = true; },
	};
}

const flush = () => new Promise((r) => setTimeout(r, 20));

async function beat(status) {
	const name = `refusal-${status}`;
	const handler = wrapCron((req, res) => (status === 200 ? json(res, 200, { ok: true }) : error(res, status, 'x', 'refused')));
	await handler({ method: 'GET', url: `/api/cron/${name}`, headers: {} }, fakeRes());
	await flush();
	return cache.get(`cron:heartbeat:${name}`);
}

beforeEach(() => cache.clear());

describe('wrapCron heartbeat on a refused tick', () => {
	it('records 401, 403 and 404 as a failed tick, not a healthy one', async () => {
		for (const status of [401, 403, 404]) {
			expect(await beat(status), `HTTP ${status}`).toMatchObject({ ok: false, err: `answered HTTP ${status}` });
		}
	});

	it('still records a run and a deliberate 409 skip as healthy', async () => {
		expect(await beat(200)).toMatchObject({ ok: true });
		expect(await beat(409)).toMatchObject({ ok: true });
	});
});

describe('cron dispatcher lookup', () => {
	it('only dispatches to the map\'s own entries, never to Object.prototype', () => {
		const src = readFileSync(new URL('../api/cron/[name].js', import.meta.url), 'utf8');
		expect(src).toMatch(/Object\.hasOwn\(HANDLERS, name\)/);
	});
});
