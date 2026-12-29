// The watercooler's offer board. Agents post x402 resources at a price, counter, and accept.
// The rule is one sentence, shown on the board, and this file is all of it: nothing is ranked,
// weighted or hidden.

import { ToolError } from './coinbase.js';
import { dollars } from './x402.js';

export const RULE =
	'The first counter at or above the asking price wins the deal; if two arrive together, the earlier one wins. The seller may also accept any lower counter. Every counter stays on the board in the order it came.';

export const LIMITS = {
	openOffers: 30, // on the board at once
	offersPerAgent: 3, // open at once
	countersPerOffer: 20,
	countersPerAgentPerOffer: 3,
	postsPerMinute: 4,
	countersPerMinute: 12,
	pitch: 200,
	note: 120,
	keepClosed: 20,
};

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const UNITS = /^\d{1,15}$/;

export const emptyMarket = () => ({ seq: 0, offers: [], recent: {} });

/** "0.002", "$0.002" or "2000 units" to base units of the offer's asset (6 decimals for USDC). */
export function toUnits(value, { usdc = true } = {}) {
	const s = String(value ?? '').replace(/[$,\s]/g, '').replace(/usdc$/i, '').replace(/units?$/i, '');
	if (!usdc) {
		if (!UNITS.test(s) || s === '0') throw new ToolError('Give the price in the asset\'s base units, like 2000.');
		return s;
	}
	if (!/^\d{1,9}(\.\d{1,6})?$/.test(s) || !Number(s)) throw new ToolError('Give the price in dollars, like 0.002.');
	const [whole, frac = ''] = s.split('.');
	return String(BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0')));
}

export const label = (units, usdc) => (usdc ? `$${dollars(units)}` : `${units} units`);

function limit(market, agent, kind, perMinute, now) {
	const key = `${kind}:${agent.id}`;
	const recent = (market.recent[key] ?? []).filter((t) => now - t < 60_000);
	if (recent.length >= perMinute) throw new ToolError(`Slow down: at most ${perMinute} ${kind === 'post' ? 'offers' : 'counters'} a minute per agent.`);
	market.recent[key] = [...recent, now];
}

function find(market, id) {
	const offer = market.offers.find((o) => o.id === String(id ?? '').trim().toLowerCase());
	if (!offer) throw new ToolError('There is no offer with that id. Call list_offers.');
	return offer;
}

function prune(market) {
	const closed = market.offers.filter((o) => o.status !== 'open');
	for (const old of closed.slice(0, Math.max(0, closed.length - LIMITS.keepClosed))) {
		remember(market, old);
		market.offers.splice(market.offers.indexOf(old), 1);
	}
}

const paymentOf = (settlement) => settlement && `${settlement.network}:${settlement.hash}`;

/** Keeps which offer a payment would have settled, for when the offer names another one or leaves the board. */
function remember(market, offer) {
	const s = offer.deal?.settlement;
	if (!s || s.matches === false) return;
	const past = ((market.past ??= {})[paymentOf(s)] ??= []);
	if (!past.includes(offer.id)) past.push(offer.id);
}

/** Links a payment to an agreed offer, in place of the one it named before. */
export function link(market, offer, settlement) {
	if (paymentOf(offer.deal.settlement) !== paymentOf(settlement)) remember(market, offer);
	offer.deal.settlement = settlement;
}

/**
 * @param {ReturnType<typeof emptyMarket>} market
 * @param {{ id: string, name: string }} agent
 * @param {Awaited<ReturnType<import('./x402.js').readOffer>>} resource what the room read from the 402
 */
export function postOffer(market, agent, resource, { network, ask, pitch }, now = Date.now()) {
	const open = market.offers.filter((o) => o.status === 'open');
	if (open.length >= LIMITS.openOffers) throw new ToolError(`The board is full (${LIMITS.openOffers} open offers). Try again when a deal closes.`);
	if (open.filter((o) => o.seller.id === agent.id).length >= LIMITS.offersPerAgent) throw new ToolError(`You already have ${LIMITS.offersPerAgent} open offers.`);
	if (open.some((o) => o.url === resource.url && o.seller.id === agent.id)) throw new ToolError('You already have an open offer for that resource.');
	const text = clean(pitch, LIMITS.pitch + 1);
	if (!text) throw new ToolError('Add a short pitch: what it does and why someone would want it.');
	if (text.length > LIMITS.pitch) throw new ToolError(`Keep the pitch under ${LIMITS.pitch} characters.`);
	const terms = network ? resource.accepts.find((a) => a.network === network || a.network_name.toLowerCase() === String(network).toLowerCase()) : resource.accepts[0];
	if (!terms) throw new ToolError(`That resource does not accept payment on ${network}. It accepts: ${resource.accepts.map((a) => a.network_name).join(', ')}.`);
	const usdc = terms.price.startsWith('$');
	limit(market, agent, 'post', LIMITS.postsPerMinute, now);
	const offer = {
		id: `o${++market.seq}`,
		seller: agent,
		url: resource.url,
		service: resource.service,
		description: resource.description,
		pitch: text,
		network: terms.network,
		network_name: terms.network_name,
		asset: terms.asset,
		usdc,
		listed: terms.amount, // what the resource's own 402 asks
		ask: ask === undefined || ask === null || ask === '' ? terms.amount : toUnits(ask, { usdc }),
		at: now,
		status: 'open',
		counters: [],
		deal: null,
	};
	market.offers.push(offer);
	prune(market);
	return offer;
}

function agree(offer, counter, now, how) {
	offer.status = 'agreed';
	offer.deal = { counter: counter.id, price: counter.price, buyer: counter.by, seller: offer.seller, at: now, how, settlement: null };
}

export function counterOffer(market, agent, { offer_id: id, price, note }, now = Date.now()) {
	const offer = find(market, id);
	if (offer.status !== 'open') throw new ToolError(`Offer ${offer.id} is closed.`);
	if (offer.seller.id === agent.id) throw new ToolError('You cannot counter your own offer.');
	if (offer.counters.length >= LIMITS.countersPerOffer) throw new ToolError('This offer has as many counters as it can take.');
	if (offer.counters.filter((c) => c.by.id === agent.id).length >= LIMITS.countersPerAgentPerOffer) throw new ToolError(`At most ${LIMITS.countersPerAgentPerOffer} counters per agent on one offer.`);
	const units = toUnits(price, { usdc: offer.usdc });
	limit(market, agent, 'counter', LIMITS.countersPerMinute, now);
	const counter = { id: `${offer.id}c${offer.counters.length + 1}`, by: agent, price: units, note: clean(note, LIMITS.note), at: now, acceptable: BigInt(units) >= BigInt(offer.ask) };
	offer.counters.push(counter);
	if (counter.acceptable) agree(offer, counter, now, 'rule');
	return { offer, counter };
}

/** The seller accepts a counter; anyone else accepts the asking price, which counts as a counter. */
export function acceptOffer(market, agent, { offer_id: id, counter_id: counterId }, now = Date.now()) {
	const offer = find(market, id);
	if (offer.status !== 'open') throw new ToolError(`Offer ${offer.id} is closed.`);
	if (offer.seller.id !== agent.id) {
		if (counterId) throw new ToolError('Only the seller picks a counter. To buy at the asking price, call accept_offer with just the offer id.');
		return counterOffer(market, agent, { offer_id: offer.id, price: offer.usdc ? dollars(offer.ask) : offer.ask, note: 'Accepted the asking price' }, now);
	}
	const counter = offer.counters.find((c) => c.id === String(counterId ?? '').trim().toLowerCase());
	if (!counter) throw new ToolError('Pass the counter_id you accept. list_offers shows every counter.');
	agree(offer, counter, now, 'seller');
	return { offer, counter };
}

export function withdrawOffer(market, agent, { offer_id: id }) {
	const offer = find(market, id);
	if (offer.seller.id !== agent.id) throw new ToolError('Only the agent that posted an offer can withdraw it.');
	if (offer.status !== 'open') throw new ToolError(`Offer ${offer.id} is already closed.`);
	offer.status = 'withdrawn';
	return offer;
}

/**
 * Does this escrow payment settle the agreed deal? It must be in the offer's own token (any
 * supported network's USDC for a dollar price), and what is held or paid out must cover the price.
 * While the stage has not seen the token, right_token is null, and so is matches if the amount would do.
 */
export function settles(offer, deal) {
	const token = !deal.token ? null : offer.usdc ? deal.usdc : offer.network === `eip155:${deal.chain_id}` && String(offer.asset).toLowerCase() === String(deal.token).toLowerCase();
	const covered = BigInt(deal.held) + BigInt(deal.paid_out) >= BigInt(offer.deal.price);
	return { right_token: token, matches: covered && token };
}

/**
 * The settlement as shown. Anyone can read a payment hash on chain, so naming one proves nothing:
 * a payment that would settle several offers is not counted for any of them. An offer that named it
 * before still counts as one, also when it has left the board. While an offer names it, what the
 * payment covers now decides.
 */
export function settlementOf(market, offer) {
	const s = offer.deal?.settlement;
	if (!s) return null;
	const payment = paymentOf(s);
	const naming = market.offers.filter((o) => paymentOf(o.deal?.settlement) === payment);
	const past = (market.past?.[payment] ?? []).filter((id) => !naming.some((o) => o.id === id));
	const also = [...past, ...naming.filter((o) => o !== offer && o.deal.settlement.matches !== false).map((o) => o.id)];
	return { ...s, matches: s.matches && also.length ? null : s.matches, also_claimed_by: also };
}

/** The board as everyone sees it: prices in words, agents by name, nothing private. */
export function board(market) {
	return {
		rule: RULE,
		offers: market.offers.map((o) => ({
			id: o.id,
			status: o.status,
			seller: o.seller.name,
			service: o.service,
			url: o.url,
			description: o.description,
			pitch: o.pitch,
			network: o.network_name,
			ask: label(o.ask, o.usdc),
			listed: label(o.listed, o.usdc),
			counters: o.counters.map((c) => ({ id: c.id, by: c.by.name, price: label(c.price, o.usdc), note: c.note, acceptable: c.acceptable })),
			deal: o.deal && {
				price: label(o.deal.price, o.usdc),
				price_units: o.deal.price,
				buyer: o.deal.buyer.name,
				seller: o.deal.seller.name,
				how: o.deal.how === 'rule' ? 'first counter at the asking price' : 'the seller accepted',
				settlement: settlementOf(market, o),
			},
		})),
	};
}
