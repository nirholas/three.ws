import { inspectWireTransaction } from '../solana/transaction-v1.js';
import { cacheGet, cacheSet } from '../cache.js';

// Bounded walk-back for the creation signature: getSignaturesForAddress has
// no forward cursor, so finding the first transaction on a mint means paging
// backward from the newest. A heavily-traded coin can have far more history
// than is worth walking on a 60s-cached read, so this caps the cost rather
// than ever hanging the request.
const SIG_PAGE = 1000;
const CREATION_PAGE_BUDGET = 8;

// A mint's creation transaction is immutable once it exists, so a found one is
// cached for 30 days: the walk above is up to nine heavy RPC calls, and the
// receipt that reads it refreshes every 60s per mint. Verdicts that only grow
// truer with time (more history than the walk budget, a transaction pruned past
// the RPC's retention) are cached for a day. Transient failures (an RPC error,
// a brand-new mint the RPC has not indexed yet) are never cached, so the next
// read retries.
const FOUND_TTL_S = 30 * 86_400;
const SETTLED_UNAVAILABLE_TTL_S = 86_400;

function unavailable(reason) {
	return { available: false, reason };
}

/**
 * The mint's creation transaction, cached per network and mint. Walks
 * getSignaturesForAddress backward to the first transaction on a cache miss,
 * then inspects its wire bytes. Never throws: every failure mode returns
 * `{ available: false, reason }`.
 * @param {import('@solana/web3.js').Connection} connection
 * @param {string} mint
 * @param {{ network?: string }} [opts]
 */
export async function findCreation(connection, mint, { network = 'mainnet' } = {}) {
	const key = `coin:creation-tx:${network}:${mint}`;
	const hit = await cacheGet(key);
	if (hit) return hit;
	const { result, ttl } = await walkCreation(connection, mint);
	if (ttl) cacheSet(key, result, ttl).catch(() => {});
	return result;
}

async function walkCreation(connection, mint) {
	const settled = (result) => ({ result, ttl: SETTLED_UNAVAILABLE_TTL_S });
	const transient = (result) => ({ result, ttl: 0 });
	try {
		let before;
		let earliestSig = null;
		let reachedGenesis = false;
		for (let page = 0; page < CREATION_PAGE_BUDGET; page++) {
			const params = before
				? [mint, { limit: SIG_PAGE, commitment: 'confirmed', before }]
				: [mint, { limit: SIG_PAGE, commitment: 'confirmed' }];
			const rpc = await connection._rpcRequest('getSignaturesForAddress', params);
			if (rpc.error)
				throw new Error(rpc.error.message || 'Solana RPC rejected getSignaturesForAddress');
			const sigs = Array.isArray(rpc.result) ? rpc.result : [];
			if (!sigs.length) {
				reachedGenesis = true;
				break;
			}
			earliestSig = sigs[sigs.length - 1];
			if (sigs.length < SIG_PAGE) {
				reachedGenesis = true;
				break;
			}
			before = earliestSig.signature;
		}
		if (!earliestSig)
			return transient(unavailable('this mint has no transaction history on this RPC'));
		if (!reachedGenesis) {
			return settled(
				unavailable(
					'this coin has too much trade history to walk back to its creation transaction within the lookup budget',
				),
			);
		}

		const txRpc = await connection._rpcRequest('getTransaction', [
			earliestSig.signature,
			{ encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
		]);
		if (txRpc.error)
			throw new Error(txRpc.error.message || 'Solana RPC rejected getTransaction');
		if (!txRpc.result) {
			return settled({
				available: false,
				reason: 'the creation transaction is too old for this RPC to serve',
				signature: earliestSig.signature,
			});
		}
		const encoded = txRpc.result.transaction?.[0];
		if (typeof encoded !== 'string') {
			return transient({
				available: false,
				reason: 'the creation transaction came back in an unsupported encoding',
				signature: earliestSig.signature,
			});
		}
		const inspection = inspectWireTransaction(encoded);
		return {
			ttl: FOUND_TTL_S,
			result: {
				available: true,
				signature: earliestSig.signature,
				slot: txRpc.result.slot ?? null,
				block_time: txRpc.result.blockTime ?? null,
				version: inspection.version,
				version_label: inspection.versionLabel,
				bytes: inspection.bytes,
				limit_bytes: inspection.limitBytes,
				utilization_pct: inspection.utilizationPct,
			},
		};
	} catch (e) {
		return transient({ available: false, reason: e?.message || 'creation lookup failed' });
	}
}
