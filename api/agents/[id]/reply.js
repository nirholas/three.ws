// /api/agents/:id/reply: one paid reply from an embedded agent, over x402.
//
//   POST  { messages, system?, tools?, max_tokens? }  (Anthropic Messages shape)
//         → 402 challenge, or with a payment the agent's answer (Anthropic
//           message JSON) plus `payment` { price_usd, network, scheme,
//           session: { replies, paid_usd } }.
//   GET   → the 402 challenge alone (price discovery, and the probe the official
//           batch-settlement client makes before a cooperative close). A GET
//           carrying a batch-settlement refund closes the visitor's channel and
//           returns the rest of the deposit; a GET carrying any other payment
//           is refused and charged nothing.
//
// Accepts, in the order the challenge lists them: Solana `exact`, then the
// Solana `batch-settlement` channel when the deployment runs it
// (X402_BATCH_ENABLED), so a visitor deposits once and pays every later reply
// with an off-chain voucher. Base is not offered for replies (see
// docs/x402-batch-settlement.md, "Pay per reply": an `exact` payment per
// sub-cent reply costs more than the reply).
//
// Off unless the agent's owner turned it on (`meta.pay_per_reply`, set through
// /api/agents/:id/reply-settings). The price is the owner's, never below the
// platform floor. The answer comes from the embed brain (api/llm/anthropic.js)
// through api/_lib/embed-reply-brain.js; a reply that fails is never charged.
// When the owner registered the embedding site, its share of the reply is
// recorded per reply (api/_lib/embed-reply.js) and paid out by
// api/_lib/embed-payouts.js.

import { cors, error, readJson, wrap } from '../../_lib/http.js';
import { paidEndpoint } from '../../_lib/x402-paid-endpoint.js';
import { declareHttpDiscovery } from '../../_lib/x402/bazaar-helpers.js';
import {
	atomicsToUsd,
	findReplySite,
	loadReplyAgent,
	originPermitted,
	payerReplyTotals,
	recordReplyCharge,
	replyChargeKey,
	replyPriceAtomics,
	siteHostOf,
	REPLY_MAX_TOKENS,
} from '../../_lib/embed-reply.js';
import { answerFromEmbedBrain, replyBrainBody } from '../../_lib/embed-reply-brain.js';

const INPUT_EXAMPLE = {
	messages: [{ role: 'user', content: 'What can you help me with?' }],
	max_tokens: 512,
};

const INPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['messages'],
	properties: {
		messages: {
			type: 'array',
			minItems: 1,
			maxItems: 200,
			description: 'The conversation so far, Anthropic Messages shape; the last turn is the visitor\'s.',
		},
		system: { description: 'Extra system prompt, string or text blocks.' },
		tools: { type: 'array', description: 'Tool definitions the agent may call (Anthropic shape).' },
		max_tokens: { type: 'integer', minimum: 1, maximum: REPLY_MAX_TOKENS },
	},
};

const OUTPUT_EXAMPLE = {
	type: 'message',
	role: 'assistant',
	content: [{ type: 'text', text: 'I can walk you through our catalog and answer questions about orders.' }],
	stop_reason: 'end_turn',
	payment: { price_usd: 0.002, network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', scheme: 'batch-settlement', session: { replies: 3, paid_usd: 0.006 } },
};

const OUTPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['content', 'payment'],
	properties: {
		type: { type: 'string' },
		role: { type: 'string' },
		content: { type: 'array', description: 'Anthropic content blocks: text, and tool_use when the agent calls a tool.' },
		stop_reason: { type: 'string' },
		payment: {
			type: 'object',
			properties: {
				price_usd: { type: 'number' },
				network: { type: 'string' },
				scheme: { type: 'string' },
				session: { type: 'object', properties: { replies: { type: 'integer' }, paid_usd: { type: 'number' } } },
			},
		},
	},
};

const BAZAAR = declareHttpDiscovery({
	method: 'POST',
	bodyType: 'json',
	input: INPUT_EXAMPLE,
	inputSchema: INPUT_SCHEMA,
	output: { example: OUTPUT_EXAMPLE, schema: OUTPUT_SCHEMA },
});

const DESCRIPTION =
	'One reply from an embedded three.ws agent, paid per message in USDC on Solana. ' +
	'Deposit once with x402 batch-settlement and pay each later reply with an off-chain voucher; ' +
	'close the channel any time to get the rest of the deposit back.';

