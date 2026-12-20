// The agent side of a "Fund this agent monthly" link: which agent, whether the
// caller may see it, and the EVM key that is the spend permission's spender.
// Shared by POST /api/agents/:id/allowance-link and GET /api/agents/:id/allowance/:hash.

import { sql } from './db.js';
import { getSessionUser } from './auth.js';
import { isUuid } from './validate.js';
import { AllowanceLinkError } from './allowance-prolink.js';

/**
 * Returns { id, name, spender } or throws AllowanceLinkError. A private agent
 * answers 404 to everyone but its owner, like the agent's other public routes.
 * The spender is the agent's custodial EVM wallet (agent_identities.wallet_address).
 */
export async function findAllowanceAgent(req, id) {
	if (!isUuid(id)) throw new AllowanceLinkError('not_found', 'agent not found', 404);
	const [agent] = await sql`
		select id, name, is_public, user_id, wallet_address
		from agent_identities
		where id = ${id} and deleted_at is null
	`;
	if (!agent) throw new AllowanceLinkError('not_found', 'agent not found', 404);
	if (!agent.is_public) {
		const viewer = await getSessionUser(req).catch(() => null);
		if (!viewer || viewer.id !== agent.user_id)
			throw new AllowanceLinkError('not_found', 'agent not found', 404);
	}
	if (
		typeof agent.wallet_address !== 'string' ||
		!/^0x[0-9a-fA-F]{40}$/.test(agent.wallet_address)
	) {
		throw new AllowanceLinkError(
			'agent_has_no_evm_wallet',
			'this agent has no Base wallet yet, so it cannot receive a monthly allowance',
			409,
		);
	}
	return { id: agent.id, name: agent.name, spender: agent.wallet_address };
}
