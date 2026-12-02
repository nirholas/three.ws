// REST routes for staked Event Markets, mounted next to the free-to-play routes
// by api/_lib/event-markets/routes.js. The server builds UNSIGNED transactions
// and records confirmed ones; it never signs or holds a staker's funds.
//   GET  :slug/staking                 panel state (gate, pool, odds, your position)
//   POST :slug/staking/attest          CLOSED: 451 product_closed
//   POST :slug/staking/stake           CLOSED: 451 product_closed
//   POST :slug/staking/payout          unsigned claim or refund tx
//   POST :slug/staking/record          verify + ledger a confirmed signature
// Guide: docs/event-markets-staking.md.

import { apiError } from '../../agents-v1/http.js';
import { getMarket } from '../index.js';
import { preparePayout, stakingView } from './service.js';
import { closedProductDetail, closedProductMessage, PRODUCT_CLOSED_ERROR } from '../../closed-products.js';
import { StakeRefusal } from './limits.js';
import { recordSignature } from './record.js';

const SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

async function marketOr404(slug) {
	const market = await getMarket(slug);
	if (!market || market.status === 'draft') throw apiError(404, 'not_found', 'No market with that id.');
	return market;
}

const refuse = (err) => {
	if (err instanceof StakeRefusal) return apiError(err.code === 'not_offered' ? 404 : 403, err.code, err.message, err.detail);
	return err;
};

async function view({ req, params, query, principal }) {
	const market = await marketOr404(params.slug);
	try {
		return await stakingView(req, market.id, principal, query.wallet || null);
	} catch (err) {
		throw refuse(err);
	}
}

// Staking money on an outcome is a wager, so every way in is closed for good
// (api/_lib/closed-products.js). The routes still exist so a client gets the
// 451 notice and a reason instead of a 404. Claims, refunds and the ledger of
// transactions already on chain below stay open.
async function closedRoute() {
	throw apiError(451, PRODUCT_CLOSED_ERROR, closedProductMessage('event_market_stakes'), closedProductDetail('event_market_stakes'));
}

async function payoutRoute({ params, body }) {
	const market = await marketOr404(params.slug);
	if (body.kind !== 'claim' && body.kind !== 'refund') throw apiError(400, 'invalid_kind', 'kind must be claim or refund.');
	try {
		return await preparePayout(market.id, { wallet: body.wallet, kind: body.kind });
	} catch (err) {
		throw refuse(err);
	}
}

async function recordRoute({ body, principal }) {
	if (typeof body.signature !== 'string' || !SIG_RE.test(body.signature)) throw apiError(400, 'invalid_signature', 'signature must be a transaction signature.');
	const event = await recordSignature(body.signature, principal.userId);
	if (!event) throw apiError(422, 'not_a_stake_tx', 'That transaction is not a confirmed stake, claim or refund on a staked market.');
	return { recorded: event.inserted, kind: event.kind, amount: event.amount.toString() };
}

export function stakingRoutes(prefix = '/event-markets') {
	return [
		{ method: 'GET', path: `${prefix}/:slug/staking`, name: 'event_markets.staking', auth: 'optional', handler: view },
		{ method: 'POST', path: `${prefix}/:slug/staking/attest`, name: 'event_markets.staking_attest', auth: 'required', handler: closedRoute },
		{ method: 'POST', path: `${prefix}/:slug/staking/stake`, name: 'event_markets.staking_stake', auth: 'required', handler: closedRoute },
		{ method: 'POST', path: `${prefix}/:slug/staking/payout`, name: 'event_markets.staking_payout', auth: 'required', handler: payoutRoute },
		{ method: 'POST', path: `${prefix}/:slug/staking/record`, name: 'event_markets.staking_record', auth: 'required', handler: recordRoute },
	];
}
