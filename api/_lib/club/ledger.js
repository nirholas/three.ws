// Pole Club ledger: the public record of every payment into and out of the club.
//
// Four kinds of row, all in the club_ledger table
// (api/_lib/migrations/20261222120000_club_ledger.sql):
//   cover   a cover charge settled at the door (/api/x402/club-cover, GET)
//   tip     a dance tip (/api/x402/dance-tip)
//   scan    a token-scan job (/api/x402/dancer-scan)
//   payout  the club treasury paying a dancer her swept tips (club payout sweep)
//
// Inbound rows are written by each route's onSettled hook the moment the payment
// settles, so /club/ledger and its live stream see them within a poll.
//
// Who paid is never guessed from the row. Every read joins the registered
// platform wallets (x402_ring_wallets): a payer found there is a platform agent
// and is labelled with that wallet's name, everyone else is a person. Totals are
// always split the same way, so money the platform's own agents move is never
// counted as what people paid.

import { sql as defaultSql } from '../db.js';
import { env } from '../env.js';
import { chainOf } from './chain.js';
import { SOLANA_USDC_MINT, EVM_USDC } from '../../payments/_config.js';

export const LEDGER_KINDS = Object.freeze(['cover', 'tip', 'scan', 'payout']);
const KIND_SET = new Set(LEDGER_KINDS);
const NETWORKS = new Set(['solana', 'base']);

const BASE_USDC = String(EVM_USDC[8453] || '').toLowerCase();
const ATOMICS_RE = /^[0-9]{1,30}$/;

export const MAX_PAGE = 100;
export const DEFAULT_PAGE = 50;

/** The $THREE mint, read the same way the x402 accept reads it. */
export function threeMint() {
	return env.THREE_TOKEN_MINT;
}

/**
 * Name the token a row moved. Only the three the club takes are named; any
 * other asset is reported by its raw address so nothing is ever mislabelled.
 * Every one of them uses 6 decimals.
 */
export function tokenFor(network, asset) {
	const chain = chainOf(network);
	const a = String(asset || '');
	if (chain === 'solana' && a === SOLANA_USDC_MINT) return { symbol: 'USDC', decimals: 6 };
	if (chain === 'solana' && a === threeMint()) return { symbol: '$THREE', decimals: 6 };
	if (chain === 'base' && a.toLowerCase() === BASE_USDC) return { symbol: 'USDC', decimals: 6 };
	return { symbol: a || 'unknown', decimals: 6 };
}

/** Block explorer link for a settled transaction, or null without a hash. */
export function explorerTxUrl(network, tx) {
	if (!tx) return null;
	const chain = chainOf(network);
	if (chain === 'solana') return `https://solscan.io/tx/${encodeURIComponent(tx)}`;
	if (chain === 'base') return `https://basescan.org/tx/${encodeURIComponent(tx)}`;
	return null;
}

/** Atomic units (6 decimals) as a plain decimal string, no float rounding. */
export function formatAtomics(atomics, decimals = 6) {
	const raw = String(atomics ?? '0');
	if (!ATOMICS_RE.test(raw)) return '0';
	const padded = raw.padStart(decimals + 1, '0');
	const whole = padded.slice(0, -decimals).replace(/^0+(?=\d)/, '');
	const frac = padded.slice(-decimals).replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : whole;
}

/**
 * Write one settled club payment. Idempotent on (kind, tx_hash): a paid retry
 * that re-runs the settle hook, or a backfill that meets the same transaction,
 * writes it once. Returns true when a row was inserted.
 */
export async function recordClubPayment(entry, { sql = defaultSql } = {}) {
	const kind = String(entry?.kind || '');
	if (!KIND_SET.has(kind)) throw new Error(`club ledger: unknown kind "${kind}"`);
	const network = chainOf(entry.network);
	if (!NETWORKS.has(network)) throw new Error(`club ledger: unsupported network "${entry.network}"`);
	const amount = String(entry.amountAtomics ?? '');
	if (!ATOMICS_RE.test(amount)) throw new Error(`club ledger: amount must be atomic units, got "${amount}"`);
	const status = entry.status === 'pending' ? 'pending' : 'settled';

	const rows = await sql`
		insert into club_ledger
			(kind, ref, dancer, dance, payer, payee, network, asset, amount_atomics, tx_hash, status)
		values
			(${kind}, ${entry.ref ?? null}, ${entry.dancer ?? null}, ${entry.dance ?? null},
			 ${entry.payer ?? null}, ${entry.payee ?? null}, ${network}, ${entry.asset ?? null},
			 ${amount}::numeric, ${entry.txHash ?? null}, ${status})
		on conflict do nothing
		returning id
	`;
	return rows.length > 0;
}

