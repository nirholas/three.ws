// A visitor's Agent Tab paying for their messages to an agent (openAgentCharge in
// api/_lib/ai-billing.js), with the owner's markup, against the production schema
// in an in-process Postgres. Tabs are opened and signed for real (fresh keys,
// real EIP-712 signatures) through the tab service; only the escrow is the
// in-memory one the service test uses, so no RPC is needed.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { paymentInfoHash } from '../api/_lib/agent-tab/escrow.js';
import { normalizeCharge } from '../api/_lib/agent-tab/meter.js';

const db = vi.hoisted(() => ({ sql: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const sql = (...args) => db.sql(...args);
	// PGlite is one connection; queue transactions the way separate Postgres
	// connections and the row lock would order them.
	let queue = Promise.resolve();
	sql.transaction = (queries) => {
		const run = queue.then(() => db.sql.transaction(queries));
		queue = run.catch(() => {});
		return run;
	};
	return { ...(await importOriginal()), sql };
});
const notices = vi.hoisted(() => []);
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: async (userId, type, payload) => notices.push({ userId, type, payload }) }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));

const { openAgentCharge, priceAiCall, tabChargeUnits } = await import('../api/_lib/ai-billing.js');
const { resolveAiCharge } = await import('../api/_lib/pricing/ai-charges.js');
const { creditAccount, getCreditAccount } = await import('../api/_lib/credits.js');
const svc = await import('../api/_lib/agent-tab/service.js');
const { readTabHeader, tabOutcomeHeader } = await import('../api/_lib/agent-tab/header.js');
const { normalizeTabSettings, tabSettingsCard } = await import('../api/_lib/agent-tab/owner-settings.js');

const CHAIN = 84532;
const CLAUDE = { provider: 'anthropic', model: 'claude-opus-5' }; // $5 in, $25 out per million, sold at 1.2x
const FREE = { provider: 'groq', model: 'qwen/qwen3.8-27b' };
const TOKENS = { input: 1_000, output: 1_000 }; // $0.036 to the visitor before any markup
const fresh = () => privateKeyToAccount(generatePrivateKey());
const operatorKey = generatePrivateKey();
const treasury = fresh();

/** The escrow's books for the payments this operator touches (same as tests/agent-tab-service.test.js). */
function memoryEscrow() {
	const payments = new Map();
	const key = (pi) => paymentInfoHash(pi, CHAIN);
	let n = 0;
	const tx = () => `0x${(++n).toString(16).padStart(64, '0')}`;
	return {
		async state(pi) {
			const p = payments.get(key(pi));
			return { hasCollectedPayment: Boolean(p), capturableAmount: p?.capturable ?? 0n, refundableAmount: p?.refundable ?? 0n };
		},
		async authorize(pi) {
			payments.set(key(pi), { capturable: pi.maxAmount, refundable: 0n });
			return { hash: tx() };
		},
	};
}

const ENV = {
	AGENT_TAB_OPERATOR_KEY: operatorKey,
	AGENT_TAB_TREASURY: treasury.address,
	AGENT_TAB_CHAIN_ID: String(CHAIN),
	AGENT_TAB_RPC_URL: 'http://127.0.0.1:1',
};

let pg;
let ownerId;
let escrow;
const newUser = async () => (await db.sql`insert into users (email) values (${`${randomUUID()}@example.test`}) returning id`)[0].id;
const fund = (amountUsd, id = ownerId) => creditAccount({ userId: id, amountUsd, idempotencyKey: randomUUID() });
const balance = async (id = ownerId) => (await getCreditAccount(id)).balanceUsd;
const agentOf = async (meta = {}, wallet = null) => {
	const [row] = await db.sql`
		insert into agent_identities (user_id, name, meta, wallet_address)
		values (${ownerId}, 'Scout', ${JSON.stringify(meta)}::jsonb, ${wallet})
		returning id, user_id, name, meta
	`;
	return row;
};
const chargesOf = (tabId) => db.sql`select * from agent_tab_charges where tab_id = ${tabId} order by id`;

/** Open a tab for a fresh visitor, sign it, activate it. Returns the header the embed sends. */
async function openTab(agent, dollars = 2) {
	const payer = fresh();
	const opened = await svc.openTab({ agentId: agent.id, payer: payer.address, maxUnits: BigInt(Math.round(dollars * 1e6)) });
	const t = opened.typedData;
	const signature = await payer.signTypedData({ domain: t.domain, types: { ReceiveWithAuthorization: t.types.ReceiveWithAuthorization }, primaryType: t.primaryType, message: t.message });
	const tab = await svc.activateTab({ tabId: opened.tab.id, signature }, { operator: escrow });
	expect(tab.status).toBe('active');
	return readTabHeader({ headers: { 'x-agent-tab': `${opened.tab.id}.${opened.token}` } });
}

