// Agent Tab service (api/_lib/agent-tab/service.js) end to end below the chain:
// the real migration on an in-process Postgres, real EIP-712 signatures from
// fresh keys, and the real meter and escrow helpers. Only the operator client is
// injected, as an in-memory escrow that keeps AuthCaptureEscrow's books
// (capturable, captured, fee bounds, one authorization per payment), so the
// whole lifecycle runs with no RPC. The same flow against the real contract on
// a Base fork is scripts/agent-tab-routes-fork-run.mjs.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { CHAINS, ERC3009_COLLECTOR, feeBounds, paymentInfoHash } from '../api/_lib/agent-tab/escrow.js';
import { TabExhaustedError } from '../api/_lib/agent-tab/meter.js';

const H = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const sql = (...args) => H.db.sql(...args);
	// PGlite is one connection: two transactions awaited together would share
	// one BEGIN. Real Postgres gives each its own connection and the row lock
	// orders them; a queue gives the same ordering here.
	let queue = Promise.resolve();
	sql.transaction = (queries) => {
		const run = queue.then(() => H.db.sql.transaction(queries));
		queue = run.catch(() => {});
		return run;
	};
	return { ...(await importOriginal()), sql };
});

const svc = await import('../api/_lib/agent-tab/service.js');

const CHAIN = 84532;
const ZERO = '0x0000000000000000000000000000000000000000';
const fresh = () => privateKeyToAccount(generatePrivateKey());
const operatorKey = generatePrivateKey();
const operatorAccount = privateKeyToAccount(operatorKey);
const treasury = fresh();
const creatorA = fresh();
const creatorB = fresh();
const owner = fresh();
const AGENT = '7a0e3c2b-1f4d-4c8e-9b6a-2d5f8e1c3a40';
const MARKUP_AGENT = '7a0e3c2b-1f4d-4c8e-9b6a-2d5f8e1c3a41';

/** AuthCaptureEscrow's books for the payments this operator touches. */
function memoryEscrow() {
	const payments = new Map();
	const calls = [];
	let n = 0;
	let failCaptures = 0;
	const key = (pi) => paymentInfoHash(pi, CHAIN);
	const tx = () => `0x${(++n).toString(16).padStart(64, '0')}`;
	return {
		address: operatorAccount.address,
		calls,
		payments,
		failNextCaptures(k) {
			failCaptures = k;
		},
		async state(pi) {
			const p = payments.get(key(pi));
			return { hasCollectedPayment: Boolean(p), capturableAmount: p?.capturable ?? 0n, refundableAmount: p?.refundable ?? 0n };
		},
		async authorize(pi, signature) {
			calls.push({ fn: 'authorize', signature });
			if (payments.has(key(pi))) throw new Error('authorize reverted: nonce already used');
			payments.set(key(pi), { capturable: pi.maxAmount, refundable: 0n });
			return { hash: tx() };
		},
		async capture(pi, amount, feeAmount, feeReceiver) {
			calls.push({ fn: 'capture', amount, feeAmount, feeReceiver });
			if (failCaptures > 0) {
				failCaptures -= 1;
				throw new Error('rpc timeout');
			}
			const { min, max } = feeBounds(pi, amount);
			if (feeAmount < min || feeAmount > max) throw new RangeError('fee outside bounds');
			const p = payments.get(key(pi));
			if (!p || p.capturable < amount) throw new Error('capture reverted: insufficient authorization');
			p.capturable -= amount;
			p.refundable += amount;
			return { hash: tx() };
		},
		async void(pi) {
			calls.push({ fn: 'void' });
			const p = payments.get(key(pi));
			if (!p || p.capturable === 0n) throw new Error('void reverted: zero amount');
			p.capturable = 0n;
			return { hash: tx() };
		},
	};
}

let escrow;
const deps = () => ({ operator: escrow });

