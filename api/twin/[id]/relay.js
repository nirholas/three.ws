// POST /api/twin/:id/relay  mint the plant relay token for a relayed OPC UA twin.
//
// The token is returned once and only its sha256 is stored, so it cannot be read
// back later. Minting again replaces the old token and drops the live session,
// which is how an owner rotates a leaked token. GET reports whether the agent is
// connected to this server right now.

import { logAudit } from '../../_lib/audit.js';
import { requireCsrf } from '../../_lib/csrf.js';
import { env } from '../../_lib/env.js';
import { cors, error, json, method, rateLimited, wrap } from '../../_lib/http.js';
import { limits } from '../../_lib/rate-limit.js';
import { resolveTwinAccess } from '../../_lib/twin/http.js';
import { dropRelay, hashRelayToken, newRelayToken, RELAY_PATH, relayStatus } from '../../_lib/twin/relay.js';
import { setRelayTokenHash } from '../../_lib/twin/store.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const access = await resolveTwinAccess(req, res, req.method === 'GET' ? 'read' : 'act', req.query?.id);
	if (!access) return;
	const { caller, twin } = access;
	if (twin.config?.relay !== true) return error(res, 400, 'invalid_request', 'This twin does not use the plant relay.');

	if (req.method === 'GET') return json(res, 200, relayStatus(twin.id));

	if (!(await requireCsrf(req, res, caller.userId))) return;
	const rl = await limits.homeConnect(caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many relay token requests, wait a moment');
	const token = newRelayToken();
	if (!(await setRelayTokenHash(twin.id, caller.userId, hashRelayToken(token)))) return error(res, 404, 'not_found', 'No such twin.');
	dropRelay(twin.id);
	logAudit({ userId: caller.userId, action: 'twin_relay_token', resourceId: twin.id, meta: {} });
	const origin = env.APP_ORIGIN.replace(/^http/, 'ws');
	return json(res, 201, {
		token,
		url: `${origin}${RELAY_PATH}/${twin.id}`,
		command: `node scripts/twin-relay-agent.mjs --url ${origin}${RELAY_PATH}/${twin.id} --token ${token} --target <plant-host>:<port>`,
		note: 'Shown once. Minting a new token disconnects the current agent.',
	});
});