/**
 * Build a paidEndpoint `onSettled` hook that records the payment as `kind`.
 * `fromResult` pulls the row's club details (dancer, dance, ref) out of what the
 * route's handler returned. A ledger failure is logged and swallowed: the payment
 * already settled and the buyer already has the good.
 */
export function ledgerOnSettled(kind, fromResult = () => ({}), { sql = defaultSql } = {}) {
	return async function onSettled(settled) {
		if (!settled?.txHash) return;
		let details = {};
		try {
			details = fromResult(settled.result) || {};
		} catch {
			details = {};
		}
		try {
			await recordClubPayment(
				{
					kind,
					...details,
					payer: settled.payer,
					payee: settled.payTo ?? null,
					network: settled.network,
					asset: settled.asset,
					amountAtomics: settled.amountAtomics,
					txHash: settled.txHash,
					status: settled.status,
				},
				{ sql },
			);
		} catch (err) {
			console.error(`[club-ledger] ${kind} write failed`, err?.message || err);
		}
	};
}

/**
 * Parse the page cursor `<iso time>|<uuid>`. Anything malformed reads as no
 * cursor (the newest page), never as an error.
 */
export function parseCursor(raw) {
	const s = typeof raw === 'string' ? raw : '';
	const bar = s.indexOf('|');
	if (bar <= 0) return null;
	const at = new Date(s.slice(0, bar));
	const id = s.slice(bar + 1);
	if (Number.isNaN(at.getTime())) return null;
	if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
	return { at: at.toISOString(), id };
}

export function cursorOf(row) {
	if (!row) return null;
	const at = row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString();
	return `${at}|${row.id}`;
}

/** Normalise the public filter query into values the SQL can bind safely. */
export function parseFilters(query = {}) {
	const pick = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
	const kind = pick(query.kind);
	const network = pick(query.network);
	const token = pick(query.token).replace(/^\$/, '');
	const who = pick(query.who);
	const limitRaw = Number(query.limit);
	return {
		kind: KIND_SET.has(kind) ? kind : null,
		network: NETWORKS.has(network) ? network : null,
		token: token === 'usdc' || token === 'three' ? token : null,
		who: who === 'agent' || who === 'person' ? who : null,
		limit: Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), MAX_PAGE) : DEFAULT_PAGE,
		cursor: parseCursor(query.before),
	};
}

// The select every read shares: the row, the dancer's stage name, and who paid.
// A payer is an agent when its wallet is registered as a platform wallet. Base
// addresses compare case-insensitively (EIP-55 casing varies by client).
function ledgerSelect(sql) {
	return sql`
		select
			l.id, l.kind, l.ref, l.dancer, l.dance, l.payer, l.payee, l.network, l.asset,
			l.amount_atomics::text as amount_atomics, l.tx_hash, l.status, l.created_at,
			d.display_name as dancer_name,
			w.label as agent_label,
			(w.pubkey is not null) as is_agent
		from club_ledger l
		left join club_dancer_wallets d on d.dancer = l.dancer
		left join lateral (
			select rw.pubkey, rw.label
			from x402_ring_wallets rw
			where rw.pubkey = l.payer
			   or (l.network = 'base' and lower(rw.pubkey) = lower(l.payer))
			limit 1
		) w on true
	`;
}

function tokenClause(sql, token) {
	if (token === 'usdc') {
		return sql`and ((l.network = 'solana' and l.asset = ${SOLANA_USDC_MINT}) or (l.network = 'base' and lower(l.asset) = ${BASE_USDC}))`;
	}
	if (token === 'three') return sql`and l.network = 'solana' and l.asset = ${threeMint()}`;
	return sql``;
}

/**
 * One page of the ledger, newest first. Payouts are the club paying out, so the
 * `who` filter (who paid) leaves them out.
 */
