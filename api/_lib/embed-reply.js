// Pay per reply for embedded agents: pricing, the sites an agent owner shares
// reply revenue with, the per-reply ledger, and the open channel a returning
// wallet resumes.
//
// The route is api/agents/[id]/reply.js (a paidEndpoint per agent and price);
// the returning-wallet route is api/agents/[id]/reply-session.js; the owner's
// settings are api/agents/[id]/reply-settings.js; payouts are
// api/_lib/embed-payouts.js. Guide: docs/x402-batch-settlement.md, "Pay per
// reply". Storage: api/_lib/migrations/20261218140000_embed_reply_shares.sql.
//
// Money flow. Every reply is paid to the platform treasury (the route's payTo):
// on Solana by `batch-settlement` voucher first, by `exact` otherwise. The
// model behind the reply is chosen and paid exactly as for any embed
// (api/llm/anthropic.js, docs/ai-charges.md); the visitor's payment never
// changes who pays the model. When the agent owner registered the embedding
// site, the site's share of the reply is recorded per reply and paid out later.

import { z } from 'zod';
import { sql } from './db.js';
import { env } from './env.js';
import { isUuid } from './validate.js';
import { normalizeLegacyPolicy } from './embed-policy.js';

const USDC_DECIMALS = 6;
const ATOMICS_PER_USD = 10 ** USDC_DECIMALS;

/** The platform floor: no agent sells a reply below this, in USD. */
export const DEFAULT_REPLY_FLOOR_USD = 0.001;
/** The ceiling an owner may set, in USD: a reply is a fraction of a cent to a few cents. */
export const MAX_REPLY_PRICE_USD = 0.25;
/** The largest share of a reply an owner may give a site, in basis points. */
export const DEFAULT_SITE_SHARE_MAX_BPS = 3000;
/** Output cap of a paid reply, so the price covers a bounded answer. */
export const REPLY_MAX_TOKENS = 1024;

const FIRST_PARTY_HOSTS = ['three.ws', 'localhost'];

export function replyFloorUsd() {
	const raw = Number(process.env.EMBED_REPLY_FLOOR_USD);
	return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REPLY_FLOOR_USD;
}

export function siteShareCapBps() {
	const raw = Number(process.env.EMBED_REPLY_SITE_SHARE_MAX_BPS);
	if (!Number.isInteger(raw) || raw < 0) return DEFAULT_SITE_SHARE_MAX_BPS;
	return Math.min(raw, 10_000);
}

export function usdToAtomics(usd) {
	return BigInt(Math.round(usd * ATOMICS_PER_USD));
}

export function atomicsToUsd(atomics) {
	return Number(BigInt(atomics)) / ATOMICS_PER_USD;
}

export const replySettingsSchema = z.object({
	enabled: z.boolean(),
	price_usd: z.number().positive().max(MAX_REPLY_PRICE_USD),
});

/** The owner's pay-per-reply settings from the agent's meta, normalized. Off by default. */
export function readReplySettings(meta) {
	const raw = meta && typeof meta === 'object' ? meta.pay_per_reply : null;
	const parsed = replySettingsSchema.safeParse(raw || {});
	if (!parsed.success) return { enabled: false, price_usd: replyFloorUsd() };
	return parsed.data;
}

/**
 * What one reply costs, in USDC atomics: the owner's price, never below the
 * platform floor.
 */
export function replyPriceAtomics(settings) {
	const usd = Math.max(Number(settings?.price_usd) || 0, replyFloorUsd());
	return usdToAtomics(usd);
}

/**
 * The agent a reply route names. An embed may point at the agent id or at its
 * avatar id (the same resolution api/llm/anthropic.js applies).
 */
export async function loadReplyAgent(id) {
	if (!isUuid(id)) return null;
	const [row] = await sql`
		select id, user_id, name, meta, embed_policy
		from agent_identities
		where (id = ${id} or avatar_id = ${id}) and deleted_at is null
		order by (id = ${id}) desc
		limit 1
	`;
	if (!row) return null;
	return { ...row, policy: normalizeLegacyPolicy(row.embed_policy), settings: readReplySettings(row.meta) };
}

/** The lowercase hostname of an Origin or Referer header, or null. */
export function siteHostOf(originHeader) {
	if (!originHeader) return null;
	try {
		return new URL(String(originHeader)).hostname.toLowerCase() || null;
	} catch {
		return null;
	}
}

