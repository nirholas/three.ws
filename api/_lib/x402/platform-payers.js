// @ts-check
// Every wallet whose x402 payments were the platform paying itself.
//
// The x402 ring, its seed cron and the fresh single-use worker wallets pay
// three.ws's own paid endpoints from platform money, and the circulation and
// ring-persona agents did too before the circulation engine closed (closed
// product `synthetic_activity`, api/_lib/closed-products.js). Their settlements
// sit in x402_self_facilitator_log beside real ones. Public figures subtract
// them by payer, so a published settlement count or volume only counts outside
// payers.
//
// The set is the union of:
//   - ringAllowedAddresses(): ring role wallets, the enabled x402_ring_wallets
//     registry, every platform signer, the pay-to extras and their USDC ATAs;
//   - every x402_ring_wallets pubkey, enabled or retired;
//   - every x402_fresh_wallets pubkey and USDC ATA, whatever its age (the
//     allowlist only keeps the recent ones for the leak scanner's window);
//   - the Solana address of every circulation or ring-persona agent.
//
// Each read degrades on its own: a missing table shrinks the set, it never
// fails the public figure that asked for it.

import { ringAllowedAddresses } from './ring-allowlist.js';

/**
 * @param {{ sql?: Function }} [deps] inject the sql tag (tests); defaults to _lib/db.js
 * @returns {Promise<Set<string>>}
 */
export async function platformPayerWallets(deps = {}) {
	const sql = deps.sql || (await import('../db.js')).sql;
	const out = new Set();
	try {
		for (const a of await ringAllowedAddresses({ sql })) out.add(a);
	} catch (err) {
		console.warn('[platform-payers] ring allowlist unavailable:', err?.message);
	}
	const reads = [
		() => sql`SELECT pubkey AS a, NULL::text AS b FROM x402_ring_wallets`,
		() => sql`SELECT pubkey AS a, usdc_ata AS b FROM x402_fresh_wallets`,
		() => sql`
			SELECT meta->>'solana_address' AS a, NULL::text AS b
			FROM agent_identities
			WHERE (meta->>'circulation' = 'true' OR meta->>'ring_persona' IS NOT NULL)
			  AND COALESCE(meta->>'solana_address', '') <> ''`,
	];
	const results = await Promise.allSettled(reads.map((read) => read()));
	for (const r of results) {
		if (r.status !== 'fulfilled') continue;
		for (const row of r.value) {
			if (row?.a) out.add(row.a);
			if (row?.b) out.add(row.b);
		}
	}
	return out;
}
