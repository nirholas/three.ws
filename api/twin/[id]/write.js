// POST /api/twin/:id/write { tag, value, reason? }
//
// Never writes. It parks the change in the approvals inbox and answers 409
// approval_required with the approval id. A person answers it there; the
// `twin_write` executor (api/_lib/twin/writes.js) is the only caller that ever
// holds an approval, so this route cannot be turned into a direct write by any
// body, header or scope.

import { requireCsrf } from '../../_lib/csrf.js';
import { cors, error, json, method, rateLimited, readJson, wrap } from '../../_lib/http.js';
import { limits } from '../../_lib/rate-limit.js';
import { resolveTwinAccess, twinFailure } from '../../_lib/twin/http.js';
import { proposeSetpoint } from '../../_lib/twin/tools.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	const access = await resolveTwinAccess(req, res, 'act', req.query?.id);
	if (!access) return;
	const { caller, twin } = access;
	if (!(await requireCsrf(req, res, caller.userId))) return;
	const rl = await limits.homeAct(caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many write requests, wait a moment');

	const body = await readJson(req, 4_000).catch(() => null);
	if (!body || typeof body.tag !== 'string') return error(res, 400, 'invalid_request', 'Send { tag, value }.');
	try {
		const result = await proposeSetpoint(twin, caller.userId, { tag: body.tag, value: body.value, reason: body.reason });
		return json(res, 409, { error: 'approval_required', error_description: 'A person must approve this write in the approvals inbox. Nothing was sent.', ...result });
	} catch (err) {
		if (twinFailure(res, err)) return;
		throw err;
	}
});
