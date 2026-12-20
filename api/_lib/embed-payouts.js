// Pays sites their accrued share of pay-per-reply revenue through CDP
// Disbursements (POST /v2/disbursements: from a CDP account we own to a
// Coinbase user, or to a USDC address on Base or on Solana).
//
// Off until the platform's owner configures it. Every reply is paid into the
// platform treasury; a site's share only accrues in embed_reply_charges until
// all of these are set:
//
//   EMBED_PAYOUTS_ENABLED=true                     the opt-in
//   COINBASE_DISBURSEMENT_SOURCE_ACCOUNT_ID        the CDP account (account_...) that funds payouts
//   CDP_API_KEY_ID, CDP_API_KEY_SECRET             the CDP key (api/_lib/cdp-v2.js)
//   EMBED_PAYOUT_MIN_USD (default 1.00)            smallest payout per site per pass
//
// Without them runEmbedPayouts() refuses with `disbursements_not_configured`
// and nothing leaves the treasury. There is no other payout path: shares are
// never sent from the Solana leg to anyone without this configuration.
//
// One pass (api/cron/embed-reply-payouts.js):
//   1. Resubmit payouts created but never acknowledged (same idempotency key,
//      so Coinbase returns the first disbursement instead of making a second).
//   2. Read back every submitted disbursement; a success closes it, a failure
//      releases its replies for the next pass and alerts ops.
//   3. For each site with at least the minimum unpaid, claim its unpaid replies
//      and create one disbursement for their total. Claiming is one statement
//      (FOR UPDATE SKIP LOCKED), so two overlapping passes never pay a reply twice.

import { randomUUID } from 'node:crypto';
import { sql } from './db.js';
import { sendOpsAlert } from './alerts.js';
import { cdpV2Credentials, cdpV2Request } from './cdp-v2.js';
import { usdToAtomics } from './embed-reply.js';

export const DEFAULT_MIN_PAYOUT_USD = 1;
const ACCOUNT_ID_RE = /^account_[A-Za-z0-9-]{8,64}$/;

export class PayoutsNotConfiguredError extends Error {
	constructor() {
		super('site payouts are off until the platform Coinbase account is configured');
		this.status = 503;
		this.code = 'disbursements_not_configured';
		this.expose = true;
	}
}

/**
 * @returns {{ sourceAccountId: string, minAtomics: bigint, credentials: object } | null}
 */
export function embedPayoutsConfig() {
	if (String(process.env.EMBED_PAYOUTS_ENABLED || '').toLowerCase() !== 'true') return null;
	const sourceAccountId = String(process.env.COINBASE_DISBURSEMENT_SOURCE_ACCOUNT_ID || '').trim();
	if (!ACCOUNT_ID_RE.test(sourceAccountId)) return null;
	const credentials = cdpV2Credentials();
	if (!credentials) return null;
	const minUsd = Number(process.env.EMBED_PAYOUT_MIN_USD);
	const minAtomics = usdToAtomics(Number.isFinite(minUsd) && minUsd > 0 ? minUsd : DEFAULT_MIN_PAYOUT_USD);
	return { sourceAccountId, minAtomics, credentials };
}

/** USDC atomics (6 decimals) as the decimal string the API takes. */
export function atomicsToDecimal(atomics) {
	const v = BigInt(atomics);
	const whole = v / 1_000_000n;
	const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : whole.toString();
}

/** The disbursement target for a registered site. */
export function disbursementTarget(site) {
	if (site.payout_kind === 'coinbase_user') return { coinbaseUserId: site.payout_target };
	if (site.payout_kind === 'base') return { address: site.payout_target, network: 'base' };
	if (site.payout_kind === 'solana') return { address: site.payout_target, network: 'solana' };
	throw new Error(`unknown payout kind ${site.payout_kind}`);
}

function disbursementBody(config, payout) {
	return {
		source: { accountId: config.sourceAccountId, asset: 'usdc' },
		target: disbursementTarget(payout),
		amount: atomicsToDecimal(payout.amount_atomics),
		asset: 'usdc',
		reason: `three.ws pay-per-reply share for ${payout.host}`,
		externalReferenceId: payout.external_reference_id,
	};
}

async function submit(config, payout) {
	try {
		const d = await cdpV2Request('POST', '/v2/disbursements', {
			body: disbursementBody(config, payout),
			idempotencyKey: payout.external_reference_id,
			credentials: config.credentials,
		});
		const status = d?.status === 'succeeded' ? 'succeeded' : d?.status === 'failed' ? 'failed' : 'submitted';
		await sql`
			update embed_reply_payouts
			set disbursement_id = ${d?.disbursementId || null}, status = ${status},
			    error = ${status === 'failed' ? d?.error?.code || 'failed' : null}, updated_at = now()
			where id = ${payout.id}
		`;
		if (status === 'failed') await release(payout.id, d?.error?.code || 'failed');
		return { id: Number(payout.id), status, disbursementId: d?.disbursementId || null };
	} catch (err) {
		// No answer, or Coinbase refused: the row stays pending with its replies
		// attached, and the next pass resends under the same idempotency key.
		await sql`update embed_reply_payouts set error = ${err?.code || 'submit_failed'}, updated_at = now() where id = ${payout.id}`;
		return { id: Number(payout.id), status: 'pending', error: err?.code || 'submit_failed' };
	}
}

