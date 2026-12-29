// A small Express server that charges $0.01 USDC on Solana for live crypto prices.
//
//   402 challenge -> wallet signs -> facilitator verifies -> fetch prices
//   -> facilitator settles -> prices are returned with a receipt
//
// The payout wallet comes from PAY_TO in .env. No web request can change it.
//
//   npm install
//   cp .env.example .env    # then set PAY_TO
//   npm start

import { createHash } from 'node:crypto';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PublicKey } from '@solana/web3.js';

import { x402CheckoutRouter } from '@three-ws/x402-payment-modal/server/express';
import { solanaAccept, NETWORK_SOLANA_MAINNET } from '@three-ws/x402-payment-modal/server';

import {
	decodePaymentHeader,
	verifyPayment,
	settlePayment,
	encodePaymentResponse,
} from './facilitator.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4021;
// Local only by default. Set HOST=0.0.0.0 to accept connections from other machines.
const HOST = process.env.HOST || '127.0.0.1';

// PayAI's facilitator co-signs Solana settlements and pays the SOL network fee, so
// the buyer needs only USDC. This is its public address, not a secret and not the
// payout wallet. Change it only together with X402_FACILITATOR_URL.
const FEE_PAYER = process.env.X402_FEE_PAYER_SOLANA || 'PayeRNCipcerPHCsYMTrX9pAYDm1LnPGzgb66NUDG5a';

// The public RPC is rate limited. Use your own for anything beyond a quick try.
const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

// Price per call. USDC has 6 decimals, so $0.01 = 10000 atomic units.
const PRICE_USD = '0.01';
const PRICE_ATOMIC = '10000';

function isValidSolanaAddress(addr) {
	if (typeof addr !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) return false;
	try {
		new PublicKey(addr);
		return true;
	} catch {
		return false;
	}
}

// The wallet that receives the USDC. The server refuses to start without a valid one.
const PAY_TO = (process.env.PAY_TO || '').trim();
if (!isValidSolanaAddress(PAY_TO)) {
	console.error(
		PAY_TO
			? 'PAY_TO is not a valid Solana address. Fix it in .env.'
			: 'PAY_TO is not set. Copy .env.example to .env and set PAY_TO to your Solana address.',
	);
	process.exit(1);
}

// CoinGecko ids the picker offers, plus a few ticker aliases so callers can pass
// "btc" instead of "bitcoin". Display metadata keeps the UI honest without a
// second API round-trip.
const COIN_META = {
	bitcoin: { symbol: 'BTC', name: 'Bitcoin' },
	ethereum: { symbol: 'ETH', name: 'Ethereum' },
	solana: { symbol: 'SOL', name: 'Solana' },
	dogecoin: { symbol: 'DOGE', name: 'Dogecoin' },
	ripple: { symbol: 'XRP', name: 'XRP' },
	cardano: { symbol: 'ADA', name: 'Cardano' },
	'usd-coin': { symbol: 'USDC', name: 'USD Coin' },
	'avalanche-2': { symbol: 'AVAX', name: 'Avalanche' },
};
const TICKER_ALIASES = {
	btc: 'bitcoin', eth: 'ethereum', sol: 'solana', doge: 'dogecoin',
	xrp: 'ripple', ada: 'cardano', usdc: 'usd-coin', avax: 'avalanche-2',
};

function normalizeIds(raw) {
	const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
	const seen = new Set();
	const out = [];
	for (const item of list) {
		const id = String(item || '').toLowerCase().trim();
		const resolved = TICKER_ALIASES[id] || id;
		if (!/^[a-z0-9-]{1,40}$/.test(resolved) || seen.has(resolved)) continue;
		seen.add(resolved);
		out.push(resolved);
		if (out.length >= 12) break;
	}
	return out;
}

async function fetchCoinGeckoPrices(ids) {
	const url =
		'https://api.coingecko.com/api/v3/simple/price' +
		`?ids=${encodeURIComponent(ids.join(','))}` +
		'&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_last_updated_at=true';
	const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
	if (!r.ok) {
		const err = new Error(`CoinGecko responded ${r.status}`);
		err.status = 503;
		err.code = 'data_unavailable';
		throw err;
	}
	const data = await r.json();
	const coins = ids
		.filter((id) => data[id])
		.map((id) => {
			const meta = COIN_META[id] || { symbol: id.toUpperCase().slice(0, 6), name: id };
			const d = data[id];
			return {
				id,
				symbol: meta.symbol,
				name: meta.name,
				price_usd: d.usd ?? null,
				change_24h: d.usd_24h_change ?? null,
				market_cap: d.usd_market_cap ?? null,
				updated_at: d.last_updated_at ? new Date(d.last_updated_at * 1000).toISOString() : null,
			};
		});
	if (!coins.length) {
		const err = new Error('no live prices returned for the requested coins');
		err.status = 503;
		err.code = 'data_unavailable';
		throw err;
	}
	return coins;
}

// ── App ──────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.disable('x-powered-by');