function appHost() {
	try {
		return new URL(env.APP_ORIGIN).hostname.toLowerCase();
	} catch {
		return null;
	}
}

function isFirstParty(host) {
	const own = appHost();
	if (own && host === own) return true;
	return FIRST_PARTY_HOSTS.some((fp) => host === fp || host.endsWith(`.${fp}`));
}

/**
 * Whether a page on `originHeader` may buy replies from this agent: the same
 * allowlist or denylist the embed brain enforces. A caller with no Origin is a
 * program paying for itself, not a browser on someone's site, so it is allowed
 * and earns no site a share.
 */
export function originPermitted(originHeader, policy) {
	if (!originHeader) return true;
	const host = siteHostOf(originHeader);
	if (!host) return false;
	if (isFirstParty(host)) return true;
	const hosts = policy?.origins?.hosts ?? [];
	const mode = policy?.origins?.mode ?? 'allowlist';
	const matched = hosts.some((h) => {
		const lower = String(h).toLowerCase();
		if (lower.startsWith('*.')) return host.endsWith(lower.slice(1)) && host !== lower.slice(2);
		return host === lower;
	});
	return mode === 'allowlist' ? matched : !matched;
}

// ── Sites that share reply revenue ───────────────────────────────────────────

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const BASE_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const COINBASE_USER_RE = /^[A-Za-z0-9-]{8,64}$/;

export const siteSchema = z
	.object({
		host: z.string().trim().toLowerCase().regex(HOST_RE, 'a bare hostname, for example shop.example.com'),
		share_bps: z.number().int().min(0).max(10_000),
		payout_kind: z.enum(['coinbase_user', 'base', 'solana']),
		payout_target: z.string().trim().min(1).max(128),
	})
	.superRefine((s, ctx) => {
		const ok =
			s.payout_kind === 'base'
				? BASE_ADDRESS_RE.test(s.payout_target)
				: s.payout_kind === 'solana'
					? SOLANA_ADDRESS_RE.test(s.payout_target)
					: COINBASE_USER_RE.test(s.payout_target);
		if (!ok) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['payout_target'],
				message:
					s.payout_kind === 'base'
						? 'a 0x address on Base'
						: s.payout_kind === 'solana'
							? 'a Solana address'
							: 'the Coinbase user id the site owner gave you',
			});
		}
		if (s.share_bps > siteShareCapBps()) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['share_bps'],
				message: `at most ${siteShareCapBps()} basis points`,
			});
		}
	});

