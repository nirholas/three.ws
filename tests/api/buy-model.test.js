// Buying a model from /models: the 10% fee is quoted, stamped on the purchase,
// checked on-chain with the seller's transfer, and recorded only when it was paid.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { Keypair } from '@solana/web3.js';

process.env.PURCHASE_RECEIPT_KEY ||= 'test-purchase-receipt-key-0123456789abcdef';
const h = vi.hoisted(() => ({ rows: [], calls: [], fees: [], verify: null, verified: [] }));

vi.mock('../../api/_lib/auth.js', () => ({
	getSessionUser: async () => ({ id: 'aaaa0000-0000-0000-0000-000000000001' }),
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));
vi.mock('../../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../../api/_lib/db.js', () => ({
	sql: async (strings, ...values) => {
		const text = strings.join('?');
		h.calls.push({ text, values });
		return h.rows.find(([re]) => re.test(text))?.[1] ?? [];
	},
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../../api/_lib/rate-limit.js', () => {
	const ok = async () => ({ success: true });
	return { limits: { authIp: ok, widgetRead: ok, agentBuy: ok }, clientIp: () => '127.0.0.1' };
});
vi.mock('../../api/_lib/notify.js', () => ({ insertNotification: async () => {} }));
vi.mock('../../api/_lib/referrals.js', () => ({ normalizeReferralCode: () => null }));
vi.mock('../../api/_lib/solana/connection.js', () => ({ solanaConnection: () => ({}) }));
vi.mock('../../api/_lib/platform-fee-events.js', () => ({ recordPlatformFee: async (ev) => void h.fees.push(ev) }));
vi.mock('../../api/_lib/purchase-confirm.js', () => ({
	verifySplitPayment: async (...args) => (h.verified.push(args), h.verify),
}));

const { default: handler } = await import('../../api/marketplace/buy-asset.js');

const TREASURY = Keypair.generate().publicKey.toBase58();
const PAYOUT = Keypair.generate().publicKey.toBase58();
const REF = Keypair.generate().publicKey.toBase58();
const ITEM = '11111111-2222-4333-8444-555555555555';
const SELLER = 'bbbb0000-0000-0000-0000-000000000001';

async function post(url, body) {
	const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
	Object.assign(req, { method: 'POST', url, headers: { host: 'x', 'content-type': 'application/json' } });
	const res = { statusCode: 200, body: '', setHeader() {}, getHeader() {}, removeHeader() {}, end(c) { this.body += c || ''; this.writableEnded = true; } };
	await handler(req, res);
	return { status: res.statusCode, ...JSON.parse(res.body) };
}

const inserted = () => JSON.parse(h.calls.find((c) => /INSERT INTO asset_purchases/.test(c.text)).values.at(-1));

function forSale(metadata) {
	h.rows = [
		[/FROM asset_prices/, [{ amount: '4990000', currency_mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', chain: 'solana', mint_decimals: 6, owner_user_id: SELLER }]],
		[/FROM model_listings/, [{ user_id: SELLER, title: 'Vase' }]],
		[/FROM agent_payout_wallets/, [{ address: PAYOUT }]],
		[/INSERT INTO asset_purchases/, [{ reference: REF, amount: '4990000', currency_mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', chain: 'solana', metadata }]],
	];
}

const FEE = { mint_decimals: 6, fee_amount: '499000', fee_wallet: TREASURY, fee_bps: 1000 };

beforeEach(() => {
	Object.assign(h, { rows: [], calls: [], fees: [], verify: null, verified: [] });
	vi.stubEnv('MARKETPLACE_PLATFORM_FEE_WALLET', TREASURY);
	vi.stubEnv('MARKETPLACE_PLATFORM_FEE_BPS', '');
	vi.stubEnv('MODEL_SALES_FEE_BPS', '');
	vi.stubEnv('MODEL_SALES_ENABLED', 'true');
});

describe('checkout', () => {
	it('starts no purchase while selling is switched off', async () => {
		forSale(FEE);
		vi.stubEnv('MODEL_SALES_ENABLED', '');
		const out = await post('/api/marketplace/buy-asset', { item_type: 'model', item_id: ITEM });
		expect(out.status).toBe(404);
		expect(h.calls.some((c) => /INSERT INTO asset_purchases/.test(c.text))).toBe(false);
	});

	it('splits the price: the seller gets 90%, three.ws 10%, the buyer pays the listed price', async () => {
		forSale(FEE);
		const { status, data } = await post('/api/marketplace/buy-asset', { item_type: 'model', item_id: ITEM });
		expect(status).toBe(201);
		expect(inserted()).toEqual(FEE);
		expect(data).toMatchObject({ amount: '4990000', creator_amount: '4491000', recipient: PAYOUT, fee: { recipient: TREASURY, amount: '499000', bps: 1000 } });
	});

	it('does not start charging the other asset kinds', async () => {
		forSale({ mint_decimals: 6 });
		h.rows.unshift([/FROM avatars/, [{ user_id: SELLER, name: 'A' }]]);
		const { data } = await post('/api/marketplace/buy-asset', { item_type: 'avatar', item_id: ITEM });
		expect(inserted()).toEqual({ mint_decimals: 6 });
		expect(data.fee).toBeUndefined();
	});

	it('will not sell a model that is not live and for sale', async () => {
		forSale(FEE);
		h.rows[1][1] = [];
		expect((await post('/api/marketplace/buy-asset', { item_type: 'model', item_id: ITEM })).status).toBe(404);
	});
});

describe('confirm', () => {
	const purchase = [/FROM asset_purchases/, [{ id: 'p1', buyer_user_id: 'b', item_type: 'model', item_id: ITEM, seller_user_id: SELLER, status: 'pending', amount: '4990000', currency_mint: 'm', chain: 'solana', reference: REF, payout_address: PAYOUT, metadata: FEE }]];
	const confirm = () => post(`/api/marketplace/buy-asset/${REF}/confirm`);
	const confirmed = () => h.calls.some((c) => /SET status = 'confirmed'/.test(c.text));
	beforeEach(() => (h.rows = [purchase, [/UPDATE asset_purchases/, [{ id: 'p1' }]]]));

	it('checks both transfers against the stamped wallet and records the fee', async () => {
		h.verify = { status: 'confirmed', txSignature: 'sig', feeTaken: '499000', feeWallet: TREASURY };
		expect((await confirm()).data.status).toBe('confirmed');
		expect(h.verified[0]).toEqual([expect.objectContaining({ priceAtomics: '4990000', feeAtomics: '499000', feeWallet: TREASURY, decimals: 6 }), PAYOUT]);
		expect(h.fees).toEqual([expect.objectContaining({ source: 'model_purchase', sourceRef: 'p1', amountAtomics: '499000' })]);
		expect(confirmed()).toBe(true);
	});

	it('records no fee when none was paid', async () => {
		h.verify = { status: 'confirmed', txSignature: 'sig', feeTaken: '0', feeWallet: null };
		await confirm();
		expect(h.fees).toEqual([]);
		expect(confirmed()).toBe(true);
	});

	it('grants nothing on a wrong or missing payment', async () => {
		h.verify = { status: 'mismatch', message: 'short' };
		expect((await confirm()).status).toBe(409);
		h.verify = { status: 'pending' };
		expect((await confirm()).data.status).toBe('pending');
		expect(confirmed()).toBe(false);
	});
});
