// GET /api/twin/:id/history?tag=&from=&to=&points=&format=json|csv
//
// Downsampled history for one tag (one row per minute, merged to at most
// `points`). `format=csv` is the export. Times are ISO strings or epoch ms.

import { cors, error, json, method, rateLimited, wrap } from '../../_lib/http.js';
import { limits } from '../../_lib/rate-limit.js';
import { resolveTwinAccess } from '../../_lib/twin/http.js';
import { history } from '../../_lib/twin/tools.js';
import { historyCsv } from '../../_lib/twin/store.js';

function when(v) {
	if (v === undefined || v === '') return undefined;
	const d = new Date(/^\d+$/.test(String(v)) ? Number(v) : String(v));
	return Number.isNaN(d.getTime()) ? null : d;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const access = await resolveTwinAccess(req, res, 'read', req.query?.id);
	if (!access) return;
	const rl = await limits.homeRead(access.caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many twin reads, slow down');

	const tag = String(req.query?.tag || '');
	if (!tag) return error(res, 400, 'invalid_request', 'tag is required.');
	const from = when(req.query?.from);
	const to = when(req.query?.to);
	if (from === null || to === null) return error(res, 400, 'invalid_request', 'from and to must be ISO times or epoch milliseconds.');
	const csv = req.query?.format === 'csv';
	const points = await history(access.twin, access.caller.userId, tag, { from, to, maxPoints: csv ? 2000 : Number(req.query?.points) || 300 });

	if (csv) {
		res.statusCode = 200;
		res.setHeader('content-type', 'text/csv; charset=utf-8');
		res.setHeader('content-disposition', `attachment; filename="twin-history.csv"`);
		res.setHeader('cache-control', 'no-store');
		return res.end(historyCsv(tag, points));
	}
	return json(res, 200, { tag, points });
});
