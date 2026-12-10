/**
 * /api/agenc/*: a rate-limited RPC lane must cost milliseconds, not seconds.
 *
 * Production mainnet `list-tasks` took 17 to 60 seconds (2026-12-10). The logs
 * showed one "[agenc] rpc lane failed (429)" line every ~8 seconds: web3.js
 * retries a 429 inside the Connection (500, 1000, 2000, 4000 ms) before the
 * error ever reaches `rotateRpc`, so each quota-dead provider burned ~7.5 s
 * before the bridge could move on, and a few of them in a row ran the request
 * past the point any caller would wait.
 *
 * The rotation already treats 429 as rotate-worthy, so the Connection's own
 * retry only delays it. The client factory the bridge uses must build its
 * Connection with `disableRetryOnRateLimit`, so the 429 surfaces at once and
 * the next lane serves the read.
 *
 * This runs the real SDK client (`createAgenCClient` from the solana-agent-sdk
 * source, since vitest keeps the built package external) and the real
 * `getTasksByCreator` against two local JSON-RPC lanes: one that answers every
 * call with 429, and one that answers with an empty account list.
 */

import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({
	sql: () => Promise.resolve([]),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

const { agenCClientFactory, rotateRpc } = await import('../api/agenc/[action].js');
const { createAgenCClient } = await import('../solana-agent-sdk/src/actions/agenc/client.ts');
const { getTasksByCreator } = await import('@tetsuo-ai/sdk');
const { PublicKey } = await import('@solana/web3.js');

function lane(handler) {
	return new Promise((resolve) => {
		const server = http.createServer((req, res) => {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => handler(JSON.parse(body || '{}'), res));
		});
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}
const urlOf = (server) => `http://127.0.0.1:${server.address().port}`;

let limited;
let healthy;
let limitedHits = 0;

beforeAll(async () => {
	vi.spyOn(console, 'info').mockImplementation(() => {});
	limited = await lane((rpc, res) => {
		limitedHits += 1;
		res.writeHead(429, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { code: 429, message: 'Too many requests' } }));
	});
	healthy = await lane((rpc, res) => {
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: [] }));
	});
});

afterAll(() => {
	limited?.close();
	healthy?.close();
});

describe('agenc bridge client factory', () => {
	it('rotates past a 429 lane without the Connection retrying it first', async () => {
		const createClient = agenCClientFactory('mainnet', createAgenCClient);
		const creator = new PublicKey('FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump');
		const started = Date.now();
		const tasks = await rotateRpc({
			cluster: 'mainnet',
			endpoints: [urlOf(limited), urlOf(healthy)],
			createClient,
			run: (c) => getTasksByCreator(c.program, creator),
		});
		const elapsed = Date.now() - started;
		expect(tasks).toEqual([]);
		expect(limitedHits).toBe(1);
		expect(elapsed).toBeLessThan(2000);
	}, 30_000);
});
