// GET /api/cron/strategy-battle-tick: advance the Backtest Battle.
//
// Each tick settles any round whose 24 hours have ended, starts the round that
// began (queued entries become running on a fresh 1 SOL paper bankroll), and
// paper-trades every running entry once against live pump.fun bonding curves
// (api/_lib/strategy-battle.js runBattleTick). A per-round lease keeps
// overlapping ticks from double-filling. Read-only pump-fun.* skill tools are
// the only lookups; there is no wallet and no signer anywhere in this path.
//
// Runs every 2 minutes with a 90s trading budget, under the 120s function
// limit in vercel.json. When the migration has not been applied the tick
// reports skipped: missing_tables instead of failing.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sql } from '../_lib/db.js';
import { makeRuntime } from '../_lib/skill-runtime.js';
import { runBattleTick } from '../_lib/strategy-battle.js';

const BUDGET_MS = 90_000;

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;

	const rt = makeRuntime();
	const result = await runBattleTick({ sql, invoke: rt.invoke, budgetMs: BUDGET_MS });
	return json(res, 200, result);
});
