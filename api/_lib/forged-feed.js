// The /forged feed's data layer: keyset paging, server-side search and sort,
// and moderation for forge_autonomous_props (the props the platform's agents
// bought over x402; written by api/_lib/x402/pipelines/forge-content.js).
//
// Paging is keyset on (sort key, id), never OFFSET, so a prop that lands while
// someone scrolls cannot push a row they already saw onto their next page, and
// equal sort keys (two props at the same price) still have a total order.
//
// Moderation: an operator hides a prop (scripts/forged-moderate.mjs), which
// stamps hidden_at. Every read here excludes hidden rows, including the
// per-category counts, so a category chip can never point at a removed prop.
// The feed's cache keys carry a generation that a hide or unhide bumps, so no
// cached page keeps serving a removed prop: the old keys are simply never read
// again and expire on their own TTL.
//
// Thumbnails: the agents' props are geometry-first (no reference image), so
// the thumbnail cron renders each GLB to a 512px WebP (api/_lib/forged-thumbs.js)
// and stamps thumb_url. Cards show that image and load the 3D model only when
// there is no image yet or the visitor opens it.

import { sql } from './db.js';
import { cacheGet, cacheSet } from './cache.js';

export const SORTS = ['newest', 'oldest', 'priciest', 'novel'];
export const SEARCH_MAX = 100;

const GEN_KEY = 'forged:gen';
// The generation outlives every feed entry by far; when it does expire the feed
// simply starts a new generation, which only costs one cache miss per page.
const GEN_TTL_S = 30 * 24 * 3600;

// ── Schema ───────────────────────────────────────────────────────────────────

let schemaReady = null;

// Columns this layer adds to the buying pipeline's table: moderation
// (hidden_at, hidden_reason) and the thumbnail ledger (thumb_url plus the
// attempt count, lease and last error the render cron keeps per row).
const FEED_COLUMNS = {
	hidden_at: 'timestamptz',
	hidden_reason: 'text',
	thumb_url: 'text',
	thumb_attempts: 'int NOT NULL DEFAULT 0',
	thumb_claimed_at: 'timestamptz',
	thumb_error: 'text',
};

// The columns are added once per warm container. The column check comes first
// so a warm table is never touched by ALTER (which takes an exclusive lock even
// when the column already exists). IF EXISTS on the table keeps a fresh
// database, where the buying pipeline has not created it yet, on the feed's
// normal empty path.
export function ensureFeedColumns() {
	if (!schemaReady) {
		schemaReady = (async () => {
			const names = Object.keys(FEED_COLUMNS);
			const cols = await sql`
				select column_name from information_schema.columns
				where table_name = 'forge_autonomous_props' and column_name = any(${names}::text[])
			`;
			const have = new Set(cols.map((c) => c.column_name));
			for (const name of names) {
				if (have.has(name)) continue;
				// Names and types come from FEED_COLUMNS above, never from input.
				await sql(`ALTER TABLE IF EXISTS forge_autonomous_props ADD COLUMN IF NOT EXISTS ${name} ${FEED_COLUMNS[name]}`, []);
			}
		})().catch((err) => {
			schemaReady = null;
			throw err;
		});
	}
	return schemaReady;
}

// ── Cache generation ─────────────────────────────────────────────────────────

export async function feedGeneration() {
	const gen = await cacheGet(GEN_KEY);
	return gen ? String(gen) : '0';
}

export async function bumpFeedGeneration() {
	const gen = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	await cacheSet(GEN_KEY, gen, GEN_TTL_S);
	return gen;
}

// ── Cursor ───────────────────────────────────────────────────────────────────

// A cursor names the sort it was issued for, the last row's sort key and its
// id. A cursor from another sort, or one this server never issued, is refused
// rather than silently restarting the list.
export function encodeFeedCursor(sort, row) {
	return Buffer.from(JSON.stringify({ s: sort, k: String(row.sort_key), i: String(row.id) })).toString('base64url');
}

export function decodeFeedCursor(sort, cursor) {
	if (!cursor) return null;
	let parsed;
	try {
		parsed = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
	} catch {
		return undefined;
	}
	if (!parsed || parsed.s !== sort || typeof parsed.k !== 'string' || !/^\d{1,19}$/.test(String(parsed.i))) {
		return undefined;
	}
	const k = parsed.k;
	if (sort === 'newest' || sort === 'oldest') {
		if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d{1,6})?([+-]\d\d(:?\d\d)?|Z)?$/.test(k)) return undefined;
	} else if (!/^-?\d{1,20}(\.\d{1,10})?$/.test(k)) {
		return undefined;
	}
	return { key: k, id: String(parsed.i) };
}

// ── Search ───────────────────────────────────────────────────────────────────