async function release(payoutId, reason) {
	await sql`update embed_reply_charges set payout_id = null where payout_id = ${payoutId}`;
	await sendOpsAlert('Embed reply payout failed', `payout ${payoutId}: ${reason}. Its replies return to the unpaid pool.`).catch(() => {});
}


/**
 * Run one payout pass. Throws PayoutsNotConfiguredError when payouts are off.
 * @returns {Promise<{ resubmitted: object[], reconciled: object[], created: object[] }>}
 */
export async function runEmbedPayouts({ config = embedPayoutsConfig() } = {}) {
	if (!config) throw new PayoutsNotConfiguredError();
	const summary = { resubmitted: [], reconciled: [], created: [] };
	// A site whose payout failed in this pass waits for the next one, so a bad
	// target is retried once per pass, never in a loop.
	const failedSites = new Set();

	const unsent = await sql`
		select p.id, p.site_id, p.amount_atomics::text as amount_atomics, p.external_reference_id, p.disbursement_id, p.status,
		       s.host, s.payout_kind, s.payout_target
		from embed_reply_payouts p join embed_reply_sites s on s.id = p.site_id
		where p.status = 'pending' and p.disbursement_id is null
		order by p.id
	`;
	for (const payout of unsent) {
		const result = await submit(config, payout);
		if (result.status === 'failed') failedSites.add(Number(payout.site_id));
		summary.resubmitted.push(result);
	}

	const open = await sql`
		select p.id, p.site_id, p.amount_atomics::text as amount_atomics, p.external_reference_id, p.disbursement_id, p.status,
		       s.host, s.payout_kind, s.payout_target
		from embed_reply_payouts p join embed_reply_sites s on s.id = p.site_id
		where p.status = 'submitted' and p.disbursement_id is not null
		order by p.id
	`;
	for (const payout of open) {
		try {
			const d = await cdpV2Request('GET', `/v2/disbursements/${encodeURIComponent(payout.disbursement_id)}`, {
				credentials: config.credentials,
			});
			if (d?.status === 'succeeded' || d?.status === 'failed') {
				await sql`
					update embed_reply_payouts set status = ${d.status},
					       error = ${d.status === 'failed' ? d?.error?.code || 'failed' : null}, updated_at = now()
					where id = ${payout.id} and status = 'submitted'
				`;
				if (d.status === 'failed') {
					await release(payout.id, d?.error?.code || 'failed');
					failedSites.add(Number(payout.site_id));
				}
			}
			summary.reconciled.push({ id: Number(payout.id), status: d?.status || 'unknown' });
		} catch (err) {
			summary.reconciled.push({ id: Number(payout.id), status: 'unreadable', error: err?.code || 'read_failed' });
		}
	}

	const due = await sql`
		select site_id, sum(site_share_atomics)::text as unpaid
		from embed_reply_charges
		where payout_id is null and site_share_atomics > 0 and site_id is not null
		group by site_id
		having sum(site_share_atomics) >= ${config.minAtomics.toString()}
		order by site_id
	`;
	for (const row of due) {
		if (failedSites.has(Number(row.site_id))) continue;
		const ref = `embed-reply-payout-${randomUUID()}`;
		const [claimed] = await sql`
			with picked as (
				select id, site_share_atomics from embed_reply_charges
				where site_id = ${row.site_id} and payout_id is null and site_share_atomics > 0
				for update skip locked
			), total as (
				select coalesce(sum(site_share_atomics), 0) as amount from picked
			), payout as (
				insert into embed_reply_payouts (site_id, amount_atomics, external_reference_id)
				select ${row.site_id}, amount, ${ref} from total where amount >= ${config.minAtomics.toString()}
				returning id
			), attached as (
				update embed_reply_charges c set payout_id = payout.id
				from payout where c.id in (select id from picked)
				returning c.id
			)
			select payout.id, (select count(*) from attached)::int as replies from payout
		`;
		if (!claimed) continue;
		const [payout] = await sql`
			select p.id, p.site_id, p.amount_atomics::text as amount_atomics, p.external_reference_id, p.disbursement_id, p.status,
		       s.host, s.payout_kind, s.payout_target
		from embed_reply_payouts p join embed_reply_sites s on s.id = p.site_id
			where p.id = ${claimed.id}
		`;
		const result = await submit(config, payout);
		summary.created.push({ ...result, site_id: Number(row.site_id), replies: claimed.replies, amount_atomics: payout.amount_atomics });
	}
	return summary;
}
