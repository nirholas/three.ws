/**
 * /api/workflows: Forge workflows saved to an account (docs/forge-workflows.md).
 *
 *   GET    /api/workflows?id=<id>        one workflow (owner, or anyone when unlisted/public)
 *   GET    /api/workflows?mine=1         the caller's workflows, newest change first
 *   POST   /api/workflows                save { id?, name?, graph, visibility? } (id replaces one you own)
 *   DELETE /api/workflows?id=<id>        delete one you own
 *
 * Writes need a signed-in account: the session cookie (with CSRF) or a
 * three.ws API key / OAuth token as `Authorization: Bearer` carrying
 * avatars:write. Reads of your own list need avatars:read on a bearer.
 * Every graph is validated by the page's own parser before it is stored
 * (api/_lib/forge-workflows-store.js).
 */

import { getRequestUser, requestUserHasScope } from './_lib/auth.js';
import { cors, json, error, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { requireCsrf } from './_lib/csrf.js';
import { saveWorkflow, getWorkflow, listWorkflows, deleteWorkflow, WorkflowStoreError } from './_lib/forge-workflows-store.js';

const MAX_BODY = 1_500_000;

/** A workflow as a non-owner sees it: no owner id. */
function publicView(w, viewerId) {
	const mine = Boolean(viewerId) && String(w.owner_id) === String(viewerId);
	const { owner_id: _owner, ...rest } = w;
	return { ...rest, mine };
}

async function requireUser(req, res, scope) {
	const user = await getRequestUser(req, res);
	if (!user) {
		error(res, 401, 'unauthorized', 'Sign in, or send a three.ws API key as the bearer token.', { sign_in_url: '/login', api_keys_url: '/dashboard/api-keys' });
		return null;
	}
	if (!requestUserHasScope(user, scope)) {
		error(res, 403, 'insufficient_scope', `This token needs the ${scope} scope.`);
		return null;
	}
	return user;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;
	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');

	try {
		if (req.method === 'GET') {
			const rl = await limits.authedReadIp(clientIp(req));
			if (!rl.success) return rateLimited(res, rl);
			if (url.searchParams.get('mine')) {
				const user = await requireUser(req, res, 'avatars:read');
				if (!user) return;
				const workflows = await listWorkflows(user.id);
				return json(res, 200, { workflows: workflows.map((w) => publicView(w, user.id)) }, { 'cache-control': 'private, no-store' });
			}
			if (!id) return error(res, 400, 'validation_error', 'Pass ?id=<workflow id> or ?mine=1.');
			const viewer = await getRequestUser(req, res).catch(() => null);
			const workflow = await getWorkflow(id, viewer?.id || null);
			if (!workflow) return error(res, 404, 'not_found', 'No workflow with that id, or it is private.');
			return json(res, 200, { workflow: publicView(workflow, viewer?.id) }, { 'cache-control': 'private, no-store' });
		}

		if (req.method === 'POST' || req.method === 'DELETE') {
			const user = await requireUser(req, res, 'avatars:write');
			if (!user) return;
			const rl = await limits.authIp(clientIp(req));
			if (!rl.success) return rateLimited(res, rl);
			if (!(await requireCsrf(req, res, user.id))) return;

			if (req.method === 'DELETE') {
				if (!id) return error(res, 400, 'validation_error', 'Pass ?id=<workflow id>.');
				if (!(await deleteWorkflow(id, user.id))) return error(res, 404, 'not_found', 'No workflow with that id on your account.');
				return json(res, 200, { deleted: true, id });
			}

			const body = (await readJson(req, MAX_BODY)) || {};
			if (!body.graph) return error(res, 400, 'validation_error', 'Send the workflow as { graph }.');
			const saved = await saveWorkflow({ ownerId: user.id, id: body.id || null, name: body.name, graph: body.graph, visibility: body.visibility || 'private' });
			return json(res, body.id ? 200 : 201, { workflow: publicView(saved, user.id) });
		}

		return error(res, 405, 'method_not_allowed', 'Use GET, POST or DELETE.');
	} catch (err) {
		if (err instanceof WorkflowStoreError) return error(res, err.status, err.code, err.message);
		throw err;
	}
});
