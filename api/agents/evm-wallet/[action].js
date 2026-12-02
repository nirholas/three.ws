/**
 * The agent's EVM wallet across the EVM leg (Base, Robinhood Chain, BNB Chain,
 * Elysium): balances, and guarded transfers to an allowlisted address.
 *
 * Routes (via vercel.json rewrites):
 *   GET  /api/agents/:id/evm-wallet/balances[?chain=elysium]
 *        what the agent's EVM address holds on each chain; public, because the
 *        address and its balances are public on chain
 *   POST /api/agents/:id/evm-wallet/quote      price a transfer; signs nothing
 *   POST /api/agents/:id/evm-wallet/transfer   send it (Idempotency-Key header
 *                                              or idempotency_key in the body)
 *
 * quote and transfer take the same body: { chain, asset, to, amount }, where
 * asset is 'native' (or the gas coin's symbol), 'USDC', or a token the chain
 * lists, and amount is a decimal string or "max". Auth for both is the owner's
 * session (same-site, CSRF token) or an API key allowed to spend. Rules in
 * api/_lib/evm-leg/wallet.js; doc in docs/agent-wallets.md ("EVM leg").
 */

import { z } from 'zod';

import { getSessionUser, authenticateBearer, extractBearer, isSameSiteOrigin, assertBearerMaySpend } from '../../_lib/auth.js';
import { cors, json, method, readJson, wrap, error, rateLimited, serverError } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { isUuid } from '../../_lib/validate.js';
import { requireCsrf } from '../../_lib/csrf.js';
import { requireRealFundsAgreement } from '../../_lib/real-funds-agreement.js';
import { EVM_LEG_SLUGS, EvmLegError } from '../../_lib/evm-leg/chains.js';
import { readIdempotencyKey } from '../../_lib/evm-launch-records.js';
import { loadAgentEvmWallet, quoteLegTransfer, readLegBalances, sendLegTransfer } from '../../_lib/evm-leg/wallet.js';

const bodySchema = z.object({
	chain: z.enum(EVM_LEG_SLUGS),
	asset: z.string().trim().min(1).max(64).default('native'),
	to: z.string().trim().min(1).max(64),
	amount: z.union([z.string().trim().min(1).max(64), z.number().positive()]).transform((v) => String(v)),
	idempotency_key: z.string().trim().min(8).max(128).optional(),
});

async function resolveAuth(req, { spend }) {
	const session = await getSessionUser(req);
	if (session) {
		// The platform signs with a key it holds, so a cross-site POST riding the
		// session cookie must never reach a transfer.
		if (req.method !== 'GET' && !isSameSiteOrigin(req)) {
			throw Object.assign(new Error('cross-site request blocked'), { status: 403, code: 'forbidden' });
		}
		return { userId: session.id, bearer: null };
	}
	const raw = await authenticateBearer(extractBearer(req));
	if (!raw) return null;
	const bearer = spend ? assertBearerMaySpend(raw, req, { kind: 'spend' }) : raw;
	return { userId: bearer.userId, bearer };
}

function extractAgentId(req) {
	const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
	if (parts[1] === 'agents' && parts[3] === 'evm-wallet') return parts[2];
	return req.query?.id || null;
}

function failure(res, err) {
	if (err instanceof EvmLegError || (err?.status && err?.code && err.status < 500) || err?.expose) {
		return error(res, err.status || 400, err.code || 'bad_request', err.message, err.detail ? { detail: err.detail } : {});
	}
	return serverError(res, 500, 'internal', err);
}

async function handleBalances(req, res, id) {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;
	const rl = await limits.evmWalletReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const want = req.query?.chain ? String(req.query.chain).toLowerCase() : null;
	if (want && !EVM_LEG_SLUGS.includes(want)) {
		return error(res, 400, 'unsupported_chain', `chain must be one of ${EVM_LEG_SLUGS.join(', ')}`);
	}
	let agent = await loadAgentEvmWallet(id);
	if (!agent.wallet_address) {
		// The owner opening the wallet gets the address provisioned on the spot,
		// so an agent made before the EVM leg existed is never a dead end.
		const session = await getSessionUser(req);
		if (session && session.id === agent.user_id) agent = await loadAgentEvmWallet(id, { userId: session.id });
	}
	if (!agent.wallet_address) {
		return json(res, 200, {
			data: { agent_id: id, address: null, chains: [], message: 'This agent has no EVM address yet. Its owner gets one on the first quote, launch or MCP balance read.' },
		});
	}
	const chains = await readLegBalances(agent.wallet_address, { chains: want ? [want] : EVM_LEG_SLUGS });
	res.setHeader('cache-control', 'public, max-age=15');
	return json(res, 200, { data: { agent_id: id, address: agent.wallet_address, chains } });
}

async function handleSpend(req, res, id, action) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;

	const auth = await resolveAuth(req, { spend: action === 'transfer' });
	if (!auth) return error(res, 401, 'unauthorized', 'sign in or send an API key');
	const rl = await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	let body;
	try {
		body = bodySchema.parse(await readJson(req));
	} catch (e) {
		return error(res, 400, 'validation_error', e.errors?.[0] ? `${e.errors[0].path.join('.') || 'body'}: ${e.errors[0].message}` : 'invalid body');
	}
	const input = { chain: body.chain, asset: body.asset, to: body.to, amount: body.amount };

	if (action === 'quote') return json(res, 200, { data: await quoteLegTransfer({ agentId: id, userId: auth.userId, input }) });

	// Same daily budget as a Solana withdrawal: both move funds out of custody.
	const rlUser = await limits.withdrawalPerUser(auth.userId);
	if (!rlUser.success) return rateLimited(res, rlUser);
	// Checked before CSRF so a refusal does not burn the owner's single-use token.
	const sender = await loadAgentEvmWallet(id, { userId: auth.userId });
	if (!(await requireRealFundsAgreement(req, res, { userId: auth.userId, network: 'mainnet', context: 'evm-transfer', addresses: [sender.wallet_address, body.to] }))) return;
	if (!(await requireCsrf(req, res, auth.userId))) return;

	// Required, never generated here: a key minted per request would let a
	// client retry after a timeout and send the funds twice.
	const key = readIdempotencyKey(req) || body.idempotency_key;
	if (!key) return error(res, 400, 'idempotency_key_required', 'Send an Idempotency-Key header (or idempotency_key in the body) so a retry can never send twice.');
	const result = await sendLegTransfer({ agentId: id, userId: auth.userId, input, idempotencyKey: key });
	if (result.replayed) res.setHeader('idempotent-replay', 'true');
	if (result.status === 'failed') return error(res, 502, 'reverted', 'The transfer reverted on chain.', { detail: result });
	return json(res, result.status === 'confirmed' ? (result.replayed ? 200 : 201) : 202, { data: { ...result, idempotency_key: key } });
}

const ACTIONS = new Set(['balances', 'quote', 'transfer']);

export default wrap(async (req, res) => {
	const action = req.query?.action;
	const id = extractAgentId(req);
	if (!id || !isUuid(id)) {
		if (cors(req, res)) return;
		return error(res, 404, 'not_found', 'agent not found');
	}
	if (!ACTIONS.has(action)) {
		if (cors(req, res)) return;
		return error(res, 404, 'not_found', 'unknown evm-wallet action');
	}
	try {
		if (action === 'balances') return await handleBalances(req, res, id);
		return await handleSpend(req, res, id, action);
	} catch (err) {
		if (!(err instanceof EvmLegError)) console.error(`[evm-wallet/${action}]`, err);
		return failure(res, err);
	}
});
