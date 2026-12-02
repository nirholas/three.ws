// @ts-check
// Closed products: the one list of money features three.ws no longer offers,
// and the refusal every entry point gives.
//
// Each product here carried US legal risk the platform will not take on: a
// pooled investment, paid trading advice, a wager or paid random reward,
// derivatives, a revenue share to token holders, or the platform holding or
// moving money for someone else. Closing a product refuses every way IN (open,
// deposit, join, pull, stake, subscribe). Every way OUT stays open (redeem,
// withdraw, exit, claim, refund, cancel), so nobody's money is ever trapped by
// a closure.
//
// This is deliberately code, not a runtime flag. Reopening a product is a legal
// decision, so it takes a reviewed code change, never a database row or an env
// var. The public list is served by GET /api/compliance/closed-products and the
// page at /legal/closed-products. Guide: docs/closed-products.md.

import { error } from './http.js';

export const PRODUCT_CLOSED_ERROR = 'product_closed';
export const CLOSED_PRODUCTS_INFO_PATH = '/legal/closed-products';
export const CLOSED_ON = '2026-12-02';

/**
 * @typedef {{
 *   key: string,
 *   title: string,
 *   why: string,
 *   stillOpen: string,
 *   page: string | null,
 * }} ClosedProduct
 */

/** @type {Readonly<Record<string, ClosedProduct>>} */
export const CLOSED_PRODUCTS = Object.freeze({
	vaults: {
		key: 'vaults',
		title: 'Agent vaults',
		why: 'A vault pooled money from many people behind one trader, which is an investment fund.',
		stillOpen:
			'Backers can redeem their shares at any time. Owners can sell open positions to return cash and claim earned fees.',
		page: '/vaults',
	},
	swarms: {
		key: 'swarms',
		title: 'Swarms',
		why: 'A swarm pooled SOL from many people into one traded treasury, which is an investment fund.',
		stillOpen: 'Members can exit and take their share at any time. Creators can kill a swarm to unlock every exit.',
		page: '/swarms',
	},
	agent_mirror: {
		key: 'agent_mirror',
		title: 'Automatic copy trading',
		why: 'The platform placed trades in your wallet on someone else’s signals.',
		stillOpen:
			'Stop or unfollow any mirror. Copy subscriptions that only notify you, so you place the trade yourself, still work.',
		page: null,
	},
	signals_live: {
		key: 'signals_live',
		title: 'Paid live signals',
		why: 'Paying a trader per signal and executing it automatically is paid trading advice.',
		stillOpen: 'Cancel any live subscription. Free paper-mode signal tracking still works.',
		page: null,
	},
	copy_fees: {
		key: 'copy_fees',
		title: 'Copy-trading performance fees',
		why: 'Charging a share of a copier’s profit is paid trading advice.',
		stillOpen: 'Copy subscriptions continue without any fee.',
		page: null,
	},
	gacha: {
		key: 'gacha',
		title: 'Paid gacha pulls',
		why: 'Paying for a random prize is a game of chance.',
		stillOpen: 'Cards you already pulled are yours. The buyback for cards you own still works.',
		page: '/play',
	},
	paid_spins: {
		key: 'paid_spins',
		title: 'Paid wheel spins',
		why: 'Paying for a spin of a prize wheel is a game of chance.',
		stillOpen: 'The free spin every 12 hours still works, with the same published odds.',
		page: '/play',
	},
	event_market_stakes: {
		key: 'event_market_stakes',
		title: 'Staked event markets',
		why: 'Staking money on an outcome is a wager.',
		stillOpen: 'Event Market picks stay free to play. Any existing stake can still be claimed or refunded.',
		page: '/event-markets',
	},
	x402_prepaid: {
		key: 'x402_prepaid',
		title: 'Prepaid x402 balances',
		why: 'Holding a prepaid balance and paying other sellers from it is holding money for someone else.',
		stillOpen: 'Withdraw any unspent prepaid balance back to your wallet. Pay-per-call from your own wallet still works.',
		page: null,
	},
	fee_bridge: {
		key: 'fee_bridge',
		title: 'Fee bridge',
		why: 'Holding fees on behalf of X accounts until they claim them is holding money for someone else.',
		stillOpen: 'Any balance already held can still be withdrawn.',
		page: '/fee-bridge',
	},
	sealed_drops: {
		key: 'sealed_drops',
		title: 'Sealed wallet drops',
		why: 'The platform funded gift wallets for third parties, which is moving money for someone else.',
		stillOpen: 'Existing drops can still be claimed, revealed and reclaimed.',
		page: null,
	},
	human_task_escrow: {
		key: 'human_task_escrow',
		title: 'Funded human tasks',
		why: 'The platform held task budgets in escrow between two other parties.',
		stillOpen: 'Funded tasks already posted can be approved, cancelled or refunded as before.',
		page: '/tasks',
	},
	perps_live: {
		key: 'perps_live',
		title: 'Live perpetual futures',
		why: 'Leveraged perpetual futures are derivatives.',
		stillOpen: 'Paper perps keep working. Live positions can still be closed and collateral withdrawn.',
		page: null,
	},
	predictions_live: {
		key: 'predictions_live',
		title: 'Live prediction-market orders',
		why: 'Buying outcome shares with real money is trading event contracts.',
		stillOpen: 'Prediction markets stay readable. Existing positions can still be sold or redeemed.',
		page: '/predictions',
	},
	three_buyback: {
		key: 'three_buyback',
		title: '$THREE buybacks',
		why: 'The platform buying its own coin with its revenue supports the price for holders.',
		stillOpen: 'Nothing to withdraw: buybacks only ever used platform funds.',
		page: null,
	},
	holder_rewards: {
		key: 'holder_rewards',
		title: 'Holder rewards and draws',
		why: 'Paying coin holders a share of revenue, or a draw prize for holding, makes a coin look like an investment.',
		stillOpen: 'Nothing to withdraw: rewards were never distributed.',
		page: null,
	},
	synthetic_activity: {
		key: 'synthetic_activity',
		title: 'Platform-run synthetic activity',
		why: 'Trades, reviews, payments and launches made by platform-owned agents and wallets inflate activity, volume and review figures that people read as real demand.',
		stillOpen:
			'Nothing to withdraw: only platform wallets took part. Real agents, coin launches you start yourself and pay-per-call x402 keep working.',
		page: null,
	},
	platform_custody: {
		key: 'platform_custody',
		title: 'Platform-held wallets for new accounts',
		why: 'Holding a user’s funds and keys is money transmission.',
		stillOpen:
			'Accounts created before 2 December 2026 keep their wallets, and withdrawals are never blocked. New accounts use their own wallet and sign their own transactions.',
		page: '/wallet',
	},
});

