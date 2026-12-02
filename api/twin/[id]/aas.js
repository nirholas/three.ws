// POST /api/twin/:id/aas: import an Asset Administration Shell (JSON) to name
// and group the twin's tags. Body is the shell environment itself. The parsed
// names are stored on the twin and returned.

import { requireCsrf } from '../../_lib/csrf.js';
import { cors, error, json, method, readJson, wrap } from '../../_lib/http.js';
import { parseAas } from '../../_lib/twin/aas.js';
import { resolveTwinAccess } from '../../_lib/twin/http.js';
import { publicTwin, updateTwin } from '../../_lib/twin/store.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	const access = await resolveTwinAccess(req, res, 'act', req.query?.id);
	if (!access) return;
	const { caller, twin } = access;
	if (!(await requireCsrf(req, res, caller.userId))) return;

	const doc = await readJson(req, 4_000_000).catch(() => null);
	const parsed = parseAas(doc);
	if (!parsed.ok) return error(res, 422, 'invalid_aas', parsed.errors[0], { errors: parsed.errors });
	const updated = await updateTwin(twin.id, caller.userId, { assetModel: parsed.model });
	return json(res, 200, { twin: publicTwin(updated), tags: Object.keys(parsed.model.tags).length, groups: parsed.model.groups });
});
