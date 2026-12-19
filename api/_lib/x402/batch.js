// x402 v2 `batch-settlement` on Solana: one deposit, many paid calls, one claim.
//
// `exact` settles every call on chain, so a 20-call session is 20 transactions
// and 20 network fees. `batch-settlement` opens a payment channel once and pays
// each later call with an off-chain voucher: the buyer's ed25519 signature over
// the channel id and the new CUMULATIVE amount. The newest voucher is worth the
// whole session, so the seller claims it once (/api/cron/x402-batch-redeem) and
// a session of any length costs a deposit, a claim and a payout.
//
// Wire protocol, all from the official `@x402/svm/batch-settlement/*` packages
// (no hand-rolled signing or channel accounting):
//   402      accepts[] carries {scheme:'batch-settlement', amount:<price>,
//            extra:{feePayer, receiverAuthorizer, withdrawDelay, tokenProgram,
//            minDeposit, ...}} next to the route's `exact` accepts.
//   deposit  the first call carries a signed channel-open transaction plus the
//            first voucher; the facilitator broadcasts the open before the
//            handler runs.
//   voucher  every later call carries only a voucher. It is verified locally
//            against the channel record in Postgres; nothing touches the chain.
//   refund   the buyer may close cooperatively: the remainder of the deposit
//            goes back to them, the seller keeps what the vouchers cover.
//
// The server half (x402ResourceServer + the server BatchSvmScheme) owns the
// per-request reservation, the commit before the response ships and the
// release when a handler fails. The facilitator half runs in-process, like the
// `upto` facilitator: the sponsor key that already backs the exact
// self-facilitator (X402_FEE_PAYER_SECRET_BASE58) co-signs opens and claims and
// is the channel's receiverAuthorizer. Every store is a Postgres table
// (api/_lib/x402/batch-store.js), because Cloud Run replicas share nothing.

import { env } from '../env.js';
import { loadFeePayerKeypair } from './self-facilitator.js';
import { NETWORK_SOLANA_DEVNET, NETWORK_SOLANA_MAINNET } from './solana-networks.js';
import {
	PgBatchChannelStore,
	PgBatchOperationStore,
	PgBatchPendingSettlementStore,
	PgPaymentChannelStorage,
} from './batch-store.js';

export const BATCH_SCHEME = 'batch-settlement';

// Seconds a buyer's forced close waits before the escrow is released to them.
// Every unclaimed voucher must be claimed (or sealed) inside this window, so
// the redeem cron runs many times per grace period. Bounds are the program's
// own (MIN_WITHDRAW_DELAY / MAX_WITHDRAW_DELAY in @x402/svm).
export const BATCH_DEFAULT_WITHDRAW_DELAY_SECONDS = 86_400;
const MIN_WITHDRAW_DELAY = 900;
const MAX_WITHDRAW_DELAY = 2_592_000;

// How long one paid request may take. The client requires withdrawDelay >= it.
export const BATCH_MAX_TIMEOUT_SECONDS = 300;

// How often /api/cron/x402-batch-redeem runs (vercel.json: every 5 minutes).
// A closing channel's newest voucher must be sealed before its grace period
// ends, so every grace period this deployment opens channels with spans at
// least BATCH_MIN_REDEEM_PASSES passes: a pass or two lost to an RPC outage
// still leaves several more before any voucher value is forfeited. With the
// default 86,400 s grace that is 288 passes; the floor is 1,800 s (6 passes).
export const BATCH_REDEEM_INTERVAL_SECONDS = 300;
export const BATCH_MIN_REDEEM_PASSES = 6;
const MIN_GRACE_SECONDS = Math.max(MIN_WITHDRAW_DELAY, BATCH_MIN_REDEEM_PASSES * BATCH_REDEEM_INTERVAL_SECONDS);

// Error codes the server scheme returns, named here so callers can branch.
export const BATCH_ERRORS = Object.freeze({
	CUMULATIVE_AMOUNT_MISMATCH: 'invalid_batch_settlement_svm_cumulative_amount_mismatch',
	CHANNEL_CLOSING: 'invalid_batch_settlement_svm_channel_closing',
	VOUCHER_SIGNATURE: 'invalid_batch_settlement_svm_voucher_signature',
});

let _bundle = null;
let _bundlePromise = null;
let _override = null;

/** The CAIP-2 network batch channels live on. Mainnet unless overridden. */
export function batchNetwork() {
	return _override?.network || process.env.X402_BATCH_NETWORK || NETWORK_SOLANA_MAINNET;
}

/**
 * The RPC the facilitator and the redeem worker read and broadcast through:
 * X402_BATCH_RPC_URL when set, else the deployment's RPC for the batch
 * network, so a devnet deployment never sends a channel transaction to the
 * mainnet endpoint.
 */
export function batchRpcUrl(network = batchNetwork()) {
	if (process.env.X402_BATCH_RPC_URL) return process.env.X402_BATCH_RPC_URL;
	return network === NETWORK_SOLANA_DEVNET ? env.SOLANA_RPC_URL_DEVNET : env.SOLANA_RPC_URL;
}

