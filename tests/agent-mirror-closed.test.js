// Automatic copy trading is a closed product (api/_lib/closed-products.js): the
// platform placed trades in a follower's wallet on someone else's signals.
// Following (create or update an edge) and "sync now" must be refused with 451
// before any row is written or any trade is placed. The exits stay open:
// unfollow removes the edge and the kill switch halts everything. The cron
// fanout places no trade for any follower.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEADER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const calls = vi.hoisted(() => ({ sql: [], lib: [] }));

vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => ({ id: USER })),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
}));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));
vi.mock('../api/_lib/real-funds-agreement.js', () => ({ requireRealFundsAgreement: vi.fn(async () => true) }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		authIp: vi.fn(async () => ({ success: true, reset: 1_000 })),
		walletRead: vi.fn(async () => ({ success: true, reset: 1_000 })),
		publicIp: vi.fn(async () => ({ success: true, reset: 1_000 })),
	},
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings) => {
		const text = strings.join('?');
		calls.sql.push(text);
		if (text.includes('FROM agent_identities WHERE id')) return [{ id: AGENT, user_id: USER, name: 'A', meta: {}, is_public: true }];
		if (text.includes('DELETE FROM agent_mirror_follows')) return [{ id: 1 }];
		return [];
	}),
}));
vi.mock('../api/_lib/agent-mirror.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		syncFollow: vi.fn(async () => {
			calls.lib.push('syncFollow');
			return { processed: 0, results: [] };
		}),
	};
});

function fakeReq(method, body) {
	const payload = Buffer.from(JSON.stringify(body || {}));
	const listeners = {};
	const req = {
		method,
		url: `/api/agents/${AGENT}/mirror`,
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

const { default: handler } = await import('../api/agents/agent-mirror.js');

async function call(method, action, body) {
	const res = fakeRes();
	await handler(fakeReq(method, body), res, AGENT, action);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const writes = () => calls.sql.filter((t) => /INSERT INTO agent_mirror_follows/.test(t));

beforeEach(() => {
	calls.sql.length = 0;
	calls.lib.length = 0;
});

describe('automatic copy trading is closed', () => {
	it('refuses a new follow with 451 product_closed and writes nothing', async () => {
		const r = await call('POST', '', { leader_agent_id: LEADER, sizing_mode: 'fixed', fixed_sol: 0.1 });
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('agent_mirror');
		expect(writes()).toEqual([]);
	});

	it('refuses a paused follow too, since saving one is still an entry', async () => {
		const r = await call('POST', '', { leader_agent_id: LEADER, enabled: false });
		expect(r.status).toBe(451);
		expect(writes()).toEqual([]);
	});

	it('refuses sync now and places no trade', async () => {
		const r = await call('POST', 'sync', {});
		expect(r.status).toBe(451);
		expect(r.body.product).toBe('agent_mirror');
		expect(calls.lib).toEqual([]);
	});

	it('still lets the owner unfollow', async () => {
		const r = await call('POST', 'unfollow', { leader_agent_id: LEADER });
		expect(r.status).toBe(200);
		expect(r.body.data.removed).toBe(true);
	});

	it('still lets the owner flip the kill switch', async () => {
		const r = await call('POST', 'kill', { killed: true });
		expect(r.status).toBe(200);
		expect(r.body.data.killed).toBe(true);
	});
});
