// GET /api/twin/:id/browse?path=&limit=: what the source offers to bind.
// MQTT lists the topics (and the JSON paths inside them) seen in a short window;
// OPC UA walks the address space; Home Assistant lists entities. Names from an
// imported Asset Administration Shell ride along as `aas`.

import { cors, json, method, rateLimited, wrap } from '../../_lib/http.js';
import { limits } from '../../_lib/rate-limit.js';
import { resolveTwinAccess, twinFailure } from '../../_lib/twin/http.js';
import { listTags } from '../../_lib/twin/tools.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const access = await resolveTwinAccess(req, res, 'read', req.query?.id);
	if (!access) return;
	const rl = await limits.homeRead(access.caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many twin reads, slow down');
	const limit = Math.max(1, Math.min(500, Number(req.query?.limit) || 200));
	try {
		return json(res, 200, await listTags(access.twin, { path: String(req.query?.path || ''), limit }));
	} catch (err) {
		if (twinFailure(res, err)) return;
		throw err;
	}
});
