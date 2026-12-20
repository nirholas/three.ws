// GET /api/agents/:id/reply-session: a returning wallet signs in with
// sign-in-with-x (CAIP-122) and gets back its open pay-per-reply channel, so it
// resumes that channel instead of depositing again, on any device.
//
//   no SIGN-IN-WITH-X header → 401 with the `sign-in-with-x` extension (nonce,
//                              domain, uri, supported chains) to sign.
//   valid header             → 200 { address, channel, session }. `channel` is
//                              null or the open channel with `proof`, the
//                              wallet's own newest voucher signature. The client
//                              verifies that signature with the official
//                              checkCorrectiveState helper before it adopts the
//                              cumulative, so this answer can never make the
//                              wallet sign for more than it already did.
//
// Signing in never pays for a reply: every reply still needs its own voucher
// on /api/agents/:id/reply. A proof is single-use (its nonce is claimed) and
// bound to this site's origin. Guide: docs/x402-batch-settlement.md.

import { cors, error, json, wrap, rateLimited } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { env } from '../../_lib/env.js';
import { resolveResourceUrl } from '../../_lib/x402-spec.js';
import { declareSiwxExtensionFor, verifySiwxProof } from '../../_lib/siwx-server.js';
import { siwxStorage } from '../../_lib/siwx-storage.js';
import { batchAssetMint, batchEnabled, batchNetwork } from '../../_lib/x402/batch.js';
import { atomicsToUsd, loadReplyAgent, openReplyChannel, payerReplyTotals } from '../../_lib/embed-reply.js';

const STATEMENT = 'Sign in to resume your pay-per-reply session. Signing does not move funds or pay for a reply.';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (req.method !== 'GET') return error(res, 405, 'method_not_allowed', 'use GET');

	const rl = await limits.mcpIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id') || url.pathname.split('/').filter(Boolean)[2];
	const agent = await loadReplyAgent(id);
	if (!agent) return error(res, 404, 'not_found', 'agent not found');
	if (!agent.settings.enabled) {
		return error(res, 404, 'pay_per_reply_off', "this agent's owner has not turned on pay per reply");
	}

	const resourceUrl = resolveResourceUrl(req, `/api/agents/${agent.id}/reply`);
	const network = batchNetwork();
	const header = req.headers['sign-in-with-x'];
	if (!header) {
		const extensions = await declareSiwxExtensionFor({ networks: [network], resourceUrl, statement: STATEMENT });
		return json(res, 401, {
			error: 'siwx_required',
			error_description: 'sign the sign-in-with-x challenge to resume your session',
			extensions,
		}, { 'cache-control': 'no-store' });
	}

	const { parseSIWxHeader } = await import('@x402/extensions/sign-in-with-x');
	let payload;
	try {
		payload = parseSIWxHeader(String(header));
	} catch (err) {
		return error(res, 400, 'siwx_parse_failed', err?.message || 'unreadable sign-in-with-x header');
	}
	const proof = await verifySiwxProof({ payload, resourceUrl });
	if (!proof.ok) {
		return error(res, 401, proof.stage === 'message' ? 'siwx_message_invalid' : 'siwx_signature_invalid', proof.error || 'sign-in failed');
	}
	if (!String(payload.chainId || '').startsWith('solana:')) {
		return error(res, 400, 'siwx_chain_unsupported', 'pay per reply runs on Solana; sign in with the Solana wallet you pay from');
	}
	const claimed = await siwxStorage.recordNonce(payload.nonce, { resource: resourceUrl, address: proof.address });
	if (!claimed) return error(res, 401, 'siwx_nonce_replayed', 'that sign-in was already used; sign a fresh challenge');

	const payTo = env.X402_PAY_TO_SOLANA;
	const mint = batchAssetMint();
	const channel = batchEnabled() && payTo && mint
		? await openReplyChannel({ payer: proof.address, receiver: payTo, mint, network })
		: null;
	const totals = await payerReplyTotals({ agentId: agent.id, payer: proof.address });

	return json(res, 200, {
		address: proof.address,
		network,
		channel,
		session: {
			replies: totals.replies,
			paid_usd: atomicsToUsd(totals.paidAtomics),
			last_reply_at: totals.lastReplyAt,
		},
	}, { 'cache-control': 'no-store' });
});
