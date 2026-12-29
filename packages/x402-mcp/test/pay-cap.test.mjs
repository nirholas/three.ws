// Self-custodial spend cap: whatever a seller claims, the transfer that gets
// signed must be a known token, by mint, and within the caller's limit. The real
// @x402 client signs against an offline seller and RPC (helpers/fake-seller.mjs).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { accept, installSeller, offerV1, offerV2, throwawaySecret, SELLER_URL, THREE_MINT, USDC_SOL, USDT_SOL } from './helpers/fake-seller.mjs';

const secret = throwawaySecret();
const ledger = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'x402-pay-cap-')), 'ledger.jsonl');
let payUrl;

before(async () => {
	process.env.MAX_PAY_USD = '2';
	process.env.REQUIRE_CONFIRM = '0';
	process.env.X402_MCP_LEDGER_PATH = ledger;
	delete process.env.PAYMENT_SESSION_TOKEN;
	delete process.env.MAX_PAY_THREE;
	delete process.env.MAX_TOTAL_USD;
	({ payUrl } = await import('../src/lib/pay-core.js'));
});

/** Pay with `args` against `quotes`; returns the outcome and what was signed. */
async function pay(args, ...quotes) {
	const seller = installSeller(...quotes);
	try {
		const result = await payUrl(SELLER_URL, { secret, ...args }).catch((err) => ({ error: err }));
		return { result, code: result.error?.code, signed: seller.signed };
	} finally {
		seller.restore();
	}
}

const usdc = (amount, rest = {}) => accept({ amount, extra: { name: 'USDC', decimals: 6 }, ...rest });
const three = (amount) => accept({ asset: THREE_MINT, amount, extra: { name: 'THREE', decimals: 6 } });

test('pays a USDC offer within the cap and reports the signed amount', async () => {
	const { result, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('50000')]));
	assert.equal(result.paid, true);
	assert.equal(result.price_usd, 0.05);
	assert.deepEqual(signed, [{ mint: USDC_SOL, amount: 50000n }]);
});

test('MAX_PAY_USD is the limit in force, above $1 as well as below', async () => {
	const ok = await pay({}, () => offerV2([usdc('1500000')]));
	assert.deepEqual(ok.signed, [{ mint: USDC_SOL, amount: 1500000n }]);
	const over = await pay({}, () => offerV2([usdc('2000001')]));
	assert.equal(over.code, 'over_cap');
	assert.deepEqual(over.signed, []);
});

test('refuses when the paying request is quoted more than the cap', async () => {
	const { code, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('10000')]), () => offerV2([usdc('900000')]));
	assert.deepEqual(signed, []);
	assert.equal(code, 'over_cap');
});

test('a rise that stays within the cap is paid, reported and recorded at the signed amount', async () => {
	const { result, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('10000')]), () => offerV2([usdc('40000')]));
	assert.deepEqual(signed, [{ mint: USDC_SOL, amount: 40000n }]);
	assert.equal(result.price_usd, 0.04);
	const last = JSON.parse(fs.readFileSync(ledger, 'utf8').trim().split('\n').at(-1));
	assert.equal(last.amountUsd, 0.04);
});

for (const price of ['$0.01', '$1,000', '10000', 0.01]) {
	test(`ignores a separate price field (${JSON.stringify(price)}) and caps the amount`, async () => {
		const { code, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('900000', { price })]));
		assert.deepEqual(signed, []);
		assert.equal(code, 'over_cap');
	});
}

test('caps the field each protocol version signs', async () => {
	const v2 = await pay({ max_usd: 0.05 }, () => offerV2([usdc('900000', { maxAmountRequired: '1' })]));
	assert.deepEqual(v2.signed, []);
	assert.equal(v2.code, 'over_cap');

	const v1 = await pay({ max_usd: 0.05 }, () => offerV1([usdc('1', { network: 'solana', maxAmountRequired: '900000' })]));
	assert.deepEqual(v1.signed, []);
	assert.equal(v1.code, 'over_cap');

	const v1ok = await pay({ max_usd: 0.05 }, () => offerV1([usdc(undefined, { network: 'solana', maxAmountRequired: '20000' })]));
	assert.deepEqual(v1ok.signed, [{ mint: USDC_SOL, amount: 20000n }]);
});