beforeAll(async () => {
	({ pg } = await createFullSchemaDb());
	db.sql = createPgliteSql({ pg }).sql;
}, 300_000);
afterAll(() => {
	for (const k of Object.keys(ENV)) delete process.env[k];
	return pg.close();
});
beforeEach(async () => {
	for (const [k, v] of Object.entries(ENV)) process.env[k] = v;
	delete process.env.AGENT_TAB_MAX_FEE_BPS;
	notices.length = 0;
	escrow = memoryEscrow();
	ownerId = await newUser();
});

describe('markup math', () => {
	it('adds the markup to the price and rounds the visitor price up to the USDC unit', () => {
		expect(tabChargeUnits(0.036, 0)).toBe(36_000n);
		expect(tabChargeUnits(0.036, 1000)).toBe(39_600n);
		expect(tabChargeUnits(0.036, 10_000)).toBe(72_000n);
		expect(tabChargeUnits(0.000001, 2500)).toBe(2n); // 1.25 units, up to 2
		expect(tabChargeUnits(0.000123, 3333)).toBe(164n); // 163.9959 up to 164
	});

	it('pays the owner the markup as a capture fee and never leaves the platform less than its price', () => {
		expect(svc.markupShareBps(0)).toBe(0);
		expect(svc.markupShareBps(1000)).toBe(909);
		expect(svc.markupShareBps(2500)).toBe(2000);
		expect(svc.markupShareBps(10_000)).toBe(5000);
		for (const priceUnits of [1, 7, 999, 36_000, 123_457]) {
			for (const bps of [0, 1, 999, 1000, 2500, 3333, 10_000]) {
				const units = tabChargeUnits(priceUnits / 1e6, bps);
				const owner = (units * BigInt(svc.markupShareBps(bps))) / 10_000n;
				expect(units - owner).toBeGreaterThanOrEqual(BigInt(priceUnits));
				expect(owner).toBeLessThanOrEqual((BigInt(priceUnits) * BigInt(bps) + 9_999n) / 10_000n);
			}
		}
	});

	it('clamps the owner share to the fee the visitor signed for', () => {
		const pi = { maxFeeBps: 3000 };
		const n = normalizeCharge(pi, { held: 1_000_000n }, { amount: 1000n, creator: fresh().address, creatorShareBps: svc.markupShareBps(10_000) });
		expect(n.creatorShareBps).toBe(3000);
	});
});

