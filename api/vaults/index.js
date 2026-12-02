// /api/vaults
//   GET  /api/vaults              discovery feed (open vaults ranked by verified performance)
//   GET  /api/vaults?mine=1       the caller's backed-vault portfolio (auth)
//   POST /api/vaults              451 product_closed: vaults no longer open (closed-products.js)
//
// Vaults are USDC-denominated, each with its own dedicated Solana wallet. Vaults
// are a closed product: no new vault opens and no new money goes in, while
// backers keep redeeming and owners keep winding positions down to cash.

import { cors, json, method, error, wrap } from '../_lib/http.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';
import { traderBadge, resolveUserId } from '../_lib/vault-auth.js';
import { listVaults, listBackedVaults } from '../_lib/vault-store.js';
import { sharePriceE6, roiBps, toBig } from '../_lib/vault-accounting.js';

async function handleList(req, res) {
	if (!method(req, res, ['GET'])) return;
	const url = new URL(req.url, 'http://x');
	const mine = url.searchParams.get('mine') === '1';

	if (mine) {
		const who = await resolveUserId(req);
		if (!who) return error(res, 401, 'unauthorized', 'sign in to see your backed vaults');
		const rows = await listBackedVaults(who.userId, { limit: 60 });
		const items = rows.map((r) => ({
			id: r.id, agent_id: r.agent_id, agent_name: r.agent_name, agent_image: r.agent_image,
			network: r.network, status: r.status, performance_fee_bps: r.performance_fee_bps,
			max_drawdown_bps: r.max_drawdown_bps,
			shares: String(r.shares), cost_basis_atomics: String(r.cost_basis_atomics),
			deposited_atomics: String(r.deposited_atomics), redeemed_atomics: String(r.redeemed_atomics),
			realized_gain_atomics: String(r.realized_gain_atomics), fees_paid_atomics: String(r.fees_paid_atomics),
			backer_agent_id: r.backer_agent_id,
		}));
		return json(res, 200, { data: { items } }, { 'cache-control': 'no-store' });
	}

	const rows = await listVaults({ status: 'open', limit: 60 });
	// Rank by real verified trading performance: fetch each owning agent's badge in
	// parallel, then sort verified-first, then by score, then by capital backing.
	const badges = await Promise.all(rows.map((r) => traderBadge(r.agent_id, r.network).catch(() => null)));
	const items = rows.map((r, i) => {
		const badge = badges[i];
		const lastNav = r.last_nav_atomics != null ? toBig(r.last_nav_atomics) : null;
		return {
			id: r.id, agent_id: r.agent_id, agent_name: r.agent_name,
			agent_image: r.agent_image, agent_description: r.agent_description,
			network: r.network, status: r.status,
			performance_fee_bps: r.performance_fee_bps,
			max_drawdown_bps: r.max_drawdown_bps,
			per_backer_cap_atomics: r.per_backer_cap_atomics != null ? String(r.per_backer_cap_atomics) : null,
			backer_count: r.backer_count,
			lifetime_deposited_atomics: String(r.lifetime_deposited),
			total_shares: String(r.total_shares),
			last_nav_atomics: lastNav != null ? String(lastNav) : null,
			share_price_e6: lastNav != null ? String(sharePriceE6(lastNav, r.total_shares)) : '1000000',
			roi_bps: lastNav != null ? roiBps(lastNav, r.total_shares) : 0,
			reputation: badge,
		};
	});
	items.sort((a, b) => {
		const av = a.reputation?.verified ? 1 : 0; const bv = b.reputation?.verified ? 1 : 0;
		if (av !== bv) return bv - av;
		const as = a.reputation?.score ?? 0; const bs = b.reputation?.score ?? 0;
		if (as !== bs) return bs - as;
		return Number(toBig(b.lifetime_deposited_atomics) - toBig(a.lifetime_deposited_atomics));
	});
	return json(res, 200, { data: { items } }, { 'cache-control': 'public, max-age=15, s-maxage=30' });
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	// Closed product: pooling backers' money behind one trader is an investment
	// fund. Existing vaults stay readable and every exit stays open.
	if (req.method === 'POST') return refuseClosedProduct(res, 'vaults');
	return handleList(req, res);
});