/**
 * One product's record. Throws on an unknown key so a typo at a call site fails
 * loudly in tests instead of silently refusing nothing.
 * @param {string} key
 * @returns {ClosedProduct}
 */
export function closedProduct(key) {
	const entry = CLOSED_PRODUCTS[key];
	if (!entry) throw new Error(`unknown closed product "${key}"`);
	return entry;
}

/** The public list, in a stable order, for the API and the legal page. */
export function listClosedProducts() {
	return Object.values(CLOSED_PRODUCTS).map((p) => ({ ...p }));
}

/**
 * The sentence a refusal shows. Plain, says nothing was charged, and says what
 * still works so the person knows how to get their money back.
 * @param {string} key
 */
export function closedProductMessage(key) {
	const p = closedProduct(key);
	return `three.ws no longer offers this (${p.title}), so nothing was charged or sent. ${p.stillOpen}`;
}

/**
 * The machine-readable part of a refusal, so any client can render the notice.
 * @param {string} key
 */
export function closedProductDetail(key) {
	const p = closedProduct(key);
	return {
		product: p.key,
		title: p.title,
		still_open: p.stillOpen,
		info_path: CLOSED_PRODUCTS_INFO_PATH,
	};
}

/**
 * Refuse an entry request into a closed product: HTTP 451 (unavailable for
 * legal reasons) with error code `product_closed`. Returns whatever error()
 * returns, so a handler can `return refuseClosedProduct(res, 'vaults')`.
 * @param {import('http').ServerResponse} res
 * @param {string} key
 */
export function refuseClosedProduct(res, key) {
	return error(res, 451, PRODUCT_CLOSED_ERROR, closedProductMessage(key), closedProductDetail(key));
}

/** Thrown by library code with no HTTP response (services, MCP tools, crons). */
export class ProductClosedError extends Error {
	/** @param {string} key */
	constructor(key) {
		super(closedProductMessage(key));
		this.name = 'ProductClosedError';
		this.status = 451;
		this.code = PRODUCT_CLOSED_ERROR;
		this.product = key;
		this.detail = closedProductDetail(key);
	}
}

/**
 * Throw a ProductClosedError. Use at the entry of a service function that has
 * no response object; the boundary maps `status` and `code` straight through.
 * @param {string} key
 * @returns {never}
 */
export function assertProductClosed(key) {
	throw new ProductClosedError(key);
}

/** True for an error thrown by assertProductClosed. */
export function isProductClosedError(err) {
	return Boolean(err && typeof err === 'object' && /** @type {any} */ (err).code === PRODUCT_CLOSED_ERROR);
}
