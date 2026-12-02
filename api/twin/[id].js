// /api/twin/:id, one twin.
//
//   GET     the twin with its bindings and scene (credential-free)
//   PATCH   rename, set the scene, replace the bindings. Bindings are validated
//           by src/twin/bindings.js, the module the browser editor imports, so
//           an editor and this route can never disagree about what is valid.
//   DELETE  disconnect (the secret is scrubbed; history is kept)

import { logAudit } from '../_lib/audit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { limits } from '../_lib/rate-limit.js';
import { resolveTwinAccess } from '../_lib/twin/http.js';
import { dropRelay } from '../_lib/twin/relay.js';
import { closeTwin } from '../_lib/twin/runtime.js';
import { publicTwin, revokeTwin, setBindings, updateTwin } from '../_lib/twin/store.js';

const SCENE_KEYS = ['glb_url', 'usd_url', 'home_id', 'name'];

function cleanScene(scene) {
	if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return null;
	const out = {};
	for (const k of SCENE_KEYS) {
		if (typeof scene[k] === 'string' && scene[k].length <= 2000) out[k] = scene[k];
	}
	return out;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,PATCH,DELETE,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'PATCH', 'DELETE'])) return;

	const access = await resolveTwinAccess(req, res, req.method === 'GET' ? 'read' : 'act', req.query?.id);
	if (!access) return;
	const { caller, twin } = access;

	if (req.method === 'GET') {
		const rl = await limits.homeRead(caller.userId);
		if (!rl.success) return rateLimited(res, rl, 'too many twin reads, slow down');
		return json(res, 200, { twin: publicTwin(twin) });
	}

	if (!(await requireCsrf(req, res, caller.userId))) return;

	if (req.method === 'DELETE') {
		await closeTwin(twin.id);
		dropRelay(twin.id);
		await revokeTwin(twin.id, caller.userId);
		logAudit({ userId: caller.userId, action: 'twin_revoked', resourceId: twin.id, meta: { kind: twin.kind } });
		return json(res, 200, { ok: true });
	}

	const body = await readJson(req, 400_000).catch(() => null);
	if (!body || typeof body !== 'object') return error(res, 400, 'invalid_request', 'Send a JSON body.');
	let current = twin;
	if (body.label !== undefined || body.scene !== undefined) {
		const scene = body.scene === undefined ? undefined : cleanScene(body.scene);
		if (body.scene !== undefined && scene === null) return error(res, 400, 'invalid_request', 'scene must be an object.');
		current = (await updateTwin(twin.id, caller.userId, { label: body.label, scene })) || twin;
	}
	if (body.bindings !== undefined) {
		const result = await setBindings(twin.id, caller.userId, body.bindings);
		if (!result.ok) return error(res, 422, 'invalid_bindings', result.errors[0], { errors: result.errors });
		current = result.twin;
		// New tags to watch: the pooled bridge re-reads the bindings on its next open.
		await closeTwin(twin.id);
	}
	return json(res, 200, { twin: publicTwin(current) });
});
