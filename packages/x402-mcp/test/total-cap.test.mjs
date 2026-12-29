// Operator limits across calls: MAX_TOTAL_USD bounds what one server process
// signs in USDC, and MAX_PAY_THREE bounds what a caller may allow in $THREE.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { accept, installSeller, offerV2, throwawaySecret, SELLER_URL, THREE_MINT } from './helpers/fake-seller.mjs';

const secret = throwawaySecret();
let payUrl;

before(async () => {
	process.env.MAX_PAY_USD = '1';
	process.env.MAX_TOTAL_USD = '0.5';
	process.env.MAX_PAY_THREE = '10';
	process.env.REQUIRE_CONFIRM = '0';
	process.env.X402_MCP_LEDGER_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'x402-total-')), 'ledger.jsonl');
	delete process.env.PAYMENT_SESSION_TOKEN;
	({ payUrl } = await import('../src/lib/pay-core.js'));
});

test('repeated and parallel calls stop at MAX_TOTAL_USD, and a refused call uses none of it', async (t) => {
	const seller = installSeller(() => offerV2([accept({ amount: '200000' })]));
	t.after(seller.restore);
	const call = (args = {}) => payUrl(SELLER_URL, { secret, ...args }).then((r) => r.paid, (e) => e.code);

	assert.equal(await call({ max_usd: 0.1 }), 'over_cap');
	const outcomes = await Promise.all([call(), call(), call(), call()]);
	assert.deepEqual(outcomes.sort(), ['over_total_cap', 'over_total_cap', true, true]);
	assert.equal(await call(), 'over_total_cap');
	assert.equal(seller.signed.length, 2);
});

test('a payment that fails before it is signed gives its share back', async (t) => {
	const noFeePayer = accept({ amount: '100000', extra: { feePayer: undefined } });
	const seller = installSeller(() => offerV2([noFeePayer]));
	t.after(seller.restore);
	for (let i = 0; i < 3; i += 1) await assert.rejects(payUrl(SELLER_URL, { secret }), /feePayer is required/);
	seller.restore();

	const good = installSeller(() => offerV2([accept({ amount: '100000' })]));
	t.after(good.restore);
	assert.equal((await payUrl(SELLER_URL, { secret })).paid, true);
});

test('MAX_PAY_THREE allows $THREE up to that amount and max_three can only lower it', async (t) => {
	const seller = installSeller(() => offerV2([accept({ asset: THREE_MINT, amount: '10000001' })]));
	t.after(seller.restore);
	await assert.rejects(payUrl(SELLER_URL, { secret, token: 'three', max_three: 1000 }), (e) => e.code === 'over_cap');
	seller.restore();

	const within = installSeller(() => offerV2([accept({ asset: THREE_MINT, amount: '10000000' })]));
	t.after(within.restore);
	assert.equal((await payUrl(SELLER_URL, { secret, token: 'three' })).paid, true);
	await assert.rejects(payUrl(SELLER_URL, { secret, token: 'three', max_three: 9 }), (e) => e.code === 'over_cap');
});