function presentSite(row) {
	return {
		id: Number(row.id),
		host: row.host,
		share_bps: Number(row.share_bps),
		payout_kind: row.payout_kind,
		payout_target: row.payout_target,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

export async function listReplySites(agentId) {
	const rows = await sql`
		select id, host, share_bps, payout_kind, payout_target, created_at, updated_at
		from embed_reply_sites where agent_id = ${agentId} order by host
	`;
	return rows.map(presentSite);
}

export async function upsertReplySite(agentId, site, userId) {
	const [row] = await sql`
		insert into embed_reply_sites (agent_id, host, share_bps, payout_kind, payout_target, created_by)
		values (${agentId}, ${site.host}, ${site.share_bps}, ${site.payout_kind}, ${site.payout_target}, ${userId})
		on conflict (agent_id, host) do update
		set share_bps = excluded.share_bps,
		    payout_kind = excluded.payout_kind,
		    payout_target = excluded.payout_target,
		    updated_at = now()
		returning id, host, share_bps, payout_kind, payout_target, created_at, updated_at
	`;
	return presentSite(row);
}

export async function deleteReplySite(agentId, host) {
	const rows = await sql`
		delete from embed_reply_sites where agent_id = ${agentId} and host = ${host} returning id
	`;
	return rows.length > 0;
}

/** The registered site for a reply's origin, or null (no share is accrued). */
export async function findReplySite(agentId, host) {
	if (!host) return null;
	const [row] = await sql`
		select id, host, share_bps, payout_kind, payout_target
		from embed_reply_sites where agent_id = ${agentId} and host = ${host}
	`;
	return row ? { ...row, id: Number(row.id), share_bps: Number(row.share_bps) } : null;
}

// ── The per-reply ledger ─────────────────────────────────────────────────────

/**
 * The idempotency key of one paid reply. A batch-settlement voucher commits a
 * new cumulative amount on one channel, so `channel:cumulative` names it
 * uniquely; an exact payment is named by its transaction.
 */
export function replyChargeKey({ network, settled }) {
	const extra = settled?.extra || {};
	if (typeof extra.commitmentId === 'string' && extra.commitmentId) return `batch:${network}:${extra.commitmentId}`;
	const state = extra.channelState;
	if (state?.channelId && state.chargedCumulativeAmount != null) {
		return `batch:${network}:${state.channelId}:${state.chargedCumulativeAmount}`;
	}
	if (settled?.transaction) return `tx:${network}:${settled.transaction}`;
	return null;
}

/** The site's cut of one reply, in atomics, under the platform cap. */
export function siteShareAtomics(amountAtomics, shareBps) {
	const bps = Math.max(0, Math.min(Number(shareBps) || 0, siteShareCapBps()));
	return { bps, atomics: (BigInt(amountAtomics) * BigInt(bps)) / 10_000n };
}

/**
 * Record one paid reply, once. Returns the row (new or the one a retry found).
 */
export async function recordReplyCharge({ chargeKey, agentId, site, siteHost, payer, network, scheme, amountAtomics }) {
	if (!chargeKey) throw new Error('recordReplyCharge: chargeKey is required');
	const share = site ? siteShareAtomics(amountAtomics, site.share_bps) : { bps: 0, atomics: 0n };
	const inserted = await sql`
		insert into embed_reply_charges
			(charge_key, agent_id, site_id, site_host, payer, network, scheme, amount_atomics, site_share_bps, site_share_atomics)
		values
			(${chargeKey}, ${agentId}, ${site?.id ?? null}, ${siteHost ?? null}, ${payer}, ${network}, ${scheme},
			 ${String(amountAtomics)}, ${share.bps}, ${share.atomics.toString()})
		on conflict (charge_key) do nothing
		returning id, amount_atomics::text as amount_atomics, site_share_atomics::text as site_share_atomics
	`;
	if (inserted.length) return { ...inserted[0], created: true };
	const [existing] = await sql`
		select id, amount_atomics::text as amount_atomics, site_share_atomics::text as site_share_atomics
		from embed_reply_charges where charge_key = ${chargeKey}
	`;
	return { ...existing, created: false };
}

/** What a wallet has paid this agent per reply: count and total, in atomics. */
export async function payerReplyTotals({ agentId, payer }) {
	const [row] = await sql`
		select count(*)::int as replies, coalesce(sum(amount_atomics), 0)::text as paid_atomics,
		       max(created_at) as last_reply_at
		from embed_reply_charges where agent_id = ${agentId} and payer = ${payer}
	`;
	return { replies: row?.replies ?? 0, paidAtomics: row?.paid_atomics ?? '0', lastReplyAt: row?.last_reply_at ?? null };
}

/**
 * The wallet's open batch-settlement channel to these terms, with the proof a
 * client needs to resume it: the payer's own newest voucher signature at the
 * signed cumulative. The client verifies that signature itself
 * (checkCorrectiveState from @x402/svm) before it adopts the cumulative, so
 * this answer cannot make a wallet sign for more than it already did.
 */
export async function openReplyChannel({ payer, receiver, mint, network }) {
	const [row] = await sql`
		select channel_id, deposit::text as deposit, charged_cumulative::text as charged,
		       signed_max_claimable::text as signed, settled::text as settled,
		       highest_voucher_signature, state
		from x402_batch_channels
		where payer = ${payer} and receiver = ${receiver} and mint = ${mint} and network = ${network}
		  and status = 'open'
		order by updated_at desc
		limit 1
	`;
	if (!row) return null;
	const state = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
	const channelConfig = state?.channelConfigJson ? JSON.parse(state.channelConfigJson) : state?.channelConfig;
	if (!channelConfig) return null;
	return {
		channelId: row.channel_id,
		channelConfig,
		deposit: row.deposit,
		chargedCumulativeAmount: row.charged,
		remaining: (BigInt(row.deposit) - BigInt(row.charged)).toString(),
		proof: row.highest_voucher_signature
			? {
					channelState: {
						channelId: row.channel_id,
						balance: row.deposit,
						totalClaimed: row.settled,
						withdrawRequestedAt: 0,
						chargedCumulativeAmount: row.charged,
					},
					voucherState: { signedMaxClaimable: row.signed, signature: row.highest_voucher_signature, expiresAt: 0 },
				}
			: null,
	};
}
