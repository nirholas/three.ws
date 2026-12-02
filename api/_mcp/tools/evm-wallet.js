// EVM-leg wallet MCP tools: what an agent's custodial EVM address holds on each
// EVM chain (Base, Robinhood Chain, BNB Chain, Elysium), and a guarded transfer
// out to an address on the agent's destination allowlist.
//
// Every tool calls the same library as the REST API (api/agents/evm-wallet/
// [action].js over api/_lib/evm-leg/wallet.js), so ownership, the allowlist,
// the per-chain spend ceilings, the frozen switch and the custody ledger are
// identical on both surfaces.
//
// evm_transfer_quote is the preview: the policy layer stamps a quote_id on its
// result, and evm_transfer refuses without that id, confirm_transfer: true, and
// the same chain, asset, recipient and amount the quote priced. See
// docs/agent-wallets.md ("EVM leg").

import { currentSignatureFor, agreementRequirement } from '../../_lib/real-funds-agreement.js';
import { EVM_LEG_SLUGS, EvmLegError } from '../../_lib/evm-leg/chains.js';
import { loadAgentEvmWallet, quoteLegTransfer, readLegBalances, sendLegTransfer } from '../../_lib/evm-leg/wallet.js';
import { IDEMPOTENCY_KEY } from './launches.js';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const MONEY = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

const AGENT_ID = { type: 'string', format: 'uuid', description: 'Agent UUID (from list_my_agents).' };
const CHAIN = { type: 'string', enum: EVM_LEG_SLUGS, description: 'Which EVM chain: base, robinhood, bsc (BNB Chain) or elysium.' };

// The transfer arguments, shared by the quote and the transfer so the policy
// layer can bind every one of them between the two calls.
const TRANSFER_PROPS = {
	agent_id: AGENT_ID,
	chain: CHAIN,
	asset: {
		type: 'string',
		minLength: 1,
		maxLength: 64,
		default: 'native',
		description: "What to send: 'native' (the chain's gas coin: ETH, BNB or HYPE), 'USDC', or a token symbol or 0x address the chain lists (WHYPE on Elysium).",
	},
	to: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$', description: "Recipient. Must be ACTIVE on the agent's destination whitelist (get_whitelist)." },
	amount: { type: 'string', minLength: 1, maxLength: 64, description: 'Decimal amount like "0.25", or "max" for the whole balance (gas is held back on native sends).' },
};
export const TRANSFER_ARGS = Object.keys(TRANSFER_PROPS);

function ok(structured, text) {
	return { content: [{ type: 'text', text: text || JSON.stringify(structured, null, 2) }], structuredContent: structured };
}

function failure(e) {
	if (e instanceof EvmLegError || (e?.status && e.status < 500 && e?.code)) {
		const structured = { error: e.code || 'bad_request', message: e.message, ...(e.detail ? { detail: e.detail } : {}) };
		return { content: [{ type: 'text', text: `Error (${structured.error}): ${e.message}` }], structuredContent: structured, isError: true };
	}
	throw e;
}

function needsAccount() {
	return {
		content: [{ type: 'text', text: "Connect a three.ws account (OAuth or API key) to use an agent's EVM wallet." }],
		structuredContent: { error: 'unauthorized' },
		isError: true,
	};
}

function transferInput(a) {
	return { chain: a.chain, asset: a.asset ?? 'native', to: a.to, amount: a.amount };
}

function summarize(chains) {
	return chains
		.map((c) => {
			if (c.error) return `${c.name}: unreadable right now (${c.error.message})`;
			const parts = [`${c.native.amount} ${c.native.symbol}`, ...c.tokens.map((t) => `${t.amount} ${t.symbol}`)];
			return `${c.name}: ${parts.join(', ')}${c.usd_total != null ? ` (about $${c.usd_total.toFixed(2)})` : ''}`;
		})
		.join('\n');
}