// The page is same-origin, but keep CORS permissive so the modal works if the
// demo is embedded from another origin during testing.
function cors(res) {
	res.setHeader('Access-Control-Allow-Origin', '*');
	res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
	res.setHeader('Access-Control-Allow-Headers', 'content-type, x-payment, idempotency-key, x-idempotency-key');
	res.setHeader('Access-Control-Expose-Headers', 'x-payment-response');
}
function jsonError(res, status, code, description) {
	cors(res);
	return res.status(status).json({ error: code, error_description: description });
}

// Solana checkout endpoints the modal POSTs to (prepare + encode). Phantom only
// signs serialized transactions, so the package builds the SPL transfer here.
app.options('/api/x402-checkout', (_req, res) => { cors(res); res.status(204).end(); });
app.all('/api/x402-checkout', x402CheckoutRouter({ rpcUrl: SOLANA_RPC_URL }));

// What the page needs to draw itself. Read only.
app.get('/api/config', (_req, res) => {
	cors(res);
	res.json({
		payTo: PAY_TO,
		feePayer: FEE_PAYER,
		network: 'solana',
		asset: 'USDC',
		priceUsd: PRICE_USD,
		coins: Object.entries(COIN_META).map(([id, m]) => ({ id, ...m })),
	});
});

// The payment modal, served from the installed package so the page loads no
// third-party copy of it.
app.get('/x402.js', (_req, res) => {
	res.sendFile(fileURLToPath(import.meta.resolve('@three-ws/x402-payment-modal')));
});

// Signed transactions that already paid for a response. One payment buys one
// response, so a repeated header is refused. A Solana transaction expires within
// about two minutes; ten minutes of memory is plenty for one process. If you run
// several, keep this in a shared store.
const spent = new Set();
function paymentId(paymentPayload) {
	const tx = paymentPayload?.payload?.transaction;
	if (typeof tx !== 'string' || !tx) return null;
	return createHash('sha256').update(Buffer.from(tx, 'base64')).digest('hex');
}

// ── The paid endpoint ─────────────────────────────────────────────────────────
// POST only, so the resource URL (used for facilitator matching) stays
// query-free. Body: { ids: ["bitcoin", "ethereum", ...] }.
app.options('/api/paid/crypto', (_req, res) => { cors(res); res.status(204).end(); });

app.post('/api/paid/crypto', async (req, res) => {
	const resourceUrl = `${req.protocol}://${req.get('host')}${req.path}`;
	const accept = solanaAccept({
		token: 'usdc',
		uiAmount: Number(PRICE_USD),
		payTo: PAY_TO,
		feePayer: FEE_PAYER,
		maxTimeoutSeconds: 60,
		network: NETWORK_SOLANA_MAINNET,
	});
	// solanaAccept omits `resource`; the facilitator matches the signed payload
	// against it, so advertise the same absolute URL the modal will sign over.
	accept.resource = resourceUrl;

	const paymentHeader = req.headers['x-payment'];

	// No payment yet → answer with the x402 v2 challenge so the modal opens.
	if (!paymentHeader) {
		cors(res);
		return res.status(402).json({
			x402Version: 2,
			error: 'Payment required',
			resource: {
				url: resourceUrl,
				description: 'Live crypto prices (CoinGecko): $0.01 USDC on Solana.',
				mimeType: 'application/json',
			},
			accepts: [accept],
		});
	}

	let id = null;
	try {
		// 1. Verify the signed payment matches what we offered (facilitator-checked).
		const paymentPayload = decodePaymentHeader(paymentHeader);
		const candidate = paymentId(paymentPayload);
		if (!candidate) return jsonError(res, 400, 'invalid_payment', 'payment has no signed transaction');
		if (spent.has(candidate)) return jsonError(res, 409, 'payment_already_used', 'This payment was already used. Pay again.');
		id = candidate;
		spent.add(id);
		await verifyPayment({ paymentPayload, requirement: accept });

		// 2. Do the paid work BEFORE settling. If the live feed is down we throw a
		//    503 here and never settle — the buyer keeps their funds and can retry.
		const ids = normalizeIds(req.body?.ids);
		if (!ids.length) {
			throw Object.assign(new Error('provide a non-empty `ids` array of CoinGecko ids'), { status: 400, code: 'invalid_request' });
		}
		const coins = await fetchCoinGeckoPrices(ids);

		// 3. Settle on-chain. Only now does USDC actually move.
		const settled = await settlePayment({ paymentPayload, requirement: accept });
		const used = id;
		id = null;
		setTimeout(() => spent.delete(used), 10 * 60_000).unref();

		cors(res);
		res.setHeader('x-payment-response', encodePaymentResponse(settled));
		res.setHeader('cache-control', 'no-store');
		res.json({
			asof: new Date().toISOString(),
			base: 'usd',
			source: 'coingecko',
			coins,
			paidWith: { network: 'solana', asset: 'USDC', amount: PRICE_USD, payTo: PAY_TO },
		});
	} catch (err) {
		if (id) spent.delete(id); // not confirmed as paid, so the same signed payment may be retried
		return jsonError(res, err.status || 502, err.code || 'payment_failed', err.message || 'payment failed');
	}
});

// Static demo page.
app.use(express.static(join(__dirname, 'public')));

app.listen(PORT, HOST, () => {
	console.log(`Open http://localhost:${PORT}`);
	console.log(`Payments go to ${PAY_TO} (Solana mainnet, real USDC)`);
});