describe("a visitor's tab", () => {
	it('pays for the visitor instead of the owner, with no credit hold', async () => {
		await fund(5);
		const agent = await agentOf({ inference_budget: { daily_usd: 1, monthly_usd: null } });
		const tab = await openTab(agent);
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE, inputTokens: 1_000 });
		expect(charge).toMatchObject({ billed: true, payer: 'tab', tabId: tab.id });
		expect(tab.outcome).toMatchObject({ status: 'billing', tab_id: tab.id });
		// Nothing is set aside from the owner's credits while the reply runs.
		expect(await balance()).toBe(5);
		const bill = await charge.settle({ ...CLAUDE, ...TOKENS, callId: 'call-1' });
		await charge.close();
		expect(bill.chargedUsd).toBe(0.036);
		expect(bill.tab).toMatchObject({ id: tab.id, charged_usd: 0.036, remaining_usd: '$1.964' });
		expect(tab.outcome).toMatchObject({ status: 'charged', charged_usd: 0.036 });
		expect(await balance()).toBe(5);
		const [row] = await chargesOf(tab.id);
		expect(row).toMatchObject({ amount_units: '36000', creator: null, creator_share_bps: 0, memo: 'anthropic/claude-opus-5', call_id: 'call-1' });
		// A retry of the same call records nothing new.
		await charge.settle({ ...CLAUDE, ...TOKENS, callId: 'call-1' });
		expect(await chargesOf(tab.id)).toHaveLength(1);
	});

	it('adds the owner markup and names the owner payout address on each charge', async () => {
		const payout = fresh().address;
		const agent = await agentOf({ tab: { markup_bps: 2500, payout_address: payout } });
		const tab = await openTab(agent);
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE });
		await charge.settle({ ...CLAUDE, ...TOKENS, callId: randomUUID() });
		const [row] = await chargesOf(tab.id);
		expect(row).toMatchObject({ amount_units: '45000', creator: payout, creator_share_bps: 2000 });
	});

	it('keeps the markup a tab was opened with when the owner changes it later', async () => {
		const payout = fresh().address;
		const agent = await agentOf({ tab: { markup_bps: 1000, payout_address: payout } });
		const tab = await openTab(agent);
		await db.sql`update agent_identities set meta = ${JSON.stringify({ tab: { markup_bps: 10_000, payout_address: payout } })}::jsonb where id = ${agent.id}`;
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE });
		await charge.settle({ ...CLAUDE, ...TOKENS });
		expect((await chargesOf(tab.id))[0]).toMatchObject({ amount_units: '39600', creator_share_bps: 909 });
	});

	it('falls back to the agent payout wallet, and charges no markup with no EVM address at all', async () => {
		const wallet = fresh().address;
		const withWallet = await agentOf({ tab: { markup_bps: 2500 } }, wallet);
		const tabA = await openTab(withWallet);
		await (await openAgentCharge({ agent: withWallet, callerId: null, tab: tabA, ...CLAUDE })).settle({ ...CLAUDE, ...TOKENS });
		expect((await chargesOf(tabA.id))[0]).toMatchObject({ amount_units: '45000', creator: wallet });

		const noAddress = await agentOf({ tab: { markup_bps: 2500 } });
		const tabB = await openTab(noAddress);
		await (await openAgentCharge({ agent: noAddress, callerId: null, tab: tabB, ...CLAUDE })).settle({ ...CLAUDE, ...TOKENS });
		expect((await chargesOf(tabB.id))[0]).toMatchObject({ amount_units: '36000', creator: null, creator_share_bps: 0 });
	});

	it('charges what answered when a cheaper model stepped in, and nothing for a free one', async () => {
		const agent = await agentOf();
		const tab = await openTab(agent);
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE });
		expect(await charge.settle({ ...FREE, ...TOKENS })).toMatchObject({ chargedUsd: 0 });
		const sonnet = { provider: 'anthropic', model: 'claude-sonnet-5' };
		const bill = await charge.settle({ ...sonnet, ...TOKENS });
		const expected = priceAiCall({ rule: resolveAiCharge(sonnet), ...sonnet, ...TOKENS });
		expect(bill.chargedUsd).toBeCloseTo(expected, 6);
		expect(bill.chargedUsd).toBeLessThan(0.036);
	});

	it('falls back to the owner rules when the tab cannot cover the call, and says so', async () => {
		const agent = await agentOf();
		const tab = await openTab(agent, 0.5);
		// 2,000 output tokens of Claude are about $0.06, so ask for far more input than $0.50 covers.
		const big = { ...CLAUDE, inputTokens: 200_000 };
		expect(await openAgentCharge({ agent, callerId: null, tab, ...big })).toBeNull();
		expect(tab.outcome).toMatchObject({ status: 'exhausted', remaining_usd: '$0.50' });
		expect(notices).toMatchObject([{ type: 'agent_model_unfunded', payload: { reason: 'no_budget' } }]);

		await fund(5);
		const budgeted = await agentOf({ inference_budget: { daily_usd: 5, monthly_usd: null } });
		const tab2 = await openTab(budgeted, 0.5);
		const charge = await openAgentCharge({ agent: budgeted, callerId: null, tab: tab2, ...big });
		expect(charge.billed).toBe(true);
		expect(charge.payer).toBeUndefined();
		await charge.settle({ ...CLAUDE, ...TOKENS });
		await charge.close();
		expect(await balance()).toBeCloseTo(4.964, 6);
		expect(await chargesOf(tab2.id)).toHaveLength(0);
	});

	it('does not charge a tab past what is left when a reply ran longer than expected', async () => {
		const agent = await agentOf();
		const tab = await openTab(agent, 0.5);
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE });
		const bill = await charge.settle({ ...CLAUDE, input: 0, output: 40_000 }); // $1.20
		expect(bill.chargedUsd).toBe(0);
		expect(tab.outcome).toMatchObject({ status: 'exhausted' });
		expect(await chargesOf(tab.id)).toHaveLength(0);
	});

	it('ignores a tab that is not open for this agent, or a wrong token', async () => {
		const agent = await agentOf();
		const other = await agentOf();
		const tab = await openTab(other);
		expect(await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE })).toBeNull();
		expect(tab.outcome).toMatchObject({ status: 'inactive' });
		const forged = { ...(await openTab(agent)), token: 'f'.repeat(64), outcome: null };
		expect(await openAgentCharge({ agent, callerId: null, tab: forged, ...CLAUDE })).toBeNull();
		expect(forged.outcome).toMatchObject({ status: 'inactive' });
	});

	it('leaves the owner talking to their own agent exactly as before', async () => {
		await fund(5);
		const agent = await agentOf();
		const tab = await openTab(agent);
		const charge = await openAgentCharge({ agent, callerId: ownerId, tab, ...CLAUDE });
		expect(charge.payer).toBeUndefined();
		await charge.settle({ ...CLAUDE, ...TOKENS });
		await charge.close();
		expect(await balance()).toBeCloseTo(4.964, 6);
		expect(tab.outcome).toBeNull();
		expect(await chargesOf(tab.id)).toHaveLength(0);
	});

	it('never bills a tab for a free model, so a crisis or any free reply still costs nobody', async () => {
		const agent = await agentOf();
		const tab = await openTab(agent);
		const charge = await openAgentCharge({ agent, callerId: null, tab, ...FREE });
		expect(charge.billed).toBe(false);
		await charge.settle({ ...FREE, ...TOKENS });
		expect(await chargesOf(tab.id)).toHaveLength(0);
	});

	it('is ignored while Agent Tab is off, and the reply says so', async () => {
		const agent = await agentOf();
		const tab = await openTab(agent);
		delete process.env.AGENT_TAB_OPERATOR_KEY;
		expect(await openAgentCharge({ agent, callerId: null, tab, ...CLAUDE })).toBeNull();
		expect(tab.outcome).toEqual({ status: 'off' });
		const headers = {};
		tabOutcomeHeader({ setHeader: (k, v) => (headers[k] = v) }, tab);
		expect(headers).toEqual({ 'x-agent-tab-status': 'off' });
	});
});