beforeAll(async () => {
	H.db = createPgliteSql();
	await H.db.exec(`
		create table agent_identities (
			id uuid primary key, meta jsonb not null default '{}', wallet_address text, deleted_at timestamptz
		);
	`);
	await H.db.exec(readFileSync(new URL('../api/_lib/migrations/20261218120000_agent_tabs.sql', import.meta.url), 'utf8'));
	await H.db.query(`insert into agent_identities (id) values ($1)`, [AGENT]);
	await H.db.query(`insert into agent_identities (id, meta) values ($1, $2)`, [
		MARKUP_AGENT,
		{ tab: { markup_bps: 2500, payout_address: owner.address.toLowerCase() } },
	]);
});

const ENV = {
	AGENT_TAB_OPERATOR_KEY: operatorKey,
	AGENT_TAB_TREASURY: treasury.address,
	AGENT_TAB_CHAIN_ID: String(CHAIN),
	AGENT_TAB_RPC_URL: 'http://127.0.0.1:1',
};

beforeEach(() => {
	for (const [k, v] of Object.entries(ENV)) process.env[k] = v;
	delete process.env.AGENT_TAB_MAX_FEE_BPS;
	delete process.env.AGENT_TAB_SETTLE_THRESHOLD_USD;
	escrow = memoryEscrow();
});

afterEach(() => vi.useRealTimers());
afterAll(() => {
	for (const k of Object.keys(ENV)) delete process.env[k];
});

/** Open a tab for a fresh payer and sign it. */
async function openSigned({ dollars = 2, agentId = AGENT } = {}) {
	const payer = fresh();
	const opened = await svc.openTab({ agentId, payer: payer.address, maxUnits: BigInt(dollars * 1e6) });
	const typed = opened.typedData;
	const signature = await payer.signTypedData({
		domain: typed.domain,
		types: typed.types,
		primaryType: typed.primaryType,
		message: {
			...typed.message,
			value: BigInt(typed.message.value),
			validAfter: BigInt(typed.message.validAfter),
			validBefore: BigInt(typed.message.validBefore),
		},
	});
	return { payer, opened, signature };
}

async function activeTab(opts) {
	const o = await openSigned(opts);
	await svc.activateTab({ tabId: o.opened.tab.id, signature: o.signature }, deps());
	return o;
}

const rows = (text, params = []) => H.db.query(text, params);

describe('config', () => {
	it('is off without the operator key or the treasury, and openTab answers 503', async () => {
		delete process.env.AGENT_TAB_TREASURY;
		expect(svc.agentTabConfig()).toBeNull();
		await expect(svc.openTab({ agentId: AGENT, payer: fresh().address, maxUnits: 1_000_000n })).rejects.toMatchObject({
			status: 503,
			code: 'agent_tab_not_configured',
		});
		process.env.AGENT_TAB_TREASURY = treasury.address;
		process.env.AGENT_TAB_OPERATOR_KEY = 'not-a-key';
		expect(svc.agentTabConfig()).toBeNull();
	});

	it('reads the contract env with its defaults', () => {
		const c = svc.agentTabConfig();
		expect(c).toMatchObject({
			chainId: CHAIN,
			operatorAddress: operatorAccount.address,
			receiver: treasury.address,
			rpcUrl: 'http://127.0.0.1:1',
			maxFeeBps: 8000,
			settleThresholdUnits: 500_000n,
		});
		process.env.AGENT_TAB_CHAIN_ID = '1';
		expect(svc.agentTabConfig()).toBeNull();
	});
});

