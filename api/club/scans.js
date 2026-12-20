// GET /api/club/scans?limit=&dancer=&mint=
//
// The data side of the club's labor market: the token scans dancers have handed
// back for paid jobs (/api/x402/dancer-scan), newest first, plus the last
// 24 hours of the market in numbers (jobs, USDC paid, how much came from people
// and how much from platform agents, distinct tokens read).
//
// Every report here was paid for and settled before it was stored, and each row
// says who paid (`agent` is true for a registered platform wallet, see
// api/_lib/club/tip-rows.js), so agent traffic is never passed off as people.

import { sql, isDbUnavailableError, isDbCapacityError } from '../_lib/db.js';
import { cacheWrap } from '../_lib/cache.js';
import { cors, json, method, wrap, serverError } from '../_lib/http.js';
import { shapeTipRow } from '../_lib/club/tip-rows.js';
import { MINT_RE } from '../_lib/club/scan.js';

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 12;
const CACHE_TTL_S = 5;

// Postgres "column does not exist": the scan migration has not run on this
// database yet. The feed answers empty rather than failing the room.
const UNDEFINED_COLUMN = '42703';

function recent({ limit, dancer, mint }) {
	return sql`
		select ticket_id, dancer, dance, clip, label, payer, network,
		       amount_atomics, asset, started_at, ends_at, created_at, scan,
		       exists (select 1 from x402_ring_wallets w where w.pubkey = club_tips.payer) as is_agent
		from club_tips
		where scan is not null
		  and (${dancer}::text is null or dancer = ${dancer})
		  and (${mint}::text is null or scan->>'mint' = ${mint})
		order by created_at desc
		limit ${limit}
	`;
}

function totals() {
	return sql`
		select
			count(*)::int as jobs,
			count(*) filter (where w.pubkey is not null)::int as agent_jobs,
			coalesce(sum(t.amount_atomics), 0)::text as total_atomics,
			coalesce(sum(t.amount_atomics) filter (where w.pubkey is not null), 0)::text as agent_atomics,
			count(distinct t.scan->>'mint')::int as tokens
		from club_tips t
		left join x402_ring_wallets w on w.pubkey = t.payer
		where t.scan is not null and t.created_at >= now() - interval '24 hours'
	`;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;

	const requested = Number(req.query?.limit);
	const limit = Number.isFinite(requested)
		? Math.min(Math.max(Math.trunc(requested), 1), MAX_LIMIT)
		: DEFAULT_LIMIT;
	const dancerRaw = typeof req.query?.dancer === 'string' ? req.query.dancer.trim() : '';
	const dancer = /^[1-4]$/.test(dancerRaw) ? dancerRaw : null;
	const mintRaw = typeof req.query?.mint === 'string' ? req.query.mint.trim() : '';
	const mint = MINT_RE.test(mintRaw) ? mintRaw : null;

	let rows;
	let sums;
	try {
		[rows, sums] = await Promise.all([
			cacheWrap(`club:scans:${limit}:${dancer || '-'}:${mint || '-'}`, CACHE_TTL_S, () => recent({ limit, dancer, mint })),
			cacheWrap('club:scans:totals', CACHE_TTL_S, totals),
		]);
	} catch (err) {
		if (err?.code === UNDEFINED_COLUMN) {
			return json(res, 200, { scans: [], last24h: { jobs: 0, agentJobs: 0, totalAtomics: '0', agentAtomics: '0', tokens: 0 } });
		}
		if (!isDbUnavailableError(err) && !isDbCapacityError(err)) {
			console.error('[club/scans]', 'code=' + (err?.code || 'none'), err?.detail || err?.message || err);
		}
		return serverError(res, 500, 'db_error', err);
	}

	const s = sums?.[0] || {};
	res.setHeader('cache-control', 'public, max-age=5');
	return json(res, 200, {
		scans: rows.map(shapeTipRow),
		last24h: {
			jobs: s.jobs ?? 0,
			agentJobs: s.agent_jobs ?? 0,
			totalAtomics: s.total_atomics ?? '0',
			agentAtomics: s.agent_atomics ?? '0',
			tokens: s.tokens ?? 0,
		},
	});
});
