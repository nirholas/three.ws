// /api/swarms — trading-swarm directory + all mutations.
//
// GET  /api/swarms?network=&status=&limit=&offset=    public directory (aggregate track record)
// GET  /api/swarms?mine=1                              swarms the caller owns or is a member of
// POST /api/swarms { action, ... }                     exit | kill | pause
//
// Swarms are a closed product (../_lib/closed-products.js): a swarm pools
// several people's money in a platform-held treasury and trades it, which is a
// pooled investment the platform runs. create, join, contribute and resume are
// refused with 451 product_closed before anything is read or charged. The exits
// stay open: a member exits and redeems their share, the creator pauses, and a
// kill liquidates the treasury so the settlement loop can pay members out.
//
// exit executes a real on-chain transfer inside the lib, spend-guarded and
// audited. The treasury balance always ties to chain; there are no virtual
// balances here.
//
// Because exit moves real funds from a custodial wallet, every POST
// carries the same two guards the rest of the platform's money writes do
// (security review L3): a CSRF token when the caller is a cookie session, so a
// third-party page can never spend on a signed-in visitor's behalf, and a
// per-user write budget so a hijacked session or runaway client can't fire an
// unbounded stream of exits. Bearer/API-key callers are CSRF-exempt by
// construction (the token is the intent) and still metered.

import { cors, method, json, error, wrap, readJson, rateLimited } from '../_lib/http.js';
import { parseLimit, parseOffset } from '../_lib/http-params.js';
import { resolveAccount } from '../_lib/account-auth.js';
import { assertBearerMaySpend } from '../_lib/spend-scope.js';
import { requireCsrf } from '../_lib/csrf.js';
import { requireRealFundsAgreement } from '../_lib/real-funds-agreement.js';
import { limits } from '../_lib/rate-limit.js';
import { refuseClosedProduct } from '../_lib/closed-products.js';
import { exitSwarm, killSwarm, pauseSwarm, listSwarms, listSwarmsForUser, SwarmError, getSwarm } from '../_lib/swarms.js';

// The entries into the pooled product. Refused right after the body is read, so
// a closed product never costs the caller a CSRF token or a rate-limit slot.
const CLOSED_ACTIONS = new Set(['create', 'join', 'contribute', 'resume']);

// exit moves treasury funds. kill and pause move nothing, so they stay open
// without a signed agreement.
const REAL_FUNDS_ACTIONS = new Set(['exit']);

async function swarmNetworkFor(body) {
	if (!isUuid(body.swarm_id)) return undefined;
	const swarm = await getSwarm(body.swarm_id);
	return swarm?.network;
}

const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

function handleSwarmError(res, e) {
	if (e instanceof SwarmError) return error(res, e.status, e.code, e.message);
	throw e;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const url = new URL(req.url, 'http://x');

	if (req.method === 'GET') {
		const network = url.searchParams.get('network') === 'devnet' ? 'devnet' : 'mainnet';

		if (url.searchParams.get('mine') === '1') {
			const auth = await resolveAccount(req, res);
			if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
			// Includes killed/closed swarms the caller owns or joined — the only place
			// they can reach their own ended swarm dashboards.
			const data = await listSwarmsForUser(auth.userId);
			return json(res, 200, { data });
		}

		const status = url.searchParams.get('status');
		const limit = parseLimit(url.searchParams, { fallback: 30, max: 60 });
		const offset = parseOffset(url.searchParams);
		const data = await listSwarms({ network, status: status || null, limit, offset });
		return json(res, 200, { data });
	}

	// POST: all mutations require auth, CSRF (session callers), and a budget.
	const auth = await resolveAccount(req, res);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
	// Let readJson's own 415 / 400 surface (wrap() renders either from err.status).
	// Swallowing it here answered a wrong content-type with `unknown action`, which
	// sends the caller hunting through their action names for a body they never
	// managed to send. The body is read before CSRF so the agreement gate can refuse
	// a money action without burning the single-use token.
	const body = await readJson(req);
	const action = String(body?.action || '');
	if (CLOSED_ACTIONS.has(action)) return refuseClosedProduct(res, 'swarms');
	if (REAL_FUNDS_ACTIONS.has(action)) {
		// A bearer moving swarm SOL out of the treasury needs wallet:write.
		if (auth.source !== 'session') assertBearerMaySpend({ scope: auth.scope }, req);
		const network = await swarmNetworkFor(body);
		if (!(await requireRealFundsAgreement(req, res, { userId: auth.userId, network, context: `swarm-${action}` }))) return;
	}
	if (!(await requireCsrf(req, res, auth.userId))) return;
	const rl = await limits.swarmMutate(auth.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many swarm actions: slow down');

	try {
		switch (action) {
			case 'exit': {
				if (!isUuid(body.swarm_id)) return error(res, 400, 'bad_swarm', 'swarm_id required');
				if (!isUuid(body.agent_id)) return error(res, 400, 'bad_agent', 'agent_id required');
				const result = await exitSwarm({ userId: auth.userId, swarmId: body.swarm_id, agentId: body.agent_id });
				return json(res, 200, { data: result });
			}
			case 'kill': {
				if (!isUuid(body.swarm_id)) return error(res, 400, 'bad_swarm', 'swarm_id required');
				const swarm = await killSwarm({ userId: auth.userId, swarmId: body.swarm_id, reason: body.reason || null });
				return json(res, 200, { data: { swarm } });
			}
			case 'pause': {
				if (!isUuid(body.swarm_id)) return error(res, 400, 'bad_swarm', 'swarm_id required');
				const swarm = await pauseSwarm({ userId: auth.userId, swarmId: body.swarm_id });
				return json(res, 200, { data: { swarm } });
			}
			default:
				return error(res, 400, 'bad_action', 'unknown action');
		}
	} catch (e) {
		return handleSwarmError(res, e);
	}
});
