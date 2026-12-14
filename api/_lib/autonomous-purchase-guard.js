// Checks every purchase an agent makes on its own from its custodial wallet
// (POST /api/marketplace/purchase-as-agent, and buy-asset with agent_id)
// before anything is signed. The price row belongs to the seller and nothing
// binds the buyer to a figure, so without this a seller could reprice a skill
// to the buyer agent's whole balance, in any token, while the buyer's runtime
// was busy auto-buying tools.
//
//   1. The price must have been stable for PRICE_SETTLE_MS, so it cannot be
//      changed in the middle of a buyer's run.
//   2. The token must have a USD price, or no USD limit could apply to it.
//   3. One purchase may not exceed the owner's per-transaction limit, or
//      DEFAULT_AUTONOMOUS_MAX_USD when the owner has not set one.
//   4. The agent's own spend policy runs (freeze, per-transaction and daily
//      limits, the owner's policy rules, the anomaly guard), as category
//      'x402': a purchase is a payment for a service.

import { solanaMintUsdPrice } from './balances.js';
import { enforceSpendLimit, getSpendLimits } from './agent-trade-guards.js';

export const PRICE_SETTLE_MS = 15 * 60 * 1000;
export const DEFAULT_AUTONOMOUS_MAX_USD = 25;

function refuse(status, code, message, detail = {}) {
	return Object.assign(new Error(message), { status, code, detail });
}

/** @returns {Promise<{ usd: number }>} or throws an error carrying status/code */
export async function guardAutonomousPurchase({
	agentId,
	userId,
	meta,
	mint,
	amountAtomics,
	decimals,
	priceUpdatedAt,
	destination,
	network = 'mainnet',
	now = Date.now(),
}) {
	const changedAt = priceUpdatedAt ? Date.parse(priceUpdatedAt) : NaN;
	if (Number.isFinite(changedAt) && now - changedAt < PRICE_SETTLE_MS) {
		const waitMin = Math.ceil((PRICE_SETTLE_MS - (now - changedAt)) / 60000);
		throw refuse(
			409,
			'price_recently_changed',
			`The seller changed this price in the last ${PRICE_SETTLE_MS / 60000} minutes, so your agent will not buy it automatically yet. Try again in about ${waitMin} minutes, or buy it yourself.`,
		);
	}

	const unitUsd = Number(await solanaMintUsdPrice(mint)) || 0;
	if (!(unitUsd > 0)) {
		throw refuse(
			409,
			'unpriced_token',
			'This is priced in a token we cannot value in USD, so your agent cannot check it against its spending limits. Buy it yourself instead.',
		);
	}
	const usd = (Number(amountAtomics) / 10 ** (Number(decimals) || 0)) * unitUsd;

	const ceiling = getSpendLimits(meta).per_tx_usd ?? DEFAULT_AUTONOMOUS_MAX_USD;
	if (usd > ceiling + 1e-9) {
		throw refuse(
			402,
			'autonomous_purchase_over_limit',
			`This costs about $${usd.toFixed(2)}, over the $${ceiling.toFixed(2)} your agent may spend on one purchase. Raise the agent's per-transaction limit under Limits & Safety, or buy it yourself.`,
			{ usd, limit_usd: ceiling },
		);
	}

	await enforceSpendLimit({ agentId, userId, meta, category: 'x402', usdValue: usd, asset: mint, destination, network });
	return { usd };
}
