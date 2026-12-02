// Funded human tasks are a closed product (api/_lib/closed-products.js): the
// platform held task budgets in escrow between two other parties. Quoting and
// posting a task refuse with 451 product_closed over REST and MCP, before any
// database write or transfer. Existing tasks keep settling: approve, cancel and
// refund stay open.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const TASK = '11111111-1111-4111-8111-111111111111';
const AGENT = '22222222-2222-4222-8222-222222222222';

const calls = vi.hoisted(() => ({ sql: [], transfers: 0 }));

vi.mock('../api/_lib/db.js', () => ({
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
	sql: (strings) => {
		calls.sql.push(strings.join('?'));
		return Promise.resolve([]);
	},
}));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => ({ id: 'poster-1' })),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
	hasScope: vi.fn(() => true),
}));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		apiV1: vi.fn(async () => ({ success: true, limit: 100, remaining: 99, reset: Date.now() + 1000 })),
		mcpAgent: vi.fn(async () => ({ success: true })),
		mcpAgentPay: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: vi.fn(async () => {}) }));
vi.mock('../api/_lib/real-funds-agreement.js', () => ({ currentSignatureFor: vi.fn(async () => true), agreementRequirement: vi.fn(() => ({ sign_url: '/x' })) }));
vi.mock('../api/_lib/agent-usdc-transfer.js', () => ({
	transferUsdcGuarded: vi.fn(async () => {
		calls.transfers++;
		return { status: 'paid', signature: 'sig' };
	}),
}));
vi.mock('../api/_lib/solana/gasless-tx.js', () => ({ resolveMarketplacePayer: vi.fn(async () => ({})) }));
vi.mock('../api/_lib/fee.js', () => ({ getFeeBps: vi.fn(async () => 100) }));
vi.mock('../api/_lib/r2.js', () => ({ presignGet: vi.fn(), presignUpload: vi.fn(), headObject: vi.fn() }));
vi.mock('../api/_lib/agent-market/settlement.js', () => ({ feeRecipient: vi.fn(async () => null) }));
vi.mock('../api/_lib/agent-wallet.js', () => ({ getSolanaAddressBalances: vi.fn() }));
vi.mock('../api/_lib/human-tasks/chain.js', () => ({
	closeTaskEscrow: vi.fn(), escrowAddressFor: vi.fn(), escrowBalance: vi.fn(), isSolanaAddress: vi.fn(() => true), sendFromEscrow: vi.fn(), taskNetwork: vi.fn(() => 'devnet'),
}));

const { default: handler } = await import('../api/human-tasks/[...route].js');
const { humanTaskToolDefs } = await import('../api/_mcpagent/human-task-tools.js');

function fakeReq(path, body) {
	const payload = Buffer.from(JSON.stringify(body));
	const listeners = {};
	const req = {
		method: 'POST',
		url: `/api/human-tasks${path}`,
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

async function post(path, body) {
	const res = fakeRes();
	await handler(fakeReq(path, body), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeEach(() => {
	calls.sql.length = 0;
	calls.transfers = 0;
});

const quoteBody = { agent_id: AGENT, title: 'Photograph the shop', instructions: 'Take a clear photo of the storefront.', bounty_usdc: '5', deadline_hours: 24 };

describe('funded human tasks are closed', () => {
	it.each([
		['quote', '/quote', quoteBody],
		['post', '', { quote_id: TASK, confirm: true }],
	])('REST %s refuses with 451 product_closed before any write or transfer', async (_n, path, body) => {
		const r = await post(path, body);
		expect(r.status).toBe(451);
		expect(r.body.error).toBe('product_closed');
		expect(r.body.product).toBe('human_task_escrow');
		expect(calls.sql).toEqual([]);
		expect(calls.transfers).toBe(0);
	});

	it.each([
		['human_task_quote', quoteBody],
		['human_task_post', { quote_id: TASK, confirm_spend: true }],
	])('MCP %s refuses as product_closed and moves nothing', async (name, args) => {
		const tool = humanTaskToolDefs.find((t) => t.name === name);
		const r = await tool.handler(args, { userId: 'poster-1', scope: 'wallet:write agents:write agents:read' });
		expect(r.isError).toBe(true);
		expect(r.structuredContent.reason).toBe('product_closed');
		expect(calls.sql).toEqual([]);
		expect(calls.transfers).toBe(0);
	});

	it('keeps approve and cancel routes reachable (they reach the service, not the closure)', async () => {
		const approve = await post(`/${TASK}/approve`, { confirm: false });
		expect(approve.status).not.toBe(451);
		const cancel = await post(`/${TASK}/cancel`, { confirm: false });
		expect(cancel.status).not.toBe(451);
	});
});
