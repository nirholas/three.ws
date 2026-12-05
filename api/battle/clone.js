/**
 * Clone the champ: fork a public trader agent's strategy into paper mode.
 *
 *   GET  /api/battle/clone?agent_id=<uuid>   preview: the translated Strategy Lab
 *                                            spec, what was carried over and what
 *                                            was not (public)
 *   POST /api/battle/clone  { agent_id, name?, replace? }
 *                                            enter the translation into the next
 *                                            Backtest Battle round as a paper entry
 *                                            (signed in, CSRF)
 *
 * The translation (api/_lib/strategy-clone.js) reads only the agent's trading
 * rules; nothing about its wallet or private settings leaves the server. The
 * clone trades a 1 SOL paper bankroll, never real funds, and its board row
 * credits the agent it was cloned from.
 *
 * Failure codes: invalid_agent (400), not_found (404: private, deleted, or the
 * agent has never set a strategy), unauthorized (401), already_entered (409,
 * with `entry_id`), round_full, locked (409), invalid_strategy (400, with
 * `errors`), rate_limited (429), unavailable (503).
 */

import { cors, json, method, wrap, error, readJson, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { getSessionUser } from '../_lib/auth.js';
import { requireCsrf } from '../_lib/csrf.js';
import { isUuid } from '../_lib/validate.js';
import { sql } from '../_lib/db.js';
import { solPriceUsd } from '../_lib/sol-price.js';
import { normalizeBattleStrategy, nextRoundId } from '../_lib/strategy-battle.js';
import { isMissingTable, shapeEntry, submitEntry } from '../_lib/strategy-battle-store.js';
import { cloneEntryName, loadClonableStrategy, sniperToLabSpec } from '../_lib/strategy-clone.js';

function unavailable(res) {
	return error(res, 503, 'unavailable', 'Cloning is not available right now. Retry in a moment.');
}

async function translate(agentId) {
	const row = await loadClonableStrategy(sql, agentId);
	if (!row) return null;
	const solUsd = await solPriceUsd();
	const { spec, carried, skipped } = sniperToLabSpec(row, { solUsd });
	return {
		agent: { id: row.agent_id, name: row.agent_name || 'Unnamed trader', image: row.agent_image || null, url: `/trader/${row.agent_id}` },
		spec,
		carried,
		skipped,
		sol_usd: solUsd > 0 ? solUsd : null,
	};
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	if (req.method === 'GET') {
		const params = new URL(req.url, `http://${req.headers.host || 'x'}`).searchParams;
		const agentId = (params.get('agent_id') || '').trim();
		if (!isUuid(agentId)) return error(res, 400, 'invalid_agent', 'agent_id must be a valid agent UUID.');
		try {
			const t = await translate(agentId);
			if (!t) return error(res, 404, 'not_found', 'This trader is private, deleted, or has never set a strategy to clone.');
			const norm = normalizeBattleStrategy(t.spec);
			return json(res, 200, {
				...t,
				default_name: cloneEntryName(t.agent.name),
				round_id: nextRoundId(Date.now()),
				battle_strategy: norm.ok ? norm.strategy : null,
				adjustments: norm.ok ? norm.adjustments : [],
				errors: norm.ok ? [] : norm.errors,
			}, { 'cache-control': 'private, no-store' });
		} catch (err) {
			if (isMissingTable(err)) return unavailable(res);
			throw err;
		}
	}

	const user = await getSessionUser(req, res).catch(() => null);
	if (!user) return error(res, 401, 'unauthorized', 'Sign in to clone a trader into the battle.');
	if (!(await requireCsrf(req, res, user.id))) return;

	const burst = await limits.strategyBattleSubmit(user.id);
	if (!burst.success) return rateLimited(res, burst, 'Too many submissions. Wait a minute and try again.');

	const body = await readJson(req).catch(() => null);
	const agentId = String(body?.agent_id || '').trim();
	if (!isUuid(agentId)) return error(res, 400, 'invalid_agent', 'agent_id must be a valid agent UUID.');

	try {
		const t = await translate(agentId);
		if (!t) return error(res, 404, 'not_found', 'This trader is private, deleted, or has never set a strategy to clone.');
		const out = await submitEntry(sql, {
			userId: user.id,
			name: typeof body?.name === 'string' && body.name.trim() ? body.name : cloneEntryName(t.agent.name),
			spec: t.spec,
			source: 'clone',
			sourceRef: t.agent.id,
			replace: body?.replace === true,
		});
		if (!out.ok) {
			const { status, code, message, ok: _ok, ...extra } = out;
			return error(res, status, code, message, extra);
		}
		return json(res, out.replaced ? 200 : 201, {
			entry: shapeEntry({ ...out.entry, clone_agent_name: t.agent.name }, { viewerId: user.id }),
			round_id: out.round_id,
			replaced: out.replaced,
			agent: t.agent,
			carried: t.carried,
			skipped: t.skipped,
			adjustments: out.adjustments,
		});
	} catch (err) {
		if (isMissingTable(err)) return unavailable(res);
		throw err;
	}
});