describe('openTab', () => {
	it('stores the terms, returns USDC typed data and a one-time token kept only as a hash', async () => {
		const payer = fresh();
		const r = await svc.openTab({ agentId: AGENT, payer: payer.address.toLowerCase(), maxUnits: 2_000_000n });
		expect(r.tab).toMatchObject({ status: 'opened', payer: payer.address, operator: operatorAccount.address, receiver: treasury.address, max_units: '2000000', held_units: '0' });
		expect(r.typedData.domain).toEqual({ name: 'USDC', version: '2', chainId: CHAIN, verifyingContract: CHAINS[CHAIN].usdc });
		expect(r.typedData.message).toMatchObject({ from: payer.address, to: ERC3009_COLLECTOR, value: '2000000' });
		expect(r.paymentInfo).toMatchObject({ minFeeBps: 0, maxFeeBps: 8000, feeReceiver: ZERO });
		expect(r.token).toMatch(/^[0-9a-f]{64}$/);
		const [row] = await rows('select token_hash, payment_hash, status from agent_tabs where id = $1', [r.tab.id]);
		expect(row.token_hash).toBe(createHash('sha256').update(r.token).digest('hex'));
		expect(JSON.stringify(row)).not.toContain(r.token);
		expect(row.payment_hash).toBe(r.tab.payment_hash);
	});

	it('refuses amounts outside $0.50 to $50, unknown agents and bad payers', async () => {
		const payer = fresh().address;
		await expect(svc.openTab({ agentId: AGENT, payer, maxUnits: 499_999n })).rejects.toMatchObject({ status: 400, code: 'bad_amount' });
		await expect(svc.openTab({ agentId: AGENT, payer, maxUnits: 50_000_001n })).rejects.toMatchObject({ status: 400, code: 'bad_amount' });
		await expect(svc.openTab({ agentId: '00000000-0000-4000-8000-000000000000', payer, maxUnits: 1_000_000n })).rejects.toMatchObject({ status: 404 });
		await expect(svc.openTab({ agentId: AGENT, payer: '0x1234', maxUnits: 1_000_000n })).rejects.toMatchObject({ status: 400 });
		process.env.AGENT_TAB_MAX_USD = '100';
		await expect(svc.openTab({ agentId: AGENT, payer, maxUnits: 60_000_000n })).resolves.toBeTruthy();
		delete process.env.AGENT_TAB_MAX_USD;
	});

	it("snapshots the owner's markup and payout address on the tab", async () => {
		const r = await svc.openTab({ agentId: MARKUP_AGENT, payer: fresh().address, maxUnits: 1_000_000n });
		expect(r.tab.markup_bps).toBe(2500);
		expect(r.tab.owner_payout).toBe(owner.address);
		expect(svc.markupShareBps(2500)).toBe(2000);
		expect(svc.markupShareBps(10_000)).toBe(5000);
		expect(svc.markupShareBps(0)).toBe(0);
	});
});

