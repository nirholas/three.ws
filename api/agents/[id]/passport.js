/**
 * Agent passport: what this agent's key may spend, to whom and until when,
 * signed by the platform and re-verified from chain on every read.
 *
 * Routes (vercel.json maps /api/agents/:id/passport to this file):
 *   GET    /api/agents/:id/passport   public. { passport, verification, summary, links, issuer }
 *                                     or { passport: null } when the owner has not registered one.
 *   PUT    /api/agents/:id/passport   owner. { chain_id, account, grants[], erc8004?, basename?, builder_code? }
 *                                     Every grant must already be approved on chain; 422 lists what is not.
 *   DELETE /api/agents/:id/passport   owner. Removes the record (revoking on chain is the owner's own transaction).
 *
 * A private agent answers 404 to everyone but its owner. The record logic lives
 * in api/_lib/agent-passport.js; docs/agent-passport.md is the guide.
 */

import { getRequestUser, getSessionUser, hasScope } from '../../_lib/auth.js';
import { cors, json, wrap, error, readJson, rateLimited } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { requireCsrf } from '../../_lib/csrf.js';
import { isUuid } from '../../_lib/validate.js';
import { PassportError } from '../../_lib/agent-passport.js';
import { loadPassportAgent, passportView, savePassport, clearPassport } from '../../_lib/agent-passport-store.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,PUT,DELETE,OPTIONS', credentials: true })) return;
	if (!['GET', 'PUT', 'DELETE'].includes(req.method)) return error(res, 405, 'method_not_allowed', 'method not allowed');

	const url = new URL(req.url, 'http://x');
	const agentId = url.searchParams.get('id') || url.pathname.split('/').filter(Boolean)[2];
	// The vercel.json rewrite lands here directly, so a malformed id must not reach a uuid column.
	if (!isUuid(agentId)) return error(res, 404, 'not_found', 'agent not found');

	const write = req.method !== 'GET';
	const rl = await (write ? limits.authIp : limits.publicIp)(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const agent = await loadPassportAgent(agentId);
	if (!agent) return error(res, 404, 'not_found', 'agent not found');

	try {
		if (!write) {
			if (!agent.is_public) {
				const viewer = await getSessionUser(req).catch(() => null);
				if (!viewer || viewer.id !== agent.user_id) return error(res, 404, 'not_found', 'agent not found');
			}
			const view = await passportView(agent);
			res.setHeader('cache-control', agent.is_public ? 'public, max-age=15, s-maxage=30' : 'private, no-store');
			return json(res, 200, view);
		}

		const user = await getRequestUser(req, res);
		if (!user) return error(res, 401, 'unauthorized', 'sign in or send a bearer token');
		if (user.source === 'bearer' && !hasScope(user.scope, 'agents:write')) {
			return error(res, 403, 'insufficient_scope', 'this token needs agents:write');
		}
		if (!(await requireCsrf(req, res, user.id))) return;
		if (agent.user_id !== user.id) return error(res, 403, 'forbidden', 'not your agent');

		res.setHeader('cache-control', 'private, no-store');
		if (req.method === 'DELETE') {
			await clearPassport(agent.id);
			return json(res, 200, { agent_id: agent.id, passport: null });
		}
		const body = await readJson(req);
		agent.passport = await savePassport(agent, body);
		return json(res, 200, await passportView(agent));
	} catch (err) {
		if (err instanceof PassportError) {
			return error(res, err.status, err.code, err.message, err.problems ? { problems: err.problems } : {});
		}
		throw err;
	}
});
