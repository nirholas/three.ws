// Orchestration for staked Event Markets: what a market page needs to render the
// panel, the stake preview, and the unsigned transactions. Route handlers and the
// admin CLI both call in here. Nothing in this module signs or sends a transaction.

import { PublicKey } from '@solana/web3.js';
import { evaluateGate, GATE_MESSAGES } from './gate.js';
import { StakeRefusal } from './limits.js';
import { previewStake, poolShares } from './math.js';
import { TOKENS, TERMS_VERSION } from './config.js';
import { buildPayoutTx, readPool, readPosition } from './chain.js';
import { getPoolByMarket } from './store.js';

const str = (v) => (v == null ? null : v.toString());

function requireWallet(wallet) {
	try {
		return new PublicKey(wallet).toBase58();
	} catch {
		throw new StakeRefusal('invalid_wallet', 'wallet must be a Solana address.');
	}
}

function gateFor(req, principal) {
	const gate = evaluateGate({ req });
	return { ...gate, message: GATE_MESSAGES[gate.reason], signed_in: Boolean(principal?.userId) };
}

/** Public view for the market page. Staked data appears only when the gate is open. */
export async function stakingView(req, marketId, principal, wallet = null) {
	const pool = await getPoolByMarket(marketId);
	if (!pool) return { offered: false };
	const gate = gateFor(req, principal);
	// A viewer who is gated out of NEW stakes still sees their own claim/refund state.
	const chain = await readPool(pool.poolIdHex);
	if (!chain) return { offered: false };
	const token = TOKENS[pool.tokenKey];
	const base = {
		offered: true,
		gate,
		cluster: pool.cluster,
		token: { key: pool.tokenKey, symbol: token.symbol, decimals: pool.decimals, mint: pool.mint },
		status: chain.statusName,
		terms_version: TERMS_VERSION,
		limits: { min: str(pool.minStake), max_stake: str(pool.maxStake), max_pool: str(pool.maxPool), daily_cap: str(token.dailyCap) },
		fee: { fee_bps: chain.feeBps, buyback_share_bps: chain.buybackShareBps },
		lock_at: pool.lockAt,
		void_after: pool.voidAfter,
		total_staked: str(chain.totalStaked),
		outcomes: pool.outcomeIds.map((id, i) => ({ outcome_id: id, staked: str(chain.totals[i]), share: poolShares(chain.totals)[i] })),
		winning_outcome_id: chain.statusName === 'resolved' ? pool.outcomeIds[chain.winningOutcome] : null,
	};
	if (wallet) {
		const position = await readPosition(pool.poolIdHex, requireWallet(wallet));
		if (position) {
			const idx = position.outcome;
			base.position = {
				outcome_id: pool.outcomeIds[idx], amount: str(position.amount),
				claimable: chain.statusName === 'resolved' && idx === chain.winningOutcome,
				refundable: chain.statusName === 'void',
				payout: chain.statusName === 'resolved' && idx === chain.winningOutcome
					? str(previewStake({ totals: chain.totals.map((t, j) => (j === idx ? t - position.amount : t)), feeBps: chain.feeBps, buybackShareBps: chain.buybackShareBps }, idx, position.amount).payout)
					: null,
			};
		}
	}
	return base;
}

export async function preparePayout(marketId, { wallet, kind }) {
	const pool = await getPoolByMarket(marketId);
	if (!pool) throw new StakeRefusal('not_offered', 'This market has no staked version.');
	const w = requireWallet(wallet);
	const chain = await readPool(pool.poolIdHex);
	if (!chain) throw new StakeRefusal('not_offered', 'This market has no staked version.');
	const position = await readPosition(pool.poolIdHex, w);
	if (!position) throw new StakeRefusal('no_position', 'This wallet has nothing to collect on this market. It may already have been paid.');
	if (kind === 'claim') {
		if (chain.statusName !== 'resolved') throw new StakeRefusal('not_resolved', 'This market has not been resolved yet.');
		if (position.outcome !== chain.winningOutcome) throw new StakeRefusal('not_winner', 'This wallet did not back the winning outcome.');
	} else if (chain.statusName !== 'void') {
		throw new StakeRefusal('not_void', 'This market was not voided, so there is nothing to refund.');
	}
	const built = await buildPayoutTx(pool, { wallet: w, kind });
	return { ...built, confirm: { chain: 'solana', cluster: pool.cluster, token: TOKENS[pool.tokenKey].symbol, mint: pool.mint, wallet: w, kind, pool_address: pool.poolAddress } };
}