export async function listClubLedger(filters, { sql = defaultSql } = {}) {
	const f = filters || parseFilters({});
	const rows = await sql`
		${ledgerSelect(sql)}
		where true
		${f.kind ? sql`and l.kind = ${f.kind}` : sql``}
		${f.network ? sql`and l.network = ${f.network}` : sql``}
		${tokenClause(sql, f.token)}
		${f.who === 'agent' ? sql`and l.kind <> 'payout' and w.pubkey is not null` : sql``}
		${f.who === 'person' ? sql`and l.kind <> 'payout' and w.pubkey is null` : sql``}
		${f.cursor ? sql`and (l.created_at, l.id) < (${f.cursor.at}::timestamptz, ${f.cursor.id}::uuid)` : sql``}
		order by l.created_at desc, l.id desc
		limit ${f.limit + 1}
	`;
	const hasMore = rows.length > f.limit;
	const page = rows.slice(0, f.limit);
	return {
		rows: page.map(shapeLedgerRow),
		next_cursor: hasMore ? cursorOf(page[page.length - 1]) : null,
	};
}

/** Rows written after (at, id), oldest first: what the live stream fans out. */
export async function ledgerRowsAfter({ at, id }, { sql = defaultSql, limit = 50 } = {}) {
	const rows = await sql`
		${ledgerSelect(sql)}
		where (l.created_at, l.id) > (${at}::timestamptz, ${id}::uuid)
		order by l.created_at asc, l.id asc
		limit ${limit}
	`;
	return rows;
}

/**
 * Totals for a window, split by who paid, kind and token. Inbound kinds are
 * split agent/person; payouts are reported on their own.
 */
export async function clubLedgerTotals({ hours = 24 } = {}, { sql = defaultSql } = {}) {
	const span = Math.min(Math.max(Math.trunc(Number(hours) || 24), 1), 24 * 365);
	const rows = await sql`
		select
			l.kind, l.network, l.asset,
			(w.pubkey is not null) as is_agent,
			count(*)::int as count,
			coalesce(sum(l.amount_atomics), 0)::text as atomics
		from club_ledger l
		left join lateral (
			select rw.pubkey from x402_ring_wallets rw
			where rw.pubkey = l.payer
			   or (l.network = 'base' and lower(rw.pubkey) = lower(l.payer))
			limit 1
		) w on true
		where l.created_at > now() - make_interval(hours => ${span})
		group by l.kind, l.network, l.asset, (w.pubkey is not null)
	`;
	return summariseTotals(rows, span);
}

/** Fold grouped total rows into the public shape. PURE. */
export function summariseTotals(rows, hours) {
	const empty = () => ({ count: 0, by_token: {} });
	const out = { hours, people: empty(), agents: empty(), payouts: empty() };
	for (const r of rows || []) {
		const bucket = r.kind === 'payout' ? out.payouts : r.is_agent ? out.agents : out.people;
		const { symbol } = tokenFor(r.network, r.asset);
		const key = `${symbol} on ${chainOf(r.network) === 'base' ? 'Base' : 'Solana'}`;
		const prev = BigInt(bucket.by_token[key]?.atomics || '0');
		const next = prev + BigInt(ATOMICS_RE.test(String(r.atomics)) ? r.atomics : '0');
		bucket.count += Number(r.count) || 0;
		bucket.by_token[key] = { atomics: next.toString(), amount: formatAtomics(next.toString()) };
	}
	return out;
}

/** The public shape of one ledger row. PURE. */
export function shapeLedgerRow(r) {
	const { symbol, decimals } = tokenFor(r.network, r.asset);
	const payout = r.kind === 'payout';
	return {
		id: r.id,
		kind: r.kind,
		ref: r.ref ?? null,
		dancer: r.dancer ?? null,
		dancer_name: r.dancer_name ?? (r.dancer ? `Dancer ${r.dancer}` : null),
		dance: r.dance ?? null,
		payer: r.payer ?? null,
		payee: r.payee ?? null,
		agent: !payout && r.is_agent === true,
		agent_label: !payout && r.is_agent === true ? r.agent_label || 'Platform agent' : null,
		network: chainOf(r.network),
		token: symbol,
		amount_atomics: String(r.amount_atomics ?? '0'),
		amount: formatAtomics(r.amount_atomics, decimals),
		tx_hash: r.tx_hash ?? null,
		tx_url: explorerTxUrl(r.network, r.tx_hash),
		status: r.status === 'pending' ? 'pending' : 'settled',
		created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
	};
}
