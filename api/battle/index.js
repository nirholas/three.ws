/**
 * Backtest Battle: the public board and new entries.
 *
 *   GET  /api/battle?round=<YYYY-MM-DD|next>   one round's board (default: today's
 *                                              live round), the round picker, the
 *                                              viewer's own recent entries, the rules
 *   POST /api/battle  { name, strategy, replace? }
 *                                              enter a Strategy Lab spec into the next
 *                                              round (signed in, CSRF)
 *
 * Every UTC day is one round. Entries submitted today trade tomorrow from
 * 00:00 to 24:00 UTC on a 1 SOL paper bankroll against live pump.fun bonding
 * curves (api/_lib/strategy-battle.js, cron api/cron/strategy-battle-tick.js).
 * Nothing here can move a token.
 *
 * Failure codes the page turns into guidance: unauthorized (401),
 * invalid_name, invalid_strategy (400, with `errors`), already_entered (409,
 * with `entry_id`), round_full, locked (409), rate_limited (429),
 * unavailable (503: tables not migrated or database unreachable).
 */

import { cors, json, method, wrap, error, readJson, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { getSessionUser } from '../_lib/auth.js';
import { requireCsrf } from '../_lib/csrf.js';
import { sql } from '../_lib/db.js';
import { isMissingTable, loadBoard, resolveBoardRoundId, shapeEntry, submitEntry } from '../_lib/strategy-battle-store.js';

function unavailable(res) {
	return error(res, 503, 'unavailable', 'The battle board is not available right now. Retry in a moment.');
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const user = await getSessionUser(req, res).catch(() => null);

	if (req.method === 'GET') {
		const params = new URL(req.url, `http://${req.headers.host || 'x'}`).searchParams;
		const roundId = resolveBoardRoundId((params.get('round') || '').trim());
		try {
			const board = await loadBoard(sql, { roundId, viewerId: user?.id || null });
			return json(res, 200, { ...board, viewer: { signed_in: Boolean(user) } }, { 'cache-control': 'private, no-store' });
		} catch (err) {
			if (isMissingTable(err)) return unavailable(res);
			throw err;
		}
	}

	if (!user) return error(res, 401, 'unauthorized', 'Sign in to enter the battle.');
	if (!(await requireCsrf(req, res, user.id))) return;

	const burst = await limits.strategyBattleSubmit(user.id);
	if (!burst.success) return rateLimited(res, burst, 'Too many submissions. Wait a minute and try again.');

	const body = await readJson(req).catch(() => null);
	if (!body || typeof body !== 'object') return error(res, 400, 'invalid_body', 'Send { name, strategy }.');

	try {
		const out = await submitEntry(sql, {
			userId: user.id,
			name: body.name,
			spec: body.strategy,
			source: 'lab',
			replace: body.replace === true,
		});
		if (!out.ok) {
			const { status, code, message, ok: _ok, ...extra } = out;
			return error(res, status, code, message, extra);
		}
		return json(res, out.replaced ? 200 : 201, {
			entry: shapeEntry(out.entry, { viewerId: user.id }),
			round_id: out.round_id,
			replaced: out.replaced,
			adjustments: out.adjustments,
		});
	} catch (err) {
		if (isMissingTable(err)) return unavailable(res);
		throw err;
	}
});