export const toolDefs = [
	{
		name: 'evm_wallet_balances',
		title: "Read an agent's EVM wallet balances",
		group: 'wallet',
		scope: 'wallet:read',
		annotations: READ,
		description:
			"What an agent's custodial EVM address holds on each EVM chain three.ws supports (Base, Robinhood Chain, BNB Chain, Elysium): the gas coin, USDC and listed tokens, each with a live USD value, plus explorer links. One address serves every EVM chain. A chain that cannot be read right now comes back with an error and null amounts, never a false zero. The agent's Solana wallet is separate; read it with the Solana tools. Use this before evm_transfer_quote, or to tell the owner where to fund the agent on a given chain.",
		inputSchema: {
			type: 'object',
			properties: { agent_id: AGENT_ID, chain: { ...CHAIN, description: 'Read one chain only. Omit for all of them.' } },
			required: ['agent_id'],
			additionalProperties: false,
		},
		async handler(args, auth) {
			if (!auth?.userId) return needsAccount();
			try {
				// Balances are public on chain, so any agent can be read. For the
				// caller's own agent the EVM address is provisioned on first read, so
				// the owner always gets a funding address back.
				let agent = await loadAgentEvmWallet(args.agent_id);
				if (!agent.wallet_address && agent.user_id === auth.userId) {
					agent = await loadAgentEvmWallet(args.agent_id, { userId: auth.userId });
				}
				if (!agent.wallet_address) {
					return ok({ agent_id: args.agent_id, address: null, chains: [] }, 'This agent has no EVM address yet. Its owner gets one on the first read or quote.');
				}
				const chains = await readLegBalances(agent.wallet_address, { chains: args.chain ? [args.chain] : EVM_LEG_SLUGS });
				const structured = { agent_id: args.agent_id, address: agent.wallet_address, chains };
				return ok(structured, `EVM address ${agent.wallet_address}\n${summarize(chains)}`);
			} catch (e) {
				return failure(e);
			}
		},
	},
	{
		name: 'evm_transfer_quote',
		title: 'Quote a transfer from an agent EVM wallet',
		group: 'wallet',
		tier: 'write',
		scope: 'wallet:read',
		annotations: WRITE,
		description:
			"Price a transfer out of an agent's EVM wallet without signing anything: the exact amount, its USD value, gas in the chain's coin, the balances after, and the policy verdict (allowlisted recipient, per-transfer and 24h ceilings on that chain, frozen switch) with anything blocking it. Use this before evm_transfer and show the result to the owner; evm_transfer needs the quote_id this returns.",
		inputSchema: { type: 'object', properties: TRANSFER_PROPS, required: ['agent_id', 'chain', 'to', 'amount'], additionalProperties: false },
		async handler(args, auth) {
			if (!auth?.userId) return needsAccount();
			try {
				return ok(await quoteLegTransfer({ agentId: args.agent_id, userId: auth.userId, input: transferInput(args) }));
			} catch (e) {
				return failure(e);
			}
		},
	},
	{
		name: 'evm_transfer',
		title: 'Send from an agent EVM wallet',
		group: 'wallet',
		tier: 'financial',
		confirmFlag: 'confirm_transfer',
		previewTool: 'evm_transfer_quote',
		scope: 'wallet:write',
		annotations: MONEY,
		description:
			"Send the transfer evm_transfer_quote priced, signed by the agent's custodial EVM wallet, to an address on its ACTIVE destination whitelist, under the per-chain spend ceilings. Requires the quote_id from evm_transfer_quote, the same agent_id, chain, asset, to and amount, and confirm_transfer: true, which you may only send after the owner explicitly approved the quote. Send an idempotency_key: a retry with the same key returns the first transfer and never sends twice. Returns the transaction hash, explorer link and status (confirmed, or submitted while the chain is still including it). Use this after the owner approved an evm_transfer_quote, and never before, to actually move the funds.",
		inputSchema: {
			type: 'object',
			properties: {
				...TRANSFER_PROPS,
				idempotency_key: { ...IDEMPOTENCY_KEY, description: 'Required. A retry with the same key replays the first transfer.' },
				quote_id: { type: 'string', description: 'From evm_transfer_quote.' },
				confirm_transfer: { type: 'boolean', description: 'Must be true, and only after the owner said yes to the quote.' },
			},
			required: ['agent_id', 'chain', 'to', 'amount', 'idempotency_key', 'quote_id', 'confirm_transfer'],
			additionalProperties: false,
		},
		async handler(args, auth) {
			if (!auth?.userId) return needsAccount();
			const signature = await currentSignatureFor(auth.userId);
			if (!signature) {
				const requirement = agreementRequirement();
				return {
					content: [{ type: 'text', text: `Sign the real-funds agreements before an agent can send. Nothing was sent. Sign at ${requirement.sign_url}` }],
					structuredContent: { sent: false, reason: 'risk_ack_required', ...requirement },
					isError: true,
				};
			}
			try {
				const result = await sendLegTransfer({
					agentId: args.agent_id,
					userId: auth.userId,
					input: transferInput(args),
					idempotencyKey: args.idempotency_key,
				});
				if (result.status === 'failed') {
					return { content: [{ type: 'text', text: `The transfer reverted on chain: ${result.explorer || result.tx_hash}` }], structuredContent: result, isError: true };
				}
				return ok(result);
			} catch (e) {
				return failure(e);
			}
		},
	},
];