// A visitor's query is matched literally: % and _ are LIKE wildcards, so they
// (and the escape character itself) are escaped before the pattern is built.
export function searchPattern(q) {
	const term = String(q || '').trim().slice(0, SEARCH_MAX);
	if (!term) return null;
	return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// ── Reads ────────────────────────────────────────────────────────────────────

function sortParts(sort, after) {
	const k = after?.key ?? null;
	const i = after?.id ?? null;
	switch (sort) {
		case 'oldest':
			return {
				key: sql`coalesce(p.ts, to_timestamp(0))::text`,
				after: sql`(${k}::text IS NULL OR (coalesce(p.ts, to_timestamp(0)), p.id) > (${k}::timestamptz, ${i}::bigint))`,
				order: sql`coalesce(p.ts, to_timestamp(0)) ASC, p.id ASC`,
			};
		case 'priciest':
			return {
				key: sql`coalesce(p.amount_atomic, -1)::text`,
				after: sql`(${k}::text IS NULL OR (coalesce(p.amount_atomic, -1), p.id) < (${k}::bigint, ${i}::bigint))`,
				order: sql`coalesce(p.amount_atomic, -1) DESC, p.id DESC`,
			};
		case 'novel':
			return {
				key: sql`coalesce(p.novelty, -1)::text`,
				after: sql`(${k}::text IS NULL OR (coalesce(p.novelty, -1), p.id) < (${k}::numeric, ${i}::bigint))`,
				order: sql`coalesce(p.novelty, -1) DESC, p.id DESC`,
			};
		default:
			return {
				key: sql`coalesce(p.ts, to_timestamp(0))::text`,
				after: sql`(${k}::text IS NULL OR (coalesce(p.ts, to_timestamp(0)), p.id) < (${k}::timestamptz, ${i}::bigint))`,
				order: sql`coalesce(p.ts, to_timestamp(0)) DESC, p.id DESC`,
			};
	}
}

// One page of visible props. `after` is a decoded cursor (or null for the first
// page). One extra row is read to know whether another page exists without a
// COUNT. Returns { rows, nextCursor }.
export async function listForgedProps({ sort = 'newest', category = null, includeAll = false, q = null, after = null, limit = 24 }) {
	const parts = sortParts(sort, after);
	const pattern = searchPattern(q);
	const rows = await sql`
		SELECT p.id, p.ts, p.prompt, p.category, p.tier, p.status, p.glb_url, p.thumb_url, p.novelty,
		       p.cluster_id, p.tx_sig, p.payer, p.amount_atomic, ${parts.key} AS sort_key,
		       CASE WHEN f.pubkey IS NOT NULL THEN 'fresh' ELSE 'agent' END AS payer_kind
		FROM forge_autonomous_props p
		LEFT JOIN x402_fresh_wallets f ON f.pubkey = p.payer
		WHERE p.hidden_at IS NULL
		  AND (${includeAll} OR (p.status = 'done' AND p.glb_url IS NOT NULL))
		  AND (${category || null}::text IS NULL OR p.category = ${category || null}::text)
		  AND (${pattern}::text IS NULL OR p.prompt ILIKE ${pattern}::text ESCAPE '\\')
		  AND ${parts.after}
		ORDER BY ${parts.order}
		LIMIT ${limit + 1}
	`;
	const page = rows.slice(0, limit);
	const nextCursor = rows.length > limit ? encodeFeedCursor(sort, page[page.length - 1]) : null;
	return { rows: page, nextCursor };
}

// Counts over visible props only, so a hidden prop never shows up in a total or
// a category chip. spent_usdc is the exception on purpose: it is the receipt
// trail of what the agents really paid, and a hidden prop was still paid for.
export async function forgedFeedStats() {
	const [stats] = await sql`
		SELECT count(*) FILTER (WHERE hidden_at IS NULL)::int AS total,
		       count(*) FILTER (WHERE hidden_at IS NULL AND status = 'done' AND glb_url IS NOT NULL)::int AS done,
		       count(*) FILTER (WHERE hidden_at IS NULL AND status = 'queued')::int AS queued,
		       coalesce(sum(amount_atomic), 0)::bigint AS spent_atomic,
		       max(ts) FILTER (WHERE hidden_at IS NULL) AS latest_ts
		FROM forge_autonomous_props
	`;
	const perCategory = await sql`
		SELECT category, count(*)::int AS c FROM forge_autonomous_props
		WHERE hidden_at IS NULL AND status = 'done' AND glb_url IS NOT NULL
		GROUP BY category
	`;
	return {
		total: stats?.total ?? 0,
		done: stats?.done ?? 0,
		queued: stats?.queued ?? 0,
		spent_usdc: Number(stats?.spent_atomic ?? 0) / 1e6,
		categories: Object.fromEntries(perCategory.map((r) => [r.category, r.c])),
		latest_ts: stats?.latest_ts ?? null,
	};
}

// ── Moderation ───────────────────────────────────────────────────────────────

// Hide a prop from every public read. Returns false when no such prop exists.
export async function hideForgedProp(id, reason) {
	await ensureFeedColumns();
	const rows = await sql`
		UPDATE forge_autonomous_props
		SET hidden_at = coalesce(hidden_at, now()), hidden_reason = ${String(reason || '').slice(0, 500) || null}
		WHERE id = ${id}::bigint
		RETURNING id
	`;
	if (!rows.length) return false;
	await bumpFeedGeneration();
	return true;
}

export async function unhideForgedProp(id) {
	await ensureFeedColumns();
	const rows = await sql`
		UPDATE forge_autonomous_props SET hidden_at = NULL, hidden_reason = NULL
		WHERE id = ${id}::bigint
		RETURNING id
	`;
	if (!rows.length) return false;
	await bumpFeedGeneration();
	return true;
}

export async function listHiddenForgedProps(limit = 100) {
	await ensureFeedColumns();
	return sql`
		SELECT id, ts, prompt, category, hidden_at, hidden_reason
		FROM forge_autonomous_props WHERE hidden_at IS NOT NULL
		ORDER BY hidden_at DESC LIMIT ${limit}
	`;
}
