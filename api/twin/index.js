// /api/twin, the caller's industrial twins and the door that adds one.
//
//   GET   list every twin this account connected, credential-free
//   POST  prove the source answers, then store it
//
// Same order as /api/home: validate the address shape, open a real connection to
// the real source, and only then encrypt the secret and write the row, so the
// list never fills with twins that have never worked. A private address is
// refused with the way out (a public address, or the dial-out relay) rather
// than a timeout.

import { logAudit } from '../_lib/audit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { limits } from '../_lib/rate-limit.js';
import { twinFailure, resolveTwinAccess } from '../_lib/twin/http.js';
import { probe } from '../_lib/twin/runtime.js';
import { createTwin, listTwins, publicTwin, splitSecret, TWIN_KINDS, TWIN_STATUS } from '../_lib/twin/store.js';

const MAX_CONFIG_CHARS = 20_000;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const access = await resolveTwinAccess(req, res, req.method === 'GET' ? 'read' : 'act');
	if (!access) return;
	const { caller } = access;

	if (req.method === 'GET') {
		const rl = await limits.homeRead(caller.userId);
		if (!rl.success) return rateLimited(res, rl, 'too many twin reads, slow down');
		const twins = await listTwins(caller.userId);
		return json(res, 200, { twins: twins.map(publicTwin) });
	}

	if (!(await requireCsrf(req, res, caller.userId))) return;
	const rl = await limits.homeConnect(caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many connection attempts, wait a moment');

	const body = await readJson(req, MAX_CONFIG_CHARS).catch(() => null);
	if (!body || typeof body !== 'object') return error(res, 400, 'invalid_request', 'Send a JSON body with a label, a kind and the source settings.');
	if (!TWIN_KINDS.includes(body.kind)) return error(res, 400, 'invalid_request', `kind must be one of ${TWIN_KINDS.join(', ')}.`);
	const { config, secret } = splitSecret(body.connection);

	const relayed = config.relay === true;
	if (relayed && body.kind !== 'opcua') return error(res, 400, 'invalid_request', 'The dial-out relay carries OPC UA twins. An MQTT broker should be reachable on a public address.');
	delete config.relayTokenHash;
	try {
		const { detail } = relayed
			? { detail: 'Waiting for the plant relay agent. Create its token, then start it on the plant network.' }
			: await probe({ kind: body.kind, config, secret, userId: caller.userId });
		const twin = await createTwin({
			userId: caller.userId,
			label: body.label,
			kind: body.kind,
			config,
			secret,
			scene: body.scene && typeof body.scene === 'object' ? body.scene : {},
			status: relayed ? TWIN_STATUS.PENDING : TWIN_STATUS.CONNECTED,
			statusDetail: detail,
		});
		logAudit({ userId: caller.userId, action: 'twin_connected', resourceId: twin.id, meta: { kind: twin.kind } });
		return json(res, 201, { twin: publicTwin(twin) });
	} catch (err) {
		if (twinFailure(res, err)) return;
		throw err;
	}
});
