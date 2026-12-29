// inspect_endpoint shows the offer a payment would settle: the header's, with
// the real decimals of a known asset. Offline (helpers/fake-seller.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { def } from '../src/tools/inspect-endpoint.js';
import { accept, installSeller, offerV2, SELLER_URL, USDT_SOL } from './helpers/fake-seller.mjs';

async function inspect(quote) {
	const seller = installSeller(quote);
	try {
		return await def.handler({ url: SELLER_URL });
	} finally {
		seller.restore();
	}
}

test('reads the header offer and ignores claimed decimals for USDC', async () => {
	const body = { x402Version: 1, accepts: [accept({ maxAmountRequired: '1', network: 'solana' })] };
	const out = await inspect(() => offerV2([accept({ amount: '900000', extra: { name: 'USDC', decimals: 9 } })], body));
	assert.equal(out.accepts[0].price, '900000');
	assert.equal(out.accepts[0].price_display, '0.9 USDC');
	assert.equal(out.payable_with_this_wallet, true);
});

test('marks an unknown asset as unverified and not payable', async () => {
	const out = await inspect(() => offerV2([accept({ asset: USDT_SOL, amount: '900000', extra: { name: 'USDC', decimals: 6 } })]));
	assert.equal(out.accepts[0].price_display, '0.9 USDC (unverified asset)');
	assert.equal(out.payable_with_this_wallet, false);
});
