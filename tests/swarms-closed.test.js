// Trading swarms are a closed product (api/_lib/closed-products.js): a swarm
// pools several people's money in one platform-held treasury and trades it,
// which is a pooled investment run by the platform. Creating a swarm, joining
// one, contributing to one and resuming a paused one must all be refused with
// 451 before any library call. The exits stay open: a member can exit and
// redeem their share, the creator can pause, and a kill liquidates the treasury.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const SWARM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AGENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const calls = vi.hoisted(() => ({ lib: [] }));
const spy = (name, result) => vi.fn(async () => {
	calls.lib.push(name);
	return result;
});

vi.mock('../api/_lib/account-auth.js', () => ({
	resolveAccount: vi.fn(async () => ({ userId: USER, source: 'session' })),
}));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));
vi.mock('../api/_lib/real-funds-agreement.js', () => ({ requireRealFundsAgreement: vi.fn(async () => true) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { swarmMutate: vi.fn(async () => ({ success: true, reset: 1_000 })) },
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/swarms.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		getSwarm: vi.fn(async () => ({ id: SWARM, network: 'mainnet' })),
		createSwarm: spy('createSwarm', { id: SWARM }),
		joinSwarm: spy('joinSwarm', { id: 'm1' }),
		contributeToSwarm: spy('contributeToSwarm', { signature: 'sig' }),
		setSwarmPaused: spy('setSwarmPaused', { id: SWARM }),
		pauseSwarm: spy('pauseSwarm', { id: SWARM, status: 'paused' }),
		exitSwarm: spy('exitSwarm', { redeemed_lamports: '1' }),
		killSwarm: spy('killSwarm', { id: SWARM, status: 'killed' }),
	};
});

function fakeReq(body) {
	const payload = Buffer.from(JSON.stringify(body));
	const listeners = {};
	const req = {
		method: 'POST',
		url: '/api/swarms',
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

const { default: handler } = await import('../api/swarms/index.js');

async function post(body) {
	const res = fakeRes();
	await handler(fakeReq(body), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeEach(() => {
	calls.lib.length = 0;
});

describe('trading swarms are closed to new money', () => {
	it.each([
		['create', { action: 'create', owner_agent_id: AGENT, name: 'Pool' }],
		['join', { action: 'join', swarm_id: SWARM, agent_id: AGENT }],
		['contribute', { action: 'contribute', swarm_id: SWARM, agent_id: AGENT, sol: 1 }],
		['resume', { action: 'resume', swarm_id: SWARM }],
	])('refuses %s with 451 product_closed and never reaches the library', async (_name, body) => {
		const r = await post(body);
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('swarms');
		expect(r.body.info_path).toBe('/legal/closed-products');
		expect(calls.lib).toEqual([]);
	});

	it('lets a member exit and redeem their share', async () => {
		const r = await post({ action: 'exit', swarm_id: SWARM, agent_id: AGENT });
		expect(r.status).toBe(200);
		expect(calls.lib).toEqual(['exitSwarm']);
	});

	it('lets the creator pause and anyone with enough share kill', async () => {
		expect((await post({ action: 'pause', swarm_id: SWARM })).status).toBe(200);
		expect((await post({ action: 'kill', swarm_id: SWARM })).status).toBe(200);
		expect(calls.lib).toContain('killSwarm');
		expect(calls.lib).not.toContain('createSwarm');
	});
});