// One paidEndpoint per agent, price and method. A price change builds a new
// one; the map is bounded so a crawler walking agent ids cannot grow it.
const MAX_CACHED = 500;
const endpoints = new Map();

function endpointFor(agentId, priceAtomics, httpMethod) {
	const key = `${agentId}:${priceAtomics}:${httpMethod}`;
	let ep = endpoints.get(key);
	if (ep) return ep;
	const route = `/api/agents/${agentId}/reply`;
	ep = paidEndpoint({
		route,
		method: httpMethod,
		priceAtomics: priceAtomics.toString(),
		networks: ['solana'],
		batch: true,
		// The price varies per agent; a fixed-price $THREE accept would undercut it.
		acceptThree: false,
		description: DESCRIPTION,
		bazaar: BAZAAR,
		handler: httpMethod === 'POST' ? replyHandler(agentId) : refuseGetPayment,
		metered: httpMethod === 'POST' ? accrueReply(agentId) : undefined,
	});
	if (endpoints.size >= MAX_CACHED) endpoints.delete(endpoints.keys().next().value);
	endpoints.set(key, ep);
	return ep;
}

function replyHandler(agentId) {
	return async ({ req }) => {
		const body = replyBrainBody(await readJson(req));
		return answerFromEmbedBrain({ agentId, req, body });
	};
}

// A GET only ever closes a channel (the refund answers itself before any
// handler runs). Any other payment on a GET is refused, uncharged.
async function refuseGetPayment() {
	throw Object.assign(new Error('replies are POST requests; a GET only closes a payment channel'), {
		status: 405,
		code: 'method_not_allowed',
	});
}

function accrueReply(agentId) {
	return async ({ req, settled, payer, requirement }) => {
		const network = requirement?.network || settled?.network;
		const host = siteHostOf(req.headers?.origin || req.headers?.referer);
		const site = await findReplySite(agentId, host);
		const amount = requirement?.amount || '0';
		const chargeKey = replyChargeKey({ network, settled });
		if (chargeKey && payer && BigInt(amount) > 0n) {
			await recordReplyCharge({
				chargeKey,
				agentId,
				site,
				siteHost: host,
				payer,
				network,
				scheme: requirement?.scheme || 'exact',
				amountAtomics: amount,
			});
		}
		const totals = payer ? await payerReplyTotals({ agentId, payer }) : null;
		const channel = settled?.extra?.channelState;
		return {
			payment: {
				price_usd: atomicsToUsd(amount),
				network,
				scheme: requirement?.scheme || 'exact',
				payer: payer || null,
				...(channel
					? {
							channel: {
								id: channel.channelId,
								deposit_usd: channel.balance != null ? atomicsToUsd(channel.balance) : null,
								charged_usd: channel.chargedCumulativeAmount != null ? atomicsToUsd(channel.chargedCumulativeAmount) : null,
							},
						}
					: {}),
				session: totals ? { replies: totals.replies, paid_usd: atomicsToUsd(totals.paidAtomics) } : null,
			},
		};
	};
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id') || url.pathname.split('/').filter(Boolean)[2];
	if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'HEAD') {
		res.setHeader('allow', 'GET, POST, OPTIONS');
		return error(res, 405, 'method_not_allowed', 'use POST for a reply');
	}

	const agent = await loadReplyAgent(id);
	if (!agent) return error(res, 404, 'not_found', 'agent not found');
	if (!agent.settings.enabled) {
		return error(res, 404, 'pay_per_reply_off', "this agent's owner has not turned on pay per reply");
	}
	if (agent.policy.brain?.mode !== 'we-pay') {
		return error(res, 409, 'brain_not_hosted', "this agent's brain runs on its owner's own key or proxy, so three.ws cannot sell its replies");
	}
	if (agent.policy.surfaces?.script === false) {
		return error(res, 403, 'embed_denied_surface', 'script surface disabled for this agent');
	}
	const origin = req.headers.origin || req.headers.referer || '';
	if (!originPermitted(origin, agent.policy)) {
		return error(res, 403, 'embed_denied_origin', "origin not permitted by this agent's embed policy");
	}

	const price = replyPriceAtomics(agent.settings);
	const httpMethod = req.method === 'POST' ? 'POST' : 'GET';
	return endpointFor(agent.id, price, httpMethod)(req, res);
});