describe('what an embed reads before it offers a tab', () => {
	it('shows the chain, the ceiling limits and the markup a tab would carry', async () => {
		const agent = await agentOf({ tab: { markup_bps: 2500, payout_address: fresh().address } });
		expect(await svc.agentTabTerms(agent.id)).toEqual({
			chain_id: CHAIN,
			chain_name: 'Base Sepolia',
			usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
			explorer: 'https://sepolia.basescan.org',
			min_usd: 0.5,
			max_usd: 2,
			max_uses: 20,
			markup_bps: 2500,
			hours: 24,
		});
		const noPayout = await agentOf({ tab: { markup_bps: 2500 } });
		expect((await svc.agentTabTerms(noPayout.id)).markup_bps).toBe(0);
		await expect(svc.agentTabTerms(randomUUID())).rejects.toMatchObject({ status: 404 });
		delete process.env.AGENT_TAB_TREASURY;
		await expect(svc.agentTabTerms(agent.id)).rejects.toMatchObject({ status: 503, code: 'agent_tab_not_configured' });
	});
});

describe('the x-agent-tab header', () => {
	it('reads <tab id>.<token> and refuses anything else', () => {
		const id = randomUUID();
		const token = 'a'.repeat(64);
		expect(readTabHeader({ headers: { 'x-agent-tab': `${id}.${token}` } })).toEqual({ id, token, outcome: null });
		expect(readTabHeader({ headers: { 'x-agent-tab': `${id}.${token}.x` } })).toBeNull();
		expect(readTabHeader({ headers: { 'x-agent-tab': `${id}.short` } })).toBeNull();
		expect(readTabHeader({ headers: {} })).toBeNull();
	});
});

describe('owner settings', () => {
	it('validates the markup and checksums the payout address', () => {
		const a = fresh().address;
		expect(normalizeTabSettings({ markup_bps: 2500, payout_address: a.toLowerCase() })).toEqual({ markup_bps: 2500, payout_address: a });
		expect(normalizeTabSettings({ markup_bps: 0 })).toEqual({ markup_bps: 0 });
		expect(normalizeTabSettings(null)).toBeNull();
		for (const bad of [{ markup_bps: -1 }, { markup_bps: 10_001 }, { markup_bps: 12.5 }, {}, { markup_bps: 100, payout_address: '0x1234' }, 'x']) {
			expect(() => normalizeTabSettings(bad)).toThrow(expect.objectContaining({ status: 400 }));
		}
		process.env.AGENT_TAB_MAX_FEE_BPS = '1000';
		expect(() => normalizeTabSettings({ markup_bps: 2500 })).toThrow(/larger than a tab can carry/);
	});

	it('shows the owner what one message costs a visitor and where the markup goes', async () => {
		const payout = fresh().address;
		const card = await tabSettingsCard({ agentId: randomUUID(), meta: { tab: { markup_bps: 2500, payout_address: payout } }, models: ['google/gemma-4-31b-it:free', 'claude-opus-5'] });
		expect(card).toMatchObject({
			enabled: true,
			markup_bps: 2500,
			effective_markup_bps: 2500,
			payout: { address: payout, source: 'setting' },
			example: { model: 'claude-opus-5', price_usd: 0.021, visitor_usd: 0.02625, owner_usd: 0.00525 },
		});
		const none = await tabSettingsCard({ agentId: randomUUID(), meta: { tab: { markup_bps: 2500 } }, models: ['claude-opus-5'] });
		expect(none).toMatchObject({ effective_markup_bps: 0, payout: { address: null }, example: { visitor_usd: 0.021, owner_usd: 0 } });
	});
});