/** The forced-close grace period every new channel is opened with. */
export function batchWithdrawDelaySeconds() {
	const raw = Number(process.env.X402_BATCH_WITHDRAW_DELAY_SECONDS);
	if (!Number.isInteger(raw) || raw <= 0) return BATCH_DEFAULT_WITHDRAW_DELAY_SECONDS;
	return Math.min(MAX_WITHDRAW_DELAY, Math.max(MIN_GRACE_SECONDS, raw, BATCH_MAX_TIMEOUT_SECONDS));
}

/** The mint batch routes are priced in: the route's Solana stablecoin asset. */
export function batchAssetMint() {
	return _override?.asset || process.env.X402_BATCH_ASSET_MINT || env.X402_ASSET_MINT_SOLANA || null;
}

/**
 * True when this deployment sells `batch-settlement`: the opt-in flag plus the
 * sponsor key that co-signs channel opens and claims. Unset, no route
 * advertises the scheme and every 402 is exactly what it was before.
 */
export function batchEnabled() {
	if (_override) return true;
	if (String(process.env.X402_BATCH_ENABLED || '').toLowerCase() !== 'true') return false;
	return !!process.env.X402_FEE_PAYER_SECRET_BASE58;
}

/**
 * Test and proof seam. Pass `{ facilitatorClient, signer, network?, asset?,
 * rpcUrl?, withdrawDelay? }` to build the real server scheme over the Postgres
 * stores against a caller-supplied facilitator client (an object with
 * getSupported/verify/settle). Pass null to clear and drop the cached bundle,
 * which is also how a test simulates a process restart.
 */
export function setBatchBundleForTests(opts) {
	_override = opts || null;
	_bundle = null;
	_bundlePromise = null;
}

/** Drop the in-memory bundle only; the next call rebuilds it from Postgres. */
export function resetBatchBundle() {
	_bundle = null;
	_bundlePromise = null;
}

async function productionFacilitator(signer, network, rpcUrl) {
	const [{ x402Facilitator }, svmFac, svmRoot] = await Promise.all([
		import('@x402/core/facilitator'),
		import('@x402/svm/batch-settlement/facilitator'),
		import('@x402/svm'),
	]);
	const facilitatorSigner = svmRoot.toFacilitatorSvmSigner(signer, { defaultRpcUrl: rpcUrl });
	const scheme = new svmFac.BatchSvmScheme(facilitatorSigner, {
		channelStorage: new PgPaymentChannelStorage(),
		pendingSettlementStore: new PgBatchPendingSettlementStore(),
		onStorageError: (err, net, channelId) => {
			console.error(`[x402-batch] facilitator channel storage failed (${net} ${channelId})`, err?.message || err);
		},
	});
	const facilitator = new x402Facilitator().register([network], scheme);
	return {
		getSupported: async () => facilitator.getSupported(),
		verify: (payload, requirements) => facilitator.verify(payload, requirements),
		settle: (payload, requirements) => facilitator.settle(payload, requirements),
	};
}

async function buildBundle() {
	const [{ x402ResourceServer }, svmSrv] = await Promise.all([
		import('@x402/core/server'),
		import('@x402/svm/batch-settlement/server'),
	]);
	const network = batchNetwork();
	const withdrawDelay = _override?.withdrawDelay ?? batchWithdrawDelaySeconds();
	let signer;
	let facilitatorClient;
	let rpcUrl;
	if (_override) {
		signer = _override.signer;
		facilitatorClient = _override.facilitatorClient;
		rpcUrl = _override.rpcUrl;
	} else {
		const { createKeyPairSignerFromBytes } = await import('@solana/kit');
		signer = await createKeyPairSignerFromBytes(loadFeePayerKeypair().secretKey);
		rpcUrl = batchRpcUrl(network);
		facilitatorClient = await productionFacilitator(signer, network, rpcUrl);
	}
	const store = new PgBatchChannelStore({ network });
	const scheme = new svmSrv.BatchSvmScheme({
		receiverAuthorizer: signer,
		withdrawDelay,
		store,
		operationStore: new PgBatchOperationStore(),
	});
	const server = new x402ResourceServer([facilitatorClient]);
	server.register(network, scheme);
	await server.initialize();
	return { server, scheme, store, signer, facilitatorClient, network, rpcUrl, svmSrv };
}

async function bundle() {
	if (_bundle) return _bundle;
	if (!_bundlePromise) {
		_bundlePromise = buildBundle().then(
			(b) => {
				_bundle = b;
				return b;
			},
			(err) => {
				_bundlePromise = null;
				throw err;
			},
		);
	}
	return _bundlePromise;
}

/** A requirement is a batch offer when its scheme says so. */
export function isBatchRequirement(r) {
	return r?.scheme === BATCH_SCHEME;
}

/**
 * Build the `accepts[]` entry for a batch offer: the per-call price, the
 * route's payee, and the facilitator's channel terms folded into `extra`.
 */
