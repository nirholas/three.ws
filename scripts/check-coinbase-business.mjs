// Check that the Coinbase Business key works before switching checkouts on.
//
//   npm run coinbase:check              reads only: proves the key and its scope
//   npm run coinbase:check -- --create  also creates a $1 sandbox checkout and
//                                       prints its link. Test money, never live.
//
// Reads COINBASE_BUSINESS_* from the environment or .env. Prints no secret.
// Guide: docs/coinbase-business.md

import { coinbaseBusinessConfig, createCheckout, getCheckout, listCheckouts } from '../api/_lib/coinbase-business.js';
import { randomUUID } from 'node:crypto';

const create = process.argv.includes('--create');
if (create) process.env.COINBASE_BUSINESS_MODE = 'sandbox';

const config = coinbaseBusinessConfig();
if (!config) {
	console.error('No usable key. Set COINBASE_BUSINESS_API_KEY_ID and COINBASE_BUSINESS_API_KEY_SECRET (sandbox mode is off when NODE_ENV=production).');
	process.exit(1);
}

const mode = config.sandbox ? 'sandbox' : 'live';
try {
	const { checkouts = [] } = await listCheckouts();
	console.log(`OK  the key can read checkouts (${mode}). Newest page holds ${checkouts.length}.`);
	if (create) {
		const reference = randomUUID();
		const checkout = await createCheckout({
			amountUsd: 1,
			description: 'three.ws credits: test',
			reference,
			successUrl: `https://three.ws/credits?topup=${reference}`,
			failUrl: `https://three.ws/credits?topup=${reference}`,
			expiresAt: new Date(Date.now() + 60 * 60_000),
		});
		const again = await getCheckout(checkout.id);
		console.log(`OK  created and read back a sandbox checkout: ${again.status}`);
		console.log(`    Pay it with Base Sepolia test USDC: ${checkout.url}`);
	}
	console.log(
		process.env.COINBASE_BUSINESS_WEBHOOK_SECRET
			? 'OK  a webhook secret is set.'
			: 'NOTE no webhook secret. Payments still credit when the buyer returns to /credits, but refunds made in Coinbase will not take credits back.',
	);
} catch (err) {
	const hint = {
		401: 'Coinbase did not accept the key. Check that the id and secret belong together, and any IP allowlist.',
		403: 'The key is valid but not allowed here. It needs the View scope and a Coinbase Business account.',
	}[err.upstreamStatus];
	console.error(`FAIL ${hint || err.message}`);
	process.exit(1);
}
