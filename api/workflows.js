/**
 * /api/workflows: Forge workflows saved to an account (docs/forge-workflows.md).
 *
 *   GET    /api/workflows?id=<id>        one workflow (owner, or anyone when unlisted/public)
 *   GET    /api/workflows?mine=1         the caller's workflows, newest change first
 *   POST   /api/workflows                save { id?, name?, graph, visibility? } (id replaces one you own)
 *   DELETE /api/workflows?id=<id>        delete one you own
 *
 * Running a saved workflow headless (api/_lib/workflow-runner/):
 *
 *   POST /api/workflows/<id>/run          { inputs: { <node id>: { text | image_urls | glb_url } } }
 *        → 202 { run_id, status, steps, outputs, poll_url }, or 422 { issues } when preflight
 *          blocks it, in the same words the page shows
 *   GET  /api/workflows/runs/<run_id>     advances the run for a few seconds, then answers
 *        { status, steps: [{ node, type, state, progress, message, outputs }], outputs }
 *   POST /api/workflows/runs/<run_id>/cancel
 *
 * (vercel.json rewrites those paths to ?id=&action=run, ?run= and ?run=&action=cancel.)
 * A run spends the owner's allowances exactly as the same steps would on the
 * page: every step calls this deployment's public endpoints with the caller's
 * own credential, never a platform one.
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
import { selfOrigin } from './_lib/self-origin.js';
import { forwardCreatorAuth } from './_lib/creator-account.js';
import { createApiClient } from './_lib/workflow-runner/server-executors.js';
import { createRun, getRunRow, cancelRun, runView, fetchCatalog, describeInputs, RunError } from './_lib/workflow-runner/runs.js';
import { advanceRun, DEFAULT_ADVANCE_BUDGET_MS } from './_lib/workflow-runner/advance.js';

const MAX_BODY = 1_500_000;
const RUN_SCOPE = 'avatars:write';

// The caller's credential, network and client id ride on every step's call so
// each endpoint gates, charges and attributes the step to the same person.
// Built per request and never stored.
function forwardHeaders(req) {
	return {
		'x-forwarded-for': clientIp(req),
		...forwardCreatorAuth(req),
		...(req.headers['x-three-tier-pass'] ? { 'x-three-tier-pass': req.headers['x-three-tier-pass'] } : {}),
		...(req.headers['x-forge-client'] ? { 'x-forge-client': req.headers['x-forge-client'] } : {}),
	};
}

function apiFor(req) {
	return createApiClient({ origin: selfOrigin(req), headers: forwardHeaders(req) });
}

/** A workflow as a non-owner sees it: no owner id. */
function publicView(w, viewerId) {
	const mine = Boolean(viewerId) && String(w.owner_id) === String(viewerId);
	const { owner_id: _owner, ...rest } = w;
	return { ...rest, mine, inputs: describeInputs(w.graph) };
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
	const runId = url.searchParams.get('run');
	const action = url.searchParams.get('action');

	try {
		if (runId) return await handleRun(req, res, runId, action);
		if (action === 'run') return await startRun(req, res, id);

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
		if (err instanceof RunError) return error(res, err.status, err.code, err.message, err.extra);
		throw err;
	}
});

async function startRun(req, res, id) {
	if (req.method !== 'POST') return error(res, 405, 'method_not_allowed', 'Start a run with POST.');
	const user = await requireUser(req, res, RUN_SCOPE);
	if (!user) return;
	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	if (!(await requireCsrf(req, res, user.id))) return;
	const workflow = id ? await getWorkflow(id, user.id) : null;
	if (!workflow || String(workflow.owner_id) !== String(user.id)) {
		return error(res, 404, 'not_found', 'No workflow with that id on your account. Only its owner can run a workflow.');
	}
	const body = req.headers['content-type']?.includes('application/json') ? (await readJson(req, MAX_BODY)) || {} : {};
	const api = apiFor(req);
	const row = await createRun({ workflow, ownerId: user.id, inputs: body.inputs || {}, catalog: await fetchCatalog(api) });
	const { view } = await advanceRun({ runId: row.id, ownerId: user.id, api, budgetMs: DEFAULT_ADVANCE_BUDGET_MS });
	return json(res, 202, view, { 'cache-control': 'no-store', location: view.poll_url });
}

async function handleRun(req, res, runId, action) {
	if (action === 'cancel') {
		if (req.method !== 'POST') return error(res, 405, 'method_not_allowed', 'Cancel with POST.');
		const user = await requireUser(req, res, RUN_SCOPE);
		if (!user) return;
		if (!(await requireCsrf(req, res, user.id))) return;
		const row = await cancelRun(runId, user.id);
		if (!row) return error(res, 404, 'not_found', 'No run with that id on your account.');
		return json(res, 200, runView(row, selfOrigin(req)), { 'cache-control': 'no-store' });
	}
	if (req.method !== 'GET') return error(res, 405, 'method_not_allowed', 'Read a run with GET.');
	const rl = await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const user = await requireUser(req, res, 'avatars:read');
	if (!user) return;
	// Advancing spends the owner's allowance, so only a credential that may run
	// the workflow moves it; a read-only key sees the saved state.
	if (!requestUserHasScope(user, RUN_SCOPE)) {
		const row = await getRunRow(runId, user.id);
		if (!row) return error(res, 404, 'not_found', 'No run with that id on your account.');
		return json(res, 200, runView(row, selfOrigin(req)), { 'cache-control': 'no-store' });
	}
	const { view } = await advanceRun({ runId, ownerId: user.id, api: apiFor(req), budgetMs: DEFAULT_ADVANCE_BUDGET_MS });
	if (!view) return error(res, 404, 'not_found', 'No run with that id on your account.');
	return json(res, 200, view, { 'cache-control': 'no-store' });
}
