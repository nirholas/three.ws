// Coin Control: the on-chain half of a coin's fee engine.
//
//   boughtTokens          how many tokens a confirmed buy delivered to the agent
//   burnAgentTokens       destroy tokens the agent wallet holds (SPL burnChecked)
//
// The burn moves no value to anyone, so it has no spend reservation; the leg that
// calls it records the signature on the run receipt.

import { PublicKey } from '@solana/web3.js';
import { createBurnCheckedInstruction } from '@solana/spl-token';
import { solanaConnection } from '../solana/connection.js';
import { submitProtected } from '../execution-engine.js';
import { loadBuyerAgentKeypair } from '../agent-purchase.js';
import { associatedTokenAddress, resolveMint } from '../custody/builders.js';
import { tokenDeltaFromMeta } from './core.js';

/**
 * Raw token units the agent wallet gained in a confirmed transaction. The
 * transaction can take a few seconds to become readable after confirmation, so
 * this polls the chain with backoff before giving up.
 */
export async function boughtTokens({ network, signature, owner, mint, tries = 6 }) {
	const connection = solanaConnection({ network });
	let wait = 1000;
	for (let i = 0; i < tries; i++) {
		const tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
		if (tx?.meta) {
			if (tx.meta.err) throw Object.assign(new Error('The buy transaction failed on chain, so there is nothing to burn.'), { code: 'buy_failed' });
			return tokenDeltaFromMeta(tx.meta, owner, mint);
		}
		await new Promise((r) => setTimeout(r, wait));
		wait = Math.min(wait * 2, 8000);
	}
	throw Object.assign(new Error('The buy confirmed, but its transaction could not be read yet, so the burn waits for the next settle pass.'), { code: 'tx_unreadable' });
}

/**
 * Burn tokens of `mint` from the agent wallet: exactly what the buy with
 * signature `buySignature` delivered (read from the confirmed transaction), or
 * `amountRaw` when given. Never burns more than the wallet holds, so tokens the
 * agent held before the buy are untouched.
 * @returns {Promise<{ signature: string, burned: bigint, bought: bigint|null, decimals: number }>}
 */
export async function burnAgentTokens({ agentId, userId, network, mint, amountRaw = null, buySignature = null }) {
	const connection = solanaConnection({ network });
	const mintPk = new PublicKey(mint);
	const { keypair } = await loadBuyerAgentKeypair({ agentId, userId, reason: 'coin_control_burn' });
	const bought = buySignature
		? await boughtTokens({ network, signature: buySignature, owner: keypair.publicKey.toBase58(), mint })
		: null;
	const want = bought ?? BigInt(amountRaw ?? 0);
	if (want <= 0n) throw Object.assign(new Error('The buy delivered no tokens to the agent wallet, so nothing was burned.'), { code: 'nothing_to_burn' });
	const mintInfo = await resolveMint(connection, mintPk);
	const ata = associatedTokenAddress(mintPk, keypair.publicKey, mintInfo.programId, 'owner');
	let held = 0n;
	try {
		held = BigInt((await connection.getTokenAccountBalance(ata, 'confirmed')).value.amount);
	} catch {
		held = 0n;
	}
	const amount = want < held ? want : held;
	if (amount <= 0n) throw Object.assign(new Error('The agent wallet holds none of this coin, so nothing was burned.'), { code: 'nothing_to_burn' });
	const ix = createBurnCheckedInstruction(ata, mintPk, keypair.publicKey, amount, mintInfo.decimals, [], mintInfo.programId);
	const { signature } = await submitProtected({ network, connection, payer: keypair, instructions: [ix] });
	return { signature, burned: amount, bought, decimals: mintInfo.decimals };
}
