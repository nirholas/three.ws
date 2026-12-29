import { readFileSync } from 'node:fs';
import { createCheckouts } from './coinbase.js';
import { createShop } from './shop.js';

export function loadShop(env = process.env, fetchFn = fetch) {
	const mode = env.COINBASE_ENV || 'sandbox';
	if (mode !== 'sandbox' && mode !== 'live') {
		throw new Error(`COINBASE_ENV must be "sandbox" or "live", not "${mode}"`);
	}
	const catalog = JSON.parse(readFileSync(new URL('../../catalog.json', import.meta.url), 'utf8'));
	const checkouts = createCheckouts({
		keyId: env.CDP_API_KEY_ID,
		keySecret: env.CDP_API_KEY_SECRET,
		live: mode === 'live',
		fetchFn,
	});
	return { shop: createShop({ catalog, checkouts }), checkouts, mode };
}

export const connected = (env = process.env) => Boolean(env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET);
