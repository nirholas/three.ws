// Paid gacha pulls are a closed product (api/_lib/closed-products.js): paying
// for a random prize is a game of chance. `pull` and `submit` must answer 451
// product_closed before any upstream call or RPC broadcast. The exits stay
// open: a card the player already holds can still be sold back, and a pack
// that was already paid for can still be opened.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const PLAYER = '11111111111111111111111111111112';
const NFT = '11111111111111111111111111111113';

const calls = vi.hoisted(() => ({ upstream: [], rpc: 0 }));

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		gachaReadIp: vi.fn(async () => ({ success: true })),
		gachaPlayIp: vi.fn(async () => ({ success: true })),
		gachaWalletIp: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/collectorcrypt-gacha.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		gachaFetch: vi.fn(async (_net, path) => {
			calls.upstream.push(path);
			return { status: 404, body: {} };
		}),
	};
});

const { default: handler } = await import('../api/gacha/[action].js');

function fakeReq(action, body) {
	const payload = Buffer.from(JSON.stringify(body));
	const listeners = {};
	const req = {
		method: 'POST',
		url: `/api/gacha/${action}`,
		query: { action },
		headers: { host: 'three.ws', 'content-type': 'application/json', 'content-length': String(payload.length) },
		socket: { remoteAddress: '127.0.0.1' },
		on(event, fn) {
			(listeners[event] ||= []).push(fn);
			if (event === 'end') {
				queueMicrotask(() => {
					for (const d of listeners.data || []) d(payload);
					for (const e of listeners.end || []) e();
				});
			}
			return req;
		},
		[Symbol.asyncIterator]: async function* () {
			yield payload;
		},
	};
	return req;
}

function fakeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		removeHeader(k) {
			delete this.headers[String(k).toLowerCase()];
		},
		writeHead(code, headers) {
			this.statusCode = code;
			for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v);
			return this;
		},
		write(chunk) {
			this.body += chunk;
			return true;
		},
		end(chunk) {
			if (chunk) this.body += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

async function post(action, body) {
	const res = fakeRes();
	await handler(fakeReq(action, body), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeEach(() => {
	calls.upstream.length = 0;
});

describe('paid gacha pulls are closed', () => {
	it.each([
		['pull', { player: PLAYER, code: 'pokemon_50', turbo: false }],
		['submit', { player: PLAYER, signedTransaction: 'AAAA' }],
	])('refuses %s with 451 product_closed and never calls the upstream', async (action, body) => {
		const r = await post(action, body);
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('gacha');
		expect(r.body.info_path).toBe('/legal/closed-products');
		expect(calls.upstream).toEqual([]);
	});

	it('still opens a pack that was already paid for', async () => {
		const r = await post('open', { memo: 'a'.repeat(16) });
		expect(r.status).not.toBe(451);
	});

	it('still lets a player sell a card back', async () => {
		const r = await post('buyback', { player: PLAYER, nft: NFT });
		expect(r.status).not.toBe(451);
		expect(calls.upstream).toContain('/api/buyback');
	});

	it('still relays a signed buyback transaction route (rejects only the bad body)', async () => {
		const r = await post('buyback-submit', { player: PLAYER, nft: NFT, signedTransaction: 'not base64!' });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('bad_transaction');
	});
});
