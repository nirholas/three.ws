// GET /api/cron/notion-sync: write new Forge models into connected Notion
// workspaces. Every 2 minutes (vercel.json crons) it visits each connection
// that is not backing off and either still needs its database or has a
// finished model Notion does not have yet, and brings it up to date within a
// time budget; anything left is picked up on the next run. One query when no
// connection has work, so an idle tick costs nothing at Notion.
// Library: api/_lib/notion.js. Docs: docs/notion.md.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { notionConfigured, dueNotionConnections, syncNotionConnection } from '../_lib/notion.js';

const BUDGET_MS = 90_000;

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	if (!notionConfigured()) return json(res, 200, { ok: true, skipped: 'not_configured', detail: 'missing NOTION_CLIENT_ID or NOTION_CLIENT_SECRET' });

	const deadline = Date.now() + BUDGET_MS;
	const due = await dueNotionConnections();
	const totals = { visited: 0, synced: 0, needs_page: 0, revoked: 0, errors: 0, busy: 0 };
	for (const botId of due) {
		if (Date.now() > deadline) break;
		const r = await syncNotionConnection(botId, { deadline });
		totals.visited++;
		totals.synced += r.synced;
		if (r.skipped === 'locked') totals.busy++;
		else if (r.status === 'revoked') totals.revoked++;
		else if (r.status === 'needs_page') totals.needs_page++;
		if (r.error && r.status !== 'revoked') totals.errors++;
	}
	return json(res, 200, { ok: true, due: due.length, ...totals }, { 'cache-control': 'no-store' });
});
