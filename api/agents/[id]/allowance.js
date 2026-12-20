// GET /api/agents/:id/allowance/:hash?account=0x..&salt=..
//   -> { state, permission_hash, chain_id, allowance_units, remaining_units?, spent_units?, period_start?, period_end?, start, end }
//
// The live status of a "Fund this agent monthly" grant, read from the
// SpendPermissionManager on chain: pending, signed (the person signed in the
// Base app; it lands on chain at the agent's first pull), active (with what is
// left this period), revoked or expired. The permission is rebuilt from the
// agent, the account and the salt the link packed, and must hash to :hash, so a
// status URL can only ever describe the grant its link asked for.
// Doc: docs/agent-allowance.md.

import { cors, json, method, wrap, error, rateLimited } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import {
	AllowanceLinkError,
	allowanceClient,
	allowanceConfig,
	permissionFromSalt,
	readAllowanceStatus,
} from '../../_lib/allowance-prolink.js';
import { spendPermissionHash } from '../../_lib/agent-passport.js';
import { findAllowanceAgent } from '../../_lib/allowance-agent.js';

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;

	const rl = await limits.allowanceStatus(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	try {
		const { id, hash, account, salt } = req.query || {};
		if (typeof hash !== 'string' || !HASH_RE.test(hash))
			throw new AllowanceLinkError(
				'invalid_hash',
				'hash must be a 32-byte 0x permission hash',
			);
		if (typeof salt !== 'string' || !salt)
			throw new AllowanceLinkError(
				'invalid_salt',
				'salt is required (it is part of the status_url the link returned)',
			);
		const config = allowanceConfig();
		const agent = await findAllowanceAgent(req, id);
		const permission = permissionFromSalt({
			account,
			spender: agent.spender,
			chainId: config.chainId,
			salt,
		});
		if (spendPermissionHash(permission, config.chainId).toLowerCase() !== hash.toLowerCase()) {
			throw new AllowanceLinkError(
				'permission_mismatch',
				'this link no longer matches the agent (its wallet may have changed); make a new one',
				409,
			);
		}
		let status;
		try {
			status = await readAllowanceStatus(permission, {
				chainId: config.chainId,
				client: allowanceClient(config),
			});
		} catch {
			throw new AllowanceLinkError(
				'chain_unavailable',
				'could not read the Base network right now; try again in a moment',
				502,
			);
		}
		res.setHeader('cache-control', 'no-store');
		return json(res, 200, {
			...status,
			chain_id: config.chainId,
			testnet: config.testnet,
			explorer: config.explorer,
		});
	} catch (err) {
		if (err instanceof AllowanceLinkError) return error(res, err.status, err.code, err.message);
		throw err;
	}
});
