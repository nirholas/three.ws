// The Fee Bridge is a closed product (api/_lib/closed-products.js): holding fees
// for X accounts until they claim them is holding money for someone else.
// Registering a coin refuses with 451 product_closed. Withdrawing a balance
// already held stays open, and works even when FEE_BRIDGE_ENABLED is off.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ engine: [] }));

vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: vi.fn(async () => ({ id: 'user-1' })) }));
vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { authIp: vi.fn(async () => ({ success: true })), authedReadIp: vi.fn(async () => ({ success: true })) },
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/fee-bridge/ledger.js', () => ({
	handleBalance: vi.fn(), listCoins: vi.fn(), payoutsFor: vi.fn(), publicStats: vi.fn(), recentPayouts: vi.fn(), solanaWallets: vi.fn(),
	resolveClaimant: vi.fn(async () => ({ handle: 'alice', handleLc: 'alice' })),
}));
vi.mock('../api/_lib/fee-bridge/config.js', async (importActual) => ({
	...(await importActual()),
	loadBridgeSigner: vi.fn(async () => ({ signer: true })),
	bridgeAddress: vi.fn(async () => null),
}));
vi.mock('../api/_lib/fee-bridge/engine.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		registerCoin: vi.fn(async () => {
			calls.engine.push('registerCoin');
			return { created: true };
		}),
		payClaimant: vi.fn(async () => {
			calls.engine.push('payClaimant');
			return { status: 'confirmed' };
		}),
	};
});

const { default: handler } = await import('../api/fee-bridge/[action].js');

function fakeReq(action, body) {
	const payload = Buffer.from(JSON.stringify(body));
	const listeners = {};
	const req = {
		method: 'POST',
		url: `/api/fee-bridge/${action}`,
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

const saved = { ...process.env };
beforeEach(() => {
	calls.engine.length = 0;
	delete process.env.FEE_BRIDGE_ENABLED;
});
afterEach(() => {
	process.env = { ...saved };
});

describe('fee bridge is closed to new registrations', () => {
	it('refuses register with 451 product_closed and never reaches the engine', async () => {
		process.env.FEE_BRIDGE_ENABLED = '1';
		const r = await post('register', { mint: 'So11111111111111111111111111111111111111112', handle: 'alice' });
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('fee_bridge');
		expect(calls.engine).toEqual([]);
	});

	it('lets a user withdraw an existing balance even when FEE_BRIDGE_ENABLED is off', async () => {
		const r = await post('withdraw', {});
		expect(r.status).toBe(200);
		expect(calls.engine).toEqual(['payClaimant']);
	});
});