describe('activateTab', () => {
	it('refuses a signature from anyone but the payer, before anything goes onchain', async () => {
		const { opened } = await openSigned();
		const stranger = fresh();
		const typed = opened.typedData;
		const forged = await stranger.signTypedData({
			...typed,
			message: { ...typed.message, value: BigInt(typed.message.value), validAfter: 0n, validBefore: BigInt(typed.message.validBefore) },
		});
		await expect(svc.activateTab({ tabId: opened.tab.id, signature: forged }, deps())).rejects.toMatchObject({ status: 400, code: 'bad_signature' });
		await expect(svc.activateTab({ tabId: opened.tab.id, signature: '0xnope' }, deps())).rejects.toMatchObject({ code: 'bad_signature' });
		expect(escrow.calls).toEqual([]);
	});

	it('authorizes the ceiling once and is idempotent after that', async () => {
		const { opened, signature } = await openSigned({ dollars: 2 });
		const tab = await svc.activateTab({ tabId: opened.tab.id, signature }, deps());
		expect(tab).toMatchObject({ status: 'active', held_units: '2000000', remaining_usd: '$2.00' });
		expect(tab.authorize_tx).toMatch(/^0x[0-9a-f]{64}$/);
		expect(tab.authorize_url).toBe(`https://sepolia.basescan.org/tx/${tab.authorize_tx}`);
		const again = await svc.activateTab({ tabId: opened.tab.id, signature }, deps());
		expect(again.authorize_tx).toBe(tab.authorize_tx);
		expect(escrow.calls.filter((c) => c.fn === 'authorize')).toHaveLength(1);
	});

	it('treats a payment the escrow already holds as authorized (lost reply, concurrent activation)', async () => {
		const { opened, signature } = await openSigned();
		const pi = (await rows('select payment_info from agent_tabs where id = $1', [opened.tab.id]))[0].payment_info;
		await escrow.authorize({ ...pi, maxAmount: BigInt(pi.maxAmount), salt: BigInt(pi.salt) }, signature);
		const tab = await svc.activateTab({ tabId: opened.tab.id, signature }, deps());
		expect(tab.status).toBe('active');
		expect(escrow.calls.filter((c) => c.fn === 'authorize')).toHaveLength(1);
	});

	it('refuses once the sign window has closed and marks the tab expired', async () => {
		const { opened, signature } = await openSigned();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.now() + 16 * 60_000);
		await expect(svc.activateTab({ tabId: opened.tab.id, signature }, deps())).rejects.toMatchObject({ status: 409, code: 'sign_window_closed' });
		expect((await svc.getTab(opened.tab.id)).status).toBe('expired');
		expect(escrow.calls).toEqual([]);
	});

	it('reports a refused authorization in words the visitor can act on', async () => {
		const { opened, signature } = await openSigned();
		escrow.authorize = async () => {
			throw new Error('transfer amount exceeds balance');
		};
		await expect(svc.activateTab({ tabId: opened.tab.id, signature }, deps())).rejects.toMatchObject({ status: 402, code: 'authorize_failed' });
		expect((await svc.getTab(opened.tab.id)).status).toBe('opened');
	});
});

describe('chargeTab', () => {
	it('throws TabExhaustedError past the ceiling and accepts a charge equal to what is left', async () => {
		const { opened } = await activeTab({ dollars: 1 });
		const id = opened.tab.id;
		await svc.chargeTab({ tabId: id, amountUnits: 600_000n, memo: 'chat' });
		const err = await svc.chargeTab({ tabId: id, amountUnits: 400_001n }).catch((e) => e);
		expect(err).toBeInstanceOf(TabExhaustedError);
		expect(err).toMatchObject({ code: 'tab_exhausted', remaining: 400_000n, requested: 400_001n });
		await expect(svc.chargeTab({ tabId: id, amountUnits: 400_000n })).resolves.toMatchObject({ duplicate: false });
		expect((await svc.getTab(id)).remaining_units).toBe('0');
	});

	it('is idempotent on call_id', async () => {
		const { opened } = await activeTab({ dollars: 1 });
		const a = await svc.chargeTab({ tabId: opened.tab.id, amountUnits: 100_000n, callId: `call-${opened.tab.id}` });
		const b = await svc.chargeTab({ tabId: opened.tab.id, amountUnits: 100_000n, callId: `call-${opened.tab.id}` });
		expect(b).toEqual({ charge: a.charge, duplicate: true });
		expect((await svc.getTab(opened.tab.id)).pending_units).toBe('100000');
		const other = await activeTab({ dollars: 1 });
		await expect(svc.chargeTab({ tabId: other.opened.tab.id, amountUnits: 1n, callId: `call-${opened.tab.id}` })).rejects.toMatchObject({ code: 'call_id_conflict' });
	});

	it('lets only what fits through when charges race', async () => {
		const { opened } = await activeTab({ dollars: 1 });
		const results = await Promise.allSettled(
			Array.from({ length: 5 }, (_, i) => svc.chargeTab({ tabId: opened.tab.id, amountUnits: 300_000n, callId: `race-${opened.tab.id}-${i}` })),
		);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
		const refused = results.filter((r) => r.status === 'rejected');
		expect(refused).toHaveLength(2);
		for (const r of refused) expect(r.reason).toBeInstanceOf(TabExhaustedError);
		const tab = await svc.getTab(opened.tab.id);
		expect(tab.pending_units).toBe('900000');
		expect(tab.remaining_units).toBe('100000');
	});

	it('clamps a creator share to the signed maxFeeBps and refuses a tab that is not active', async () => {
		const { opened } = await activeTab({ dollars: 1 });
		const { charge } = await svc.chargeTab({ tabId: opened.tab.id, amountUnits: 10_000n, creator: creatorA.address, creatorShareBps: 9500 });
		expect(charge.creator_share_bps).toBe(8000);
		const unsigned = await openSigned();
		await expect(svc.chargeTab({ tabId: unsigned.opened.tab.id, amountUnits: 1n })).rejects.toMatchObject({ code: 'tab_not_active' });
	});
});

