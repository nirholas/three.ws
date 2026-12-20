// GET /api/tab/config -> { enabled, chain_id, chain_name, testnet, explorer, usdc, escrow,
//   operator, min_usd, max_usd, max_uses, settle_threshold_usd, demo_agent_id }
//
// What a page needs before it offers a visitor a tab (docs/agent-tab.md):
// whether Agent Tab is on here, which chain and USDC it uses, the allowed
// ceiling, how many uses a tab takes, and the agent the /agent-tab demo talks
// to. Off answers 200 { enabled: false } so a page can say so instead of
// failing. Nothing here is secret: the operator address is in every tab's terms.

import { getAddress, isAddress } from 'viem';
import { json, method, wrap } from '../_lib/http.js';
import { CHAINS, ESCROW } from '../_lib/agent-tab/escrow.js';
import { usd } from '../_lib/agent-tab/meter.js';
import { agentTabConfig } from '../_lib/agent-tab/service.js';
import { tabCors } from '../_lib/agent-tab/route-helpers.js';
import { isUuid } from '../_lib/validate.js';

export default wrap(async (req, res) => {
	if (tabCors(req, res, 'GET,OPTIONS')) return;
	if (!method(req, res, ['GET'])) return;
	const cache = { 'cache-control': 'public, max-age=60' };
	const config = agentTabConfig();
	if (!config) return json(res, 200, { enabled: false }, cache);
	const chain = CHAINS[config.chainId];
	const demo = String(process.env.AGENT_TAB_DEMO_AGENT_ID || '').trim();
	return json(
		res,
		200,
		{
			enabled: true,
			chain_id: config.chainId,
			chain_name: chain.name,
			testnet: Boolean(chain.testnet),
			explorer: chain.explorer,
			usdc: chain.usdc,
			escrow: ESCROW,
			operator: config.operatorAddress,
			treasury: isAddress(config.receiver) ? getAddress(config.receiver) : null,
			min_usd: usd(config.minUnits),
			max_usd: usd(config.maxUnits),
			max_uses: config.maxCharges || null,
			settle_threshold_usd: usd(config.settleThresholdUnits),
			demo_agent_id: isUuid(demo) ? demo : null,
		},
		cache,
	);
});
