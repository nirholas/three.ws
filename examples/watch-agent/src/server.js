import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encode } from 'uqr';
import { createApp, readJson, shopRoutes } from '../../coinbase-checkout-agent/src/app.js';
import { loadShop } from '../../coinbase-checkout-agent/src/config.js';
import { createActivity } from './activity.js';
import { createAssistant } from './assistant.js';
import { buyAheadConfig, createBuyAhead } from './buyahead.js';
import { createPairing } from './pairing.js';
import { createTopups } from './topup.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** A QR code as rows of 0 and 1. watchOS cannot generate one, so both clients draw this. */
export const qrRows = (text) => encode(text, { border: 0 }).data.map((row) => row.map(Number).join(''));

export function createWatchServer({ env = process.env, fetchFn = fetch, announce, log } = {}) {
	const { shop, mode } = loadShop(env, fetchFn);
	const live = mode === 'live';
	const wallet = env.WALLET_ADDRESS || '';
	const publicUrl = env.PUBLIC_URL || `http://localhost:${env.PORT || 4030}`;
	if (wallet && !SOLANA_ADDRESS.test(wallet)) throw new Error('WALLET_ADDRESS is not a Solana address');
	const site = new URL(publicUrl);
	if (site.protocol !== 'https:' && site.hostname !== 'localhost') throw new Error('PUBLIC_URL must use https');

	const activity = createActivity({ wallet, rpcUrl: env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', fetchFn });
	const topups = createTopups({
		auth: { keyId: env.CDP_API_KEY_ID, keySecret: env.CDP_API_KEY_SECRET, fetchFn },
		wallet,
		publicUrl,
		live,
		owner: { phone: env.OWNER_PHONE, email: env.OWNER_EMAIL, verifiedAt: env.OWNER_PHONE_VERIFIED_AT },
	});
	const buyAhead = createBuyAhead({ config: buyAheadConfig(env), fetchFn });
	const ask = createAssistant({ shop, activity, topups, buyAhead });
	const pairing = createPairing({ announce });

	const owner = (handler) => async (req, params) => {
		pairing.check(req);
		return withQr(await handler(req, params));
	};
	const withQr = (answer) => {
		if (answer.order && answer.order.status === 'ACTIVE') answer.order.qr = qrRows(answer.order.url);
		if (answer.topup) answer.topup.qr = qrRows(answer.topup.url);
		return answer;
	};

	const app = createApp({
		log,
		publicDirs: [PUBLIC],
		routes: {
			...shopRoutes({ shop, webhookSecret: env.COINBASE_WEBHOOK_SECRET }),
			'GET /api/hello': () => ({ shop: shop.name, sandbox: !live, agentId: env.THREE_WS_AGENT_ID || null, buyAhead: buyAhead.address }),
			'POST /api/pair': async (req) => pairing.pair((await readJson(req)).code),
			'POST /api/ask': owner(async (req) => ask(await readJson(req))),
			'GET /api/activity': owner(async () => ({ ...(await activity()) })),
			'GET /api/ahead/:id': owner(async (_req, { id }) => ({ ahead: buyAhead.status(id) })),
			'POST /api/ahead/:id/confirm': owner(async (_req, { id }) => ({ ahead: await buyAhead.confirm(id) })),
			'POST /api/ahead/:id/cancel': owner(async (_req, { id }) => ({ ahead: await buyAhead.cancel(id) })),
			'GET /api/orders/:id': owner(async (_req, { id }) => ({ order: await shop.status(id) })),
			'GET /api/topups/:id': async (_req, { id }) => topups.status(id),
			// The phone has no token: the 128-bit id in the code it scanned is its ticket, and it
			// can only send USDC to the owner's own wallet.
			'POST /api/topups/:id/start': async (req, { id }) => {
				const { agreed } = await readJson(req);
				return topups.start(id, { agreed });
			},
		},
	});
	return { app, pairing, shop, live, wallet, buyAhead };
}