describe('settleTab and closeTab', () => {
	async function fourCharges() {
		const o = await activeTab({ dollars: 2 });
		const id = o.opened.tab.id;
		await svc.chargeTab({ tabId: id, amountUnits: 100_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x10' });
		await svc.chargeTab({ tabId: id, amountUnits: 250_000n, creator: creatorB.address, creatorShareBps: 9500, memo: 'voice' });
		await svc.chargeTab({ tabId: id, amountUnits: 50_000n, memo: 'platform tts' });
		await svc.chargeTab({ tabId: id, amountUnits: 40_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat x4' });
		return { ...o, id };
	}

	it('waits below the threshold, then captures one group per creator when closing', async () => {
		const { id } = await fourCharges();
		const idle = await svc.settleTab({ tabId: id }, deps());
		expect(idle).toMatchObject({ settled: false, reason: 'below_threshold' });
		expect(escrow.calls.filter((c) => c.fn === 'capture')).toHaveLength(0);

		const r = await svc.settleTab({ tabId: id, closing: true }, deps());
		expect(r.settled).toBe(true);
		const [lo, hi] = [creatorA.address, creatorB.address].sort((x, y) => (x < y ? -1 : 1));
		const want = {
			[creatorA.address]: { amount: 140_000n, fee: 98_000n },
			[creatorB.address]: { amount: 250_000n, fee: 200_000n },
		};
		const captures = escrow.calls.filter((c) => c.fn === 'capture');
		expect(captures.map((c) => c.feeReceiver)).toEqual([lo, hi, ZERO]);
		for (const c of captures.slice(0, 2)) {
			expect(c.amount).toBe(want[c.feeReceiver].amount);
			expect(c.feeAmount).toBe(want[c.feeReceiver].fee);
		}
		expect(captures[2]).toMatchObject({ amount: 50_000n, feeAmount: 0n });
		const tab = await svc.getTab(id);
		expect(tab).toMatchObject({ captured_units: '440000', pending_units: '0', remaining_units: '1560000' });
		const stamped = await rows('select capture_tx from agent_tab_charges where tab_id = $1', [id]);
		expect(stamped.every((c) => /^0x[0-9a-f]{64}$/.test(c.capture_tx))).toBe(true);
	});

	it('settles on its own once pending reaches the threshold', async () => {
		process.env.AGENT_TAB_SETTLE_THRESHOLD_USD = '0.40';
		const { id } = await fourCharges();
		const r = await svc.settleTab({ tabId: id }, deps());
		expect(r.captures).toHaveLength(3);
	});

	it('leaves a failed capture pending for the next run', async () => {
		const { id } = await fourCharges();
		escrow.failNextCaptures(1);
		const first = await svc.settleTab({ tabId: id, closing: true }, deps());
		expect(first).toMatchObject({ failed: 1 });
		expect(first.captures).toHaveLength(2);
		const pending = await rows('select amount_units, captured_at from agent_tab_charges where tab_id = $1 and capture_tx is null', [id]);
		// Creator groups go first, lowest address first: that group's charges stay pending.
		const firstCreator = [creatorA.address, creatorB.address].sort((x, y) => (x < y ? -1 : 1))[0];
		const want = firstCreator === creatorA.address ? ['100000', '40000'] : ['250000'];
		expect(pending.map((p) => String(p.amount_units)).sort()).toEqual(want);
		expect(pending.every((p) => p.captured_at === null)).toBe(true);
		const second = await svc.settleTab({ tabId: id, closing: true }, deps());
		expect(second.captures).toHaveLength(1);
		expect((await svc.getTab(id)).captured_units).toBe('440000');
	});

	it('never captures again when the escrow record and ours disagree, and closing still voids', async () => {
		const { id, opened } = await fourCharges();
		const [{ payment_info: pi }] = await rows('select payment_info from agent_tabs where id = $1', [id]);
		const p = escrow.payments.get(paymentInfoHash({ ...pi, maxAmount: BigInt(pi.maxAmount), salt: BigInt(pi.salt) }, CHAIN));
		p.capturable -= 100_000n;
		p.refundable += 100_000n;
		const r = await svc.settleTab({ tabId: id, closing: true }, deps());
		expect(r).toMatchObject({ settled: false, reason: 'capture_drift' });
		expect(escrow.calls.filter((c) => c.fn === 'capture')).toHaveLength(0);
		const closed = await svc.closeTab({ tabId: opened.tab.id }, deps());
		expect(closed.tab.status).toBe('closed');
		expect(closed.void_tx).toMatch(/^0x/);
	});

	it('closes: captures what was used, voids the rest, and is idempotent', async () => {
		const { id } = await fourCharges();
		const closed = await svc.closeTab({ tabId: id }, deps());
		expect(closed.captures).toHaveLength(3);
		expect(closed.void_tx).toMatch(/^0x[0-9a-f]{64}$/);
		expect(closed.tab).toMatchObject({ status: 'closed', captured_units: '440000', pending_units: '0' });
		const order = escrow.calls.map((c) => c.fn);
		expect(order.lastIndexOf('capture')).toBeLessThan(order.indexOf('void'));
		const again = await svc.closeTab({ tabId: id }, deps());
		expect(again.void_tx).toBe(closed.void_tx);
		expect(escrow.calls.filter((c) => c.fn === 'void')).toHaveLength(1);
		await expect(svc.chargeTab({ tabId: id, amountUnits: 1n })).rejects.toMatchObject({ code: 'tab_not_active' });
	});

	it('closes a tab nobody signed without touching the chain', async () => {
		const { opened } = await openSigned();
		const closed = await svc.closeTab({ tabId: opened.tab.id }, deps());
		expect(closed).toMatchObject({ void_tx: null, tab: { status: 'closed' } });
		expect(escrow.calls).toEqual([]);
	});

	it('keeps a tab closing when a capture fails, so the sweep finishes it', async () => {
		const { id } = await fourCharges();
		escrow.failNextCaptures(1);
		await expect(svc.closeTab({ tabId: id }, deps())).rejects.toMatchObject({ status: 502, code: 'settle_failed' });
		expect((await svc.getTab(id)).status).toBe('closing');
		const summary = await svc.sweepTabs({}, deps());
		expect(summary.closed).toBeGreaterThanOrEqual(1);
		expect((await svc.getTab(id)).status).toBe('closed');
	});
});

describe('visitor access', () => {
	it('findActiveTab needs the right token, agent and enough time left', async () => {
		const { opened } = await activeTab();
		const { id } = opened.tab;
		await expect(svc.findActiveTab({ agentId: AGENT, tabId: id, token: opened.token })).resolves.toMatchObject({ id, status: 'active' });
		await expect(svc.findActiveTab({ agentId: AGENT, tabId: id, token: 'f'.repeat(64) })).resolves.toBeNull();
		await expect(svc.findActiveTab({ agentId: MARKUP_AGENT, tabId: id, token: opened.token })).resolves.toBeNull();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.now() + (24 * 60 - 9) * 60_000);
		await expect(svc.findActiveTab({ agentId: AGENT, tabId: id, token: opened.token })).resolves.toBeNull();
		await expect(svc.chargeTab({ tabId: id, amountUnits: 1n })).rejects.toMatchObject({ code: 'tab_expiring' });
	});

	it('parses the x-agent-tab header and checks access by token or session', async () => {
		const { opened } = await openSigned();
		const header = `${opened.tab.id}.${opened.token}`;
		expect(svc.parseAgentTabHeader(header)).toEqual({ tabId: opened.tab.id, token: opened.token });
		expect(svc.parseAgentTabHeader(`${opened.tab.id}.${opened.token}.x`)).toBeNull();
		expect(svc.parseAgentTabHeader('nope')).toBeNull();
		expect(await svc.canUseTab(opened.tab.id, { token: opened.token })).toBe(true);
		expect(await svc.canUseTab(opened.tab.id, { token: '0'.repeat(64) })).toBe(false);
		expect(await svc.canUseTab(opened.tab.id, { userId: '11111111-1111-4111-8111-111111111111' })).toBe(false);
	});
});

describe('tabLedger and the testnet limits', () => {
	it('lists each use, each payout with its treasury and fee legs, and what the void returned', async () => {
		const { opened } = await activeTab({ dollars: 1, agentId: MARKUP_AGENT });
		const id = opened.tab.id;
		const share = svc.markupShareBps(2500);
		await svc.chargeTab({ tabId: id, amountUnits: 125_000n, creator: owner.address, creatorShareBps: share, memo: 'openrouter/anthropic/claude-haiku-4.5', callId: `l-${id}-1` });
		await svc.chargeTab({ tabId: id, amountUnits: 3_333n, creator: owner.address, creatorShareBps: share, memo: 'openrouter/anthropic/claude-haiku-4.5', callId: `l-${id}-2` });
		await svc.settleTab({ tabId: id, closing: true }, deps());
		await svc.chargeTab({ tabId: id, amountUnits: 50_000n, memo: 'platform tts', callId: `l-${id}-3` });

		let ledger = await svc.tabLedger(id);
		expect(ledger.charges.map((c) => c.status)).toEqual(['paid', 'paid', 'pending']);
		expect(ledger.captures).toHaveLength(1);
		const fee = (125_000n * BigInt(share)) / 10_000n + (3_333n * BigInt(share)) / 10_000n;
		const capture = escrow.calls.find((c) => c.fn === 'capture');
		expect(capture.feeAmount).toBe(fee);
		expect(ledger.captures[0]).toMatchObject({
			amount_units: '128333',
			fee_units: fee.toString(),
			receiver_units: (128_333n - fee).toString(),
			fee_receiver: owner.address,
			receiver: treasury.address,
			charges: 2,
		});
		expect(ledger.captures[0].url).toBe(`https://sepolia.basescan.org/tx/${ledger.captures[0].tx}`);
		expect(ledger.returned_units).toBe('0');

		await svc.closeTab({ tabId: id }, deps());
		ledger = await svc.tabLedger(id);
		expect(ledger.captures).toHaveLength(2);
		expect(ledger.captures[1]).toMatchObject({ amount_units: '50000', fee_units: '0', fee_receiver: null, receiver_units: '50000' });
		expect(ledger.returned_units).toBe((1_000_000n - 128_333n - 50_000n).toString());
		expect(ledger.returned_usd).toBe('$0.821667');
		await expect(svc.tabLedger('00000000-0000-4000-8000-000000000000')).resolves.toBeNull();
	});

	it('caps a Base Sepolia tab at $2 and 20 uses unless the env says otherwise, and Base at $50 with no use cap', async () => {
		delete process.env.AGENT_TAB_MAX_USD;
		delete process.env.AGENT_TAB_MAX_CHARGES;
		expect(svc.agentTabConfig()).toMatchObject({ maxUnits: 2_000_000n, maxCharges: 20 });
		await expect(svc.openTab({ agentId: AGENT, payer: fresh().address, maxUnits: 2_000_001n })).rejects.toMatchObject({ code: 'bad_amount', max_usd: '$2.00' });
		process.env.AGENT_TAB_CHAIN_ID = '8453';
		expect(svc.agentTabConfig()).toMatchObject({ maxUnits: 50_000_000n, maxCharges: 0 });
		process.env.AGENT_TAB_CHAIN_ID = String(CHAIN);
		process.env.AGENT_TAB_MAX_CHARGES = '3';
		try {
			const { opened } = await activeTab({ dollars: 1 });
			const id = opened.tab.id;
			for (let i = 0; i < 3; i++) await svc.chargeTab({ tabId: id, amountUnits: 1_000n, memo: 'chat' });
			await expect(svc.chargeTab({ tabId: id, amountUnits: 1_000n, memo: 'chat' })).rejects.toMatchObject({ status: 409, code: 'tab_use_limit' });
			await expect(svc.findActiveTab({ agentId: AGENT, tabId: id, token: opened.token })).resolves.toBeNull();
		} finally {
			delete process.env.AGENT_TAB_MAX_CHARGES;
		}
	});
});

describe('sweepTabs', () => {
	it('expires unsigned tabs, settles over-threshold tabs and closes tabs near expiry', async () => {
		await rows(`update agent_tabs set status = 'closed' where status in ('opened', 'active', 'closing')`);
		const unsigned = await openSigned();
		const busy = await activeTab({ dollars: 2 });
		await svc.chargeTab({ tabId: busy.opened.tab.id, amountUnits: 600_000n, creator: creatorA.address, creatorShareBps: 5000 });
		const ending = await activeTab({ dollars: 2 });
		await svc.chargeTab({ tabId: ending.opened.tab.id, amountUnits: 10_000n });

		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.now() + 16 * 60_000);
		await rows(`update agent_tabs set expires_at = now() + interval '5 minutes' where id = $1`, [ending.opened.tab.id]);
		const logs = [];
		const spy = vi.spyOn(console, 'log').mockImplementation((l) => logs.push(JSON.parse(l)));
		const summary = await svc.sweepTabs({}, deps());
		spy.mockRestore();

		expect(summary).toMatchObject({ configured: true, scanned: 3, settled: 1, closed: 1, expired: 1, failed: 0 });
		expect((await svc.getTab(unsigned.opened.tab.id)).status).toBe('expired');
		expect(await svc.getTab(busy.opened.tab.id)).toMatchObject({ status: 'active', captured_units: '600000' });
		expect(await svc.getTab(ending.opened.tab.id)).toMatchObject({ status: 'closed', captured_units: '10000' });
		expect(logs.map((l) => l.event)).toEqual(['agent_tab.sweep', 'agent_tab.sweep', 'agent_tab.sweep']);
	});

	it('one failing tab never stops the rest', async () => {
		await rows(`update agent_tabs set status = 'closed' where status in ('opened', 'active', 'closing')`);
		process.env.AGENT_TAB_SETTLE_THRESHOLD_USD = '0.10';
		const a = await activeTab({ dollars: 1 });
		const b = await activeTab({ dollars: 1 });
		await svc.chargeTab({ tabId: a.opened.tab.id, amountUnits: 200_000n });
		await svc.chargeTab({ tabId: b.opened.tab.id, amountUnits: 200_000n });
		const realState = escrow.state;
		let calls = 0;
		escrow.state = async (pi) => {
			calls += 1;
			if (calls === 1) throw new Error('rpc down');
			return realState(pi);
		};
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const summary = await svc.sweepTabs({}, deps());
		spy.mockRestore();
		expect(summary).toMatchObject({ scanned: 2, settled: 1, failed: 1 });
	});

	it('does nothing when Agent Tab is off', async () => {
		delete process.env.AGENT_TAB_OPERATOR_KEY;
		await expect(svc.sweepTabs({}, deps())).resolves.toMatchObject({ configured: false, scanned: 0 });
	});
});
