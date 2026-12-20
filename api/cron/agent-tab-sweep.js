// GET/POST /api/cron/agent-tab-sweep: drives Agent Tabs by the clock (every 5
// minutes, docs/agent-tab.md).
//
// Settles tabs whose pending charges reach AGENT_TAB_SETTLE_THRESHOLD_USD,
// captures then voids tabs within 10 minutes of their authorizationExpiry,
// finishes tabs left closing by a failed close, and marks tabs nobody signed
// (or that hold nothing after expiry) as expired. Bounded batch per run; one
// failing tab never stops the rest; one JSON log line per tab
// (api/_lib/agent-tab/service.js sweepTabs). Off until Agent Tab is configured.
//
// Auth: the shared, fail-closed cron gate (api/_lib/cron-auth.js).

import { cors, json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sweepTabs } from '../_lib/agent-tab/service.js';

export const maxDuration = 300;

export default wrapCron(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;

	const t0 = Date.now();
	const summary = await sweepTabs({ limit: 25 });
	const allFailed = summary.scanned > 0 && summary.failed === summary.scanned;
	return json(res, allFailed ? 502 : 200, { ok: !allFailed, ms: Date.now() - t0, ...summary });
}, { maxDurationMs: maxDuration * 1000 });