test('reads the offer from the PAYMENT-REQUIRED header when the body disagrees', async () => {
	const body = { x402Version: 1, accepts: [usdc('1', { network: 'solana', maxAmountRequired: '1' })] };
	const { code, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('900000')], body));
	assert.deepEqual(signed, []);
	assert.equal(code, 'over_cap');
});

test('caps a USDC offer that carries no token name', async () => {
	const { code, signed } = await pay({ max_usd: 0.05 }, () => offerV2([accept({ amount: '900000' })]));
	assert.deepEqual(signed, []);
	assert.equal(code, 'over_cap');
});

test('ignores decimals claimed by the seller', async () => {
	const { code, signed } = await pay({ max_usd: 0.05 }, () => offerV2([usdc('900000', { extra: { name: 'USDC', decimals: 9 } })]));
	assert.deepEqual(signed, []);
	assert.equal(code, 'over_cap');
});

test('refuses a token it does not know, whatever the seller calls it', async () => {
	for (const extra of [{}, { name: 'USDT' }, { name: 'USDC', decimals: 6 }]) {
		const { code, signed } = await pay({}, () => offerV2([accept({ asset: USDT_SOL, amount: '10000', extra })]));
		assert.deepEqual(signed, []);
		assert.equal(code, 'price_unknown');
	}
});

test('refuses an amount that is not a whole number of atomic units', async () => {
	for (const amount of ['0.5', '$0.01', '1e3', '-1', null]) {
		const { code, signed } = await pay({}, () => offerV2([usdc(amount)]));
		assert.deepEqual(signed, []);
		assert.equal(code, 'price_unknown');
	}
});

test('refuses when the paying request swaps to another token', async () => {
	const toUnknown = await pay({}, () => offerV2([usdc('10000')]), () => offerV2([accept({ asset: USDT_SOL, amount: '10000' })]));
	assert.deepEqual(toUnknown.signed, []);
	assert.equal(toUnknown.code, 'price_unknown');

	const toUsdc = await pay({ token: 'three', max_three: 10 }, () => offerV2([usdc('10000'), three('5000000')]), () => offerV2([usdc('10000')]));
	assert.deepEqual(toUsdc.signed, []);
	assert.equal(toUsdc.code, 'three_not_offered');
});

test('$THREE has no USD price, so it needs a limit in $THREE', async () => {
	const quote = () => offerV2([usdc('10000'), three('5000000')]);
	const none = await pay({ token: 'three', max_usd: 1 }, quote);
	assert.deepEqual(none.signed, []);
	assert.equal(none.code, 'token_limit_required');

	const over = await pay({ token: 'three', max_three: 4.99 }, quote);
	assert.deepEqual(over.signed, []);
	assert.equal(over.code, 'over_cap');

	const ok = await pay({ token: 'three', max_three: 5 }, quote);
	assert.deepEqual(ok.signed, [{ mint: THREE_MINT, amount: 5000000n }]);
	assert.equal(ok.result.three_amount, '5000000');
	assert.equal(ok.result.price_usd, null, 'the USDC price of another option is not what was paid');
});

test('the $THREE limit holds when the paying request is quoted more', async () => {
	const { code, signed } = await pay({ token: 'three', max_three: 5 }, () => offerV2([three('5000000')]), () => offerV2([three('5000001')]));
	assert.deepEqual(signed, []);
	assert.equal(code, 'over_cap');
});

test('nothing is reported or recorded as spent when the second request is free', async () => {
	const before = fs.readFileSync(ledger, 'utf8');
	const { result, signed } = await pay({}, () => offerV2([usdc('10000')]), () => Response.json({ data: 'free' }));
	assert.deepEqual(signed, []);
	assert.equal(result.paid, false);
	assert.deepEqual(result.result, { data: 'free' });
	assert.equal(fs.readFileSync(ledger, 'utf8'), before);
});
