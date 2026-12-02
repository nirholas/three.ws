// Paid live signals are a closed product (api/_lib/closed-products.js): paying
// a trader per signal and executing it automatically is paid trading advice.
// A live subscription can no longer be created, resumed, un-killed or synced,
// and delivery never charges a subscriber or places a trade. Cancel, stop and
// kill stay open, and free paper (simulate) tracking keeps working.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const calls = vi.hoisted(() => ({ lib: [], sql: [] }));
const spy = (name, result) => vi.fn(async () => {
	calls.lib.push(name);
	return result;
});

vi.mock('../api/signals/_common.js', async (importActual) => ({
	...(await importActual()),
	requireUser: vi.fn(async () => ({ userId: USER, viaSession: true, bearer: null })),
	loadOwnedAgent: vi.fn(async () => ({ row: { id: AGENT, user_id: USER }, meta: {} })),
}));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));
vi.mock('../api/_lib/real-funds-agreement.js', () => ({ requireRealFundsAgreement: vi.fn(async () => true) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: vi.fn(async () => ({ success: true, reset: 1_000 })) },
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings) => {
		const text = strings.join('?');
		calls.sql.push(text);
		if (/from signal_feeds f join agent_identities/.test(text)) return [{ id: 9, status: 'active', publisher_agent_id: 'p', payout_address: 'x', price_per_signal_usdc: '0.5' }];
		if (/from signal_emissions/.test(text) && /order by id/.test(text)) return [{ id: 5, side: 'entry', mint: 'MINT', size_multiple: 1, emitted_at: new Date().toISOString() }];
		if (/from agent_identities WHERE id|FROM agent_identities WHERE id/i.test(text)) return [{ id: AGENT, user_id: USER, name: 'A', meta: { solana_address: 'a', encrypted_solana_secret: 's' } }];
		if (/insert into signal_deliveries/.test(text)) return [{ id: 1 }];
		return [];
	}),
}));
vi.mock('../api/_lib/agent-usdc-transfer.js', () => ({ transferUsdcGuarded: spy('transferUsdcGuarded', { status: 'paid' }) }));
vi.mock('../api/_lib/agent-mirror.js', async (importActual) => ({
	...(await importActual()),
	runFollowerTrade: spy('runFollowerTrade', { status: 'executed' }),
}));
vi.mock('../api/_lib/signal-subscription-control.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		loadSignalSubscription: vi.fn(async (id) => ({ id, mode: 'live', status: 'paused', killed: true, network: 'mainnet' })),
		loadSubscribableFeed: vi.fn(async () => ({ id: 9, network: 'mainnet', title: 'F' })),
		existingSubscription: vi.fn(async () => null),
		upsertSignalSubscription: spy('upsertSignalSubscription', { id: 1 }),
		setSignalSubscriptionStatus: spy('setSignalSubscriptionStatus', { id: 1, status: 'stopped' }),
		setSignalSubscriptionKilled: spy('setSignalSubscriptionKilled', { id: 1, killed: true }),
	};
});

function fakeReq(method, body, url = '/api/signals/subscribe') {
	const payload = Buffer.from(JSON.stringify(body || {}));
	const listeners = {};
	const req = {
		method,
		url,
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
		setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
		getHeader(k) { return this.headers[String(k).toLowerCase()]; },
		removeHeader(k) { delete this.headers[String(k).toLowerCase()]; },
		writeHead(code, headers) {
			this.statusCode = code;
			for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v);
			return this;
		},
		write(chunk) { this.body += chunk; return true; },
		end(chunk) {
			if (chunk) this.body += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

const { default: handler } = await import('../api/signals/subscribe.js');
const { deliverSubscription } = await import('../api/_lib/signal-engine.js');

async function post(body) {
	const res = fakeRes();
	await handler(fakeReq('POST', body), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeEach(() => {
	calls.lib.length = 0;
	calls.sql.length = 0;
});

describe('paid live signals are closed', () => {
	it('refuses a new live subscription with 451 product_closed', async () => {
		const r = await post({ feed_id: 9, agent_id: AGENT, mode: 'live' });
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('signals_live');
		expect(calls.lib).toEqual([]);
	});

	it('still takes a free paper subscription', async () => {
		const r = await post({ feed_id: 9, agent_id: AGENT, mode: 'simulate' });
		expect(r.status).toBe(200);
		expect(calls.lib).toEqual(['upsertSignalSubscription']);
	});

	it.each([
		['resume', { id: 1, status: 'active' }],
		['un-kill', { id: 1, killed: false }],
		['sync now', { id: 1, action: 'sync' }],
	])('refuses to %s a live subscription', async (_n, body) => {
		const r = await post(body);
		expect(r.status).toBe(451);
		expect(r.body.product).toBe('signals_live');
		expect(calls.lib).toEqual([]);
	});

	it('still lets the owner stop and kill a live subscription', async () => {
		expect((await post({ id: 1, status: 'stopped' })).status).toBe(200);
		expect((await post({ id: 1, killed: true })).status).toBe(200);
		expect(calls.lib).toEqual(['setSignalSubscriptionStatus', 'setSignalSubscriptionKilled']);
	});

	it('delivery never charges a live subscriber or places a trade', async () => {
		const r = await deliverSubscription({
			id: 1, mode: 'live', status: 'active', killed: false, feed_id: 9, network: 'mainnet',
			subscriber_agent_id: AGENT, owner_user_id: USER, last_emission_id: 0, billing: 'per_signal',
			base_sol: 0.1, size_scaling: 1, max_per_trade_sol: 1, copy_exits: true,
		});
		expect(r.delivered).toBe(0);
		expect(calls.lib).toEqual([]);
	});

	it('still delivers a paper subscription without paying or trading', async () => {
		const r = await deliverSubscription({
			id: 2, mode: 'simulate', status: 'active', killed: false, feed_id: 9, network: 'mainnet',
			subscriber_agent_id: AGENT, owner_user_id: USER, last_emission_id: 0, billing: 'per_signal',
			base_sol: 0.1, size_scaling: 1, max_per_trade_sol: 1, copy_exits: true,
		});
		expect(r.delivered).toBe(1);
		expect(r.results[0].mirror_status).toBe('simulated');
		expect(calls.lib).toEqual([]);
	});
});