export async function buildBatchRequirement({ amountAtomics, payTo, asset = batchAssetMint(), network = batchNetwork() }) {
	const amount = BigInt(amountAtomics);
	if (amount <= 0n) throw new Error('batch: the per-call price must be a positive integer of atomic units');
	if (!payTo) throw new Error('batch: payTo is required');
	if (!asset) throw new Error('batch: no Solana asset mint is configured');
	const b = await bundle();
	const [req] = await b.server.buildPaymentRequirements({
		scheme: BATCH_SCHEME,
		network,
		price: { amount: amount.toString(), asset },
		payTo,
		maxTimeoutSeconds: BATCH_MAX_TIMEOUT_SECONDS,
	});
	if (!req) throw new Error(`batch: the facilitator does not support ${BATCH_SCHEME} on ${network}`);
	return req;
}

/**
 * Verify a batch payment against the requirement it echoes. Runs the server
 * scheme's hooks: a deposit is checked by the facilitator, a voucher on a
 * known channel is checked against the stored cumulative and the payer's
 * signature without leaving this process. Resolves the core VerifyResponse
 * plus `skipHandler` (a cooperative refund answers itself).
 */
export async function verifyBatch({ paymentPayload, requirement }) {
	const b = await bundle();
	const matched = b.server.findMatchingRequirements([requirement], paymentPayload);
	if (!matched) {
		return {
			isValid: false,
			invalidReason: 'batch_requirement_mismatch',
			invalidMessage: "the payment does not echo this route's batch-settlement offer",
		};
	}
	return b.server.verifyPayment(paymentPayload, matched);
}

/**
 * Commit the verified request's charge. A voucher commits to the channel
 * record (no chain call); a deposit broadcasts the channel open first. The
 * returned SettleResponse carries the `extra` the buyer's client needs to
 * confirm its own accounting (commitmentId, chargedAmount, channelState).
 */
export async function settleBatch({ paymentPayload, requirement }) {
	const b = await bundle();
	return b.server.settlePayment(paymentPayload, requirement);
}

/**
 * Release a verified request that will not be charged (the handler threw or
 * the response could not ship). Nothing settles and the reservation clears,
 * so the buyer's next voucher is checked against the unchanged cumulative.
 */
export async function cancelBatch({ paymentPayload, requirement, reason }) {
	const b = await bundle();
	await b.server
		.createPaymentCancellationDispatcher(paymentPayload, requirement)
		.cancel({ reason: reason || 'handler_failed' });
}

/**
 * The corrective `accepts[]` for a cumulative mismatch: the batch entry gains
 * the channel state the server holds plus the buyer's own signature at that
 * cumulative, so the client can resynchronize instead of stranding its
 * deposit. Returns null when there is nothing to correct.
 */
export async function correctiveBatchAccepts({ paymentPayload, requirements, error }) {
	if (error !== BATCH_ERRORS.CUMULATIVE_AMOUNT_MISMATCH) return null;
	const b = await bundle();
	const copy = requirements.map((r) => ({ ...r, extra: r.extra ? { ...r.extra } : r.extra }));
	const enriched = await b.scheme.enrichPaymentRequiredResponse({ requirements: copy, paymentPayload, error });
	return Array.isArray(enriched) ? enriched : copy;
}

/**
 * Build one redemption worker per set of channel terms. Claims and payouts are
 * bound to a payee and a mint on chain, so channels opened to different payees
 * are redeemed by separate managers over a store scoped to those terms.
 */
export async function createBatchRedeemer({ payTo, asset, onClaim, onSettle, onSeal, onError, readSettledWatermark, readPayoutWatermark }) {
	const b = await bundle();
	const terms = await buildBatchRequirement({ amountAtomics: 1n, payTo, asset, network: b.network });
	const store = new PgBatchChannelStore({ network: b.network, receiver: payTo, mint: asset });
	const svmSrv = b.svmSrv;
	const scoped = new svmSrv.BatchSvmScheme({
		receiverAuthorizer: b.signer,
		withdrawDelay: terms.extra.withdrawDelay,
		store,
		operationStore: new PgBatchOperationStore(),
	});
	const options = {
		...(b.rpcUrl ? { rpcUrl: b.rpcUrl } : {}),
		...(_override?.readSettledWatermark ? { readSettledWatermark: _override.readSettledWatermark } : {}),
		...(_override?.readPayoutWatermark ? { readPayoutWatermark: _override.readPayoutWatermark } : {}),
		...(readSettledWatermark ? { readSettledWatermark } : {}),
		...(readPayoutWatermark ? { readPayoutWatermark } : {}),
		...(onClaim ? { onClaim } : {}),
		...(onSettle ? { onSettle } : {}),
		...(onSeal ? { onSeal } : {}),
		...(onError ? { onError } : {}),
	};
	// @x402/svm 2.34 takes the network here and reads each channel's redemption
	// terms from the store. Passing the requirement object (the 2.32 signature)
	// bound the manager to a non-network value, so it refused every claim
	// response as "bound to another network" and redeemed nothing.
	return scoped.createChannelManager(b.facilitatorClient, b.network, options);
}
