// One redemption pass over every live x402 `batch-settlement` channel.
//
// A voucher is the buyer's signature over a channel's new cumulative amount.
// It is worth nothing until the seller claims it on chain, and a buyer who
// requests a forced close gets back everything unclaimed once the grace period
// (withdrawDelay) ends. This pass is what turns the newest voucher of every
// channel into money, inside that window:
//
//   1. List the (receiver, mint) terms live channels were opened on. A claim
//      and a payout are bound on chain to one payee and one mint, so each set
//      of terms gets its own official BatchChannelManager over a scoped store.
//   2. manager.redeem(): one claim transaction per batch of open channels
//      (maxClaimChannels per transaction), a seal for each closing channel,
//      then one payout transaction per batch of claimed channels.
//   3. Alert when a channel is within one cron interval of its forced close
//      and still holds unclaimed voucher value, and on every claim, seal or
//      payout error the manager reports.
//
// Idempotent per channel: the manager claims only signedMaxClaimable >
// settled and pays out only settled > payoutWatermark, the store never lowers
// either watermark, and a per-network lease keeps two passes from submitting
// the same claim. Runs whether or not X402_BATCH_ENABLED is still set:
// turning the offer off must not strand vouchers buyers already signed.

import { sendOpsAlert } from '../alerts.js';
import {
	BATCH_REDEEM_INTERVAL_SECONDS,
	batchEnabled,
	batchNetwork,
	createBatchRedeemer,
} from './batch.js';
import {
	acquireRedeemLease,
	listChannelsNearForcedClose,
	listLiveChannelTerms,
	releaseRedeemLease,
} from './batch-store.js';

// Postgres "undefined_table": the migration has not been applied here yet.
const UNDEFINED_TABLE = '42P01';

function isMissingTable(err) {
	return err?.code === UNDEFINED_TABLE || /relation "x402_batch_[a-z_]+" does not exist/.test(String(err?.message));
}

function shortId(id) {
	return id.length > 12 ? `${id.slice(0, 6)}...${id.slice(-4)}` : id;
}

/**
 * Run one redemption pass. Resolves a summary the cron returns as JSON.
 * @param {{ alert?: (title: string, detail?: string, opts?: object) => Promise<void> }} [opts]
 */
export async function runBatchRedeemPass({ alert = sendOpsAlert } = {}) {
	const network = batchNetwork();
	const summary = {
		ok: true,
		network,
		intervalSeconds: BATCH_REDEEM_INTERVAL_SECONDS,
		terms: 0,
		claimed: [],
		distributed: [],
		sealed: [],
		transactions: { claim: [], payout: [], seal: [] },
		nearForcedClose: [],
		errors: [],
	};

	let terms;
	try {
		terms = await listLiveChannelTerms(network);
	} catch (err) {
		// Before the migration lands the tables do not exist. With the offer off
		// that is the expected state, not an outage.
		if (isMissingTable(err) && !batchEnabled()) return { ...summary, skipped: 'not_migrated' };
		throw err;
	}
	summary.terms = terms.length;
	if (terms.length === 0) return summary;

	const token = await acquireRedeemLease({ network, ttlSeconds: BATCH_REDEEM_INTERVAL_SECONDS * 2 });
	if (!token) return { ...summary, skipped: 'pass_in_progress' };

	try {
		for (const { receiver, mint } of terms) {
			const onError = (err) => summary.errors.push(`${shortId(receiver)}/${shortId(mint)}: ${err?.message || err}`);
			let redeemer;
			try {
				redeemer = await createBatchRedeemer({
					payTo: receiver,
					asset: mint,
					onClaim: (e) => e.transaction && summary.transactions.claim.push(e.transaction),
					onSettle: (e) => e.transaction && summary.transactions.payout.push(e.transaction),
					onSeal: (e) => e.transaction && summary.transactions.seal.push(e.transaction),
					onError,
				});
				const result = await redeemer.redeem();
				summary.claimed.push(...result.claimed);
				summary.distributed.push(...result.distributed);
				summary.sealed.push(...(result.sealed || []));
			} catch (err) {
				onError(err);
			}
		}
	} finally {
		await releaseRedeemLease({ network, token });
	}

	// What is still unclaimed after this pass and closes before the next one
	// is value the buyer takes back unless someone acts now.
	summary.nearForcedClose = await listChannelsNearForcedClose({
		network,
		withinSeconds: BATCH_REDEEM_INTERVAL_SECONDS,
	});
	if (summary.nearForcedClose.length) {
		const lines = summary.nearForcedClose
			.map((c) => `- ${c.channelId}: ${c.unclaimed} atomic units unclaimed, forced close at ${c.forcedCloseAt}`)
			.join('\n');
		await alert(
			`x402 batch: ${summary.nearForcedClose.length} channel${summary.nearForcedClose.length === 1 ? '' : 's'} near forced close with unclaimed vouchers`,
			`These channels close within one redeem interval (${BATCH_REDEEM_INTERVAL_SECONDS} s) and still hold voucher value ` +
				`the chain has not claimed. After the forced close that value returns to the buyer.\n\n${lines}\n\n` +
				`Check the sponsor wallet's SOL (it pays the seal fee) and the RPC, then run the redeem cron by hand.`,
			{ signature: `x402-batch-forced-close:${summary.nearForcedClose[0].channelId}` },
		);
	}
	if (summary.errors.length) {
		summary.ok = false;
		await alert(
			`x402 batch: redeem pass hit ${summary.errors.length} error${summary.errors.length === 1 ? '' : 's'}`,
			`${summary.errors.map((e) => `- ${e}`).join('\n')}\n\nVouchers stay in x402_batch_channels and the next pass retries them.`,
			{ signature: `x402-batch-redeem-error:${network}` },
		);
	}
	return summary;
}
