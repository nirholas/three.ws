/**
 * Backtest Battle: one entry.
 *
 *   GET    /api/battle/<entry uuid>   the entry, its round, its rules and every
 *                                     paper position (public)
 *   DELETE /api/battle/<entry uuid>   withdraw a queued entry before its round
 *                                     locks (the person who entered it, CSRF)
 *
 * A running or settled entry cannot be withdrawn: it is part of the public
 * record of that round.
 */

import { cors, json, method, wrap, error, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { getSessionUser } from '../_lib/auth.js';
import { requireCsrf } from '../_lib/csrf.js';
import { isUuid } from '../_lib/validate.js';
import { sql } from '../_lib/db.js';
import { isMissingTable, loadEntry, withdrawEntry } from '../_lib/strategy-battle-store.js';

function unavailable(res) {
	return error(res, 503, 'unavailable', 'The battle board is not available right now. Retry in a moment.');
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,DELETE,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'DELETE'])) return;

	const id = String(req.query?.id || '').trim();
	if (!isUuid(id)) return error(res, 400, 'invalid_entry', 'The entry id must be a UUID.');

	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const user = await getSessionUser(req, res).catch(() => null);

	try {
		if (req.method === 'GET') {
			const out = await loadEntry(sql, { id, viewerId: user?.id || null });
			if (!out) return error(res, 404, 'not_found', 'No such battle entry.');
			return json(res, 200, out, { 'cache-control': 'private, no-store' });
		}

		if (!user) return error(res, 401, 'unauthorized', 'Sign in to withdraw your entry.');
		if (!(await requireCsrf(req, res, user.id))) return;
		const out = await withdrawEntry(sql, { userId: user.id, id });
		if (!out.ok) return error(res, out.status, out.code, out.message);
		return json(res, 200, { id, withdrawn: true });
	} catch (err) {
		if (isMissingTable(err)) return unavailable(res);
		throw err;
	}
});
