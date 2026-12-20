// GET  /api/agents/:id/allowance-link
//   -> 200 { available: true, chain_id, testnet, min_monthly_usd, max_monthly_usd }
//   -> 200 { available: false, reason: 'agent_has_no_evm_wallet', message } when
//      the agent cannot be a spender yet (a 200, not an error: most agents have
//      no Base wallet, and every agent page asks)
// POST /api/agents/:id/allowance-link { monthly_usd, account }
//   -> 201 { url, qr_svg, permission_hash, chain_id, salt, status_url, terms, permission }
//
// The GET lets a page decide whether to show the card at all without exposing
// the agent's wallet address in the public agent payload.
//
// Builds the "Fund this agent monthly" link: a Base spend permission (the
// person's Base account lets this agent's key pull up to monthly_usd of USDC
// every 30 days, for 12 periods) packed into a base.app Prolink and a QR code.
// Nothing is stored and nothing touches the chain here; the person approves by
// signing in the Base app, and GET status_url reads the result from chain.
// Open to owners and visitors alike; rate-limited per IP.
//
// Base Sepolia by default; Base mainnet only when the owner sets
// ALLOWANCE_PROLINK_CHAIN_ID=8453. Doc: docs/agent-allowance.md.

import QRCode from 'qrcode';
import { cors, json, method, wrap, error, rateLimited, readJson } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import {
	AllowanceLinkError,
	allowanceConfig,
	allowanceTerms,
	buildAllowancePermission,
	encodeAllowanceProlink,
	monthlyUnits,
	MIN_MONTHLY_USD,
	MAX_MONTHLY_USD,
} from '../../_lib/allowance-prolink.js';
import { spendPermissionHash } from '../../_lib/agent-passport.js';
import { findAllowanceAgent } from '../../_lib/allowance-agent.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		const rl = await limits.allowanceStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		try {
			const config = allowanceConfig();
			res.setHeader('cache-control', 'private, max-age=60');
			try {
				await findAllowanceAgent(req, req.query?.id);
			} catch (err) {
				if (err instanceof AllowanceLinkError && err.code === 'agent_has_no_evm_wallet') {
					return json(res, 200, {
						available: false,
						reason: err.code,
						message: err.message,
					});
				}
				throw err;
			}
			return json(res, 200, {
				available: true,
				chain_id: config.chainId,
				testnet: config.testnet,
				min_monthly_usd: MIN_MONTHLY_USD,
				max_monthly_usd: MAX_MONTHLY_USD,
			});
		} catch (err) {
			if (err instanceof AllowanceLinkError)
				return error(res, err.status, err.code, err.message);
			throw err;
		}
	}

	const rl = await limits.allowanceLink(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	try {
		const id = req.query?.id;
		const body = (await readJson(req, 4_096).catch(() => null)) || {};
		const allowanceUnits = monthlyUnits(body.monthly_usd);
		const config = allowanceConfig();
		const agent = await findAllowanceAgent(req, id);
		const permission = buildAllowancePermission({
			account: body.account,
			spender: agent.spender,
			chainId: config.chainId,
			allowanceUnits,
			start: Math.floor(Date.now() / 1000),
		});
		const hash = spendPermissionHash(permission, config.chainId);
		const { url } = await encodeAllowanceProlink(permission, config.chainId);
		const qr_svg = await QRCode.toString(url, {
			type: 'svg',
			errorCorrectionLevel: 'M',
			margin: 1,
		});
		const statusUrl = `/api/agents/${agent.id}/allowance/${hash}?account=${permission.account}&salt=${permission.salt}`;
		res.setHeader('cache-control', 'no-store');
		return json(res, 201, {
			url,
			qr_svg,
			permission_hash: hash,
			chain_id: config.chainId,
			testnet: config.testnet,
			salt: permission.salt,
			status_url: statusUrl,
			terms: allowanceTerms(permission, { agentName: agent.name, testnet: config.testnet }),
			permission,
		});
	} catch (err) {
		if (err instanceof AllowanceLinkError) return error(res, err.status, err.code, err.message);
		throw err;
	}
});
