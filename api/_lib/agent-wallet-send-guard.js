// Checks every owner-initiated send out of an agent's custodial wallet runs
// before the key is touched, on top of the spend policy. Mirrors the guards in
// the withdraw paths (api/agents/solana-wallet.js, api/_lib/evm-leg/wallet.js)
// for sends that do not go through them (api/portfolio/[action].js).

import { sql } from './db.js';
import { assertPlatformSigningAllowed } from './custody/signing.js';

/**
 * Throws 409 balance_listed while the agent's balance is part of a marketplace
 * listing that has open bids or is settling: that balance belongs to the sale.
 */
export async function assertBalanceNotListed(agentId) {
	const [promised] = await sql`
		SELECT l.id FROM agent_listings l
		WHERE l.agent_id = ${agentId} AND l.include_balance
		  AND (l.status = 'settling' OR (l.status = 'active' AND EXISTS (
		        SELECT 1 FROM agent_listing_bids b WHERE b.listing_id = l.id AND b.status = 'open')))
		LIMIT 1
	`;
	if (promised) {
		throw Object.assign(
			new Error("This wallet's balance is part of a marketplace listing with open bids; delist it at /marketplace/agents/dashboard before sending."),
			{ status: 409, code: 'balance_listed', expose: true },
		);
	}
}

/** The platform must be allowed to sign for the agent, and its balance must not be promised to bidders. */
export async function guardOwnerWalletSend({ agentId }) {
	await assertPlatformSigningAllowed(agentId);
	await assertBalanceNotListed(agentId);
}
