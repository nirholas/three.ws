// `agent_reputation` — paid MCP tool that reads ERC-8004 reputation for an
// agent by agentId. The registry cannot list the agents a wallet holds, so an EVM
// wallet or "eip155:<chain>:<wallet>" CAIP-10 ID only gets an uncharged answer:
// it holds no agent, or the agentId has to be supplied. An agentId that nobody
// registered is not charged either.
//
// Pricing: $0.01 USDC, settled `exact` in USDC on Solana mainnet.
//
// All reads are made directly against the canonical ERC-8004 reference
// deployments via ethers JsonRpcProvider — no third-party indexers, no
// cached snapshots, no fallback values. By default we query Base; the
// caller can override with `chain: "ethereum"|"base"|"arbitrum"|"optimism"|"polygon"|"bsc"`
// or pass a numeric chainId.
//
// The result includes:
//   - aggregate reputation (average + count) via getClients + getSummary, over
//     every client and tag. The value is signed, so reputation can be negative.
//   - recent NewFeedback events (latest 25). Feedback revoked later is still listed.
//   - the agent's owner, URI + wallet (Identity Registry) when readable
//
// All numeric responses are returned both as decimal strings (for safe
// integer transport) and as parsed Number where the value fits in float64.

import { Contract, isAddress, isCallException, ZeroAddress } from 'ethers';
import { z } from 'zod';

import { paid, toolError } from '../payments.js';
import { jsonSchemaFromZod } from './_shared.js';
import { makeEvmProvider } from '../lib/evm-rpc.js';
import {
	IDENTITY_REGISTRY_ABI,
	IDENTITY_REGISTRY_MAINNET,
	REPUTATION_REGISTRY_ABI,
	REPUTATION_REGISTRY_MAINNET,
	feedbackValue,
	readReputationAggregate,
	resolveChain,
	walletHoldsAgent,
} from '../lib/erc8004.js';

const TOOL_NAME = 'agent_reputation';
const TOOL_DESCRIPTION =
	'ERC-8004 on-chain reputation for an agent: average feedback value + count from the canonical ReputationRegistry, and the latest NewFeedback events. Needs the numeric agentId: the registry cannot list the agents a wallet holds, so a wallet address returns an uncharged wallet_lookup_unavailable. Reads default to Base; switch chains via "chain". Use this to vet an agent\'s on-chain track record before hiring or paying it; agent_hire_discover already folds this score into its ranking. Paid: $0.01 USDC.';

// Parse the agent identifier. Accepts: numeric ID, EVM wallet, or CAIP-10
// "eip155:<chainId>:<address>" (which can also override the chain selection).
function parseAgentInput(raw, defaultChain) {
	const value = String(raw || '').trim();
	if (!value) throw new Error('agent identifier is required');
	if (/^\d+$/.test(value)) {
		return { kind: 'agentId', agentId: BigInt(value), chain: defaultChain };
	}
	if (value.startsWith('eip155:')) {
		const parts = value.split(':');
		if (parts.length !== 3) throw new Error(`invalid CAIP-10 ID "${value}"`);
		const chain = resolveChain(parts[1]);
		const addr = parts[2];
		if (!isAddress(addr)) throw new Error(`invalid wallet in CAIP-10 ID "${value}"`);
		return { kind: 'wallet', wallet: addr, chain };
	}
	if (isAddress(value)) {
		return { kind: 'wallet', wallet: value, chain: defaultChain };
	}
	throw new Error(
		`could not parse agent identifier "${value}" — expected uint, EVM wallet, or eip155:<chain>:<addr>`,
	);
}

// Why a chain read failed, in ethers' short form: the full message can include the
// RPC URL.
function readFailure(err) {
	return err?.shortMessage || 'the RPC call failed';
}

// ethers reports every failed eth_call as a call exception. Only one that the
// contract itself reverted carries revert data ("0x" when there is no reason).
function isRevert(err) {
	return isCallException(err) && err.data != null;
}

async function readIdentity(provider, agentId) {
	const id = new Contract(IDENTITY_REGISTRY_MAINNET, IDENTITY_REGISTRY_ABI, provider);
	const [owner, agentWallet, uri] = await Promise.allSettled([
		id.ownerOf(agentId),
		id.getAgentWallet(agentId),
		id.tokenURI(agentId),
	]);
	return {
		identity: {
			owner: owner.status === 'fulfilled' ? owner.value : null,
			agentWallet: agentWallet.status === 'fulfilled' ? agentWallet.value : null,
			uri: uri.status === 'fulfilled' ? uri.value : null,
			errors: [owner, agentWallet, uri]
				.filter((r) => r.status === 'rejected')
				.map((r) => readFailure(r.reason)),
		},
		ownerError: owner.reason,
	};
}

// Walk the last LOG_WINDOW_BLOCKS blocks (configurable) for recent feedback.
// On chains where the registry has been quiet, this can return an empty
// array — that's the truth, not a failure. Public RPCs may refuse a window this
// wide; the caller then reports `events: null` with the reason.
const LOG_WINDOW_BLOCKS = Number(process.env.MCP_AGENT_REP_LOG_WINDOW || 200_000);

// Anyone can write a feedback entry, and ethers reports bad data only when a field
// is read, so each entry is decoded on its own and a bad one is marked.
function describeFeedback(e) {
	const at = { kind: 'feedback', blockNumber: e.blockNumber, txHash: e.transactionHash };
	try {
		return {
			...at,
			client: e.args.clientAddress,
			feedbackIndex: e.args.feedbackIndex.toString(),
			value: feedbackValue(e.args.value, e.args.valueDecimals),
			tag1: e.args.tag1,
			tag2: e.args.tag2,
			endpoint: e.args.endpoint,
			uri: e.args.feedbackURI,
		};
	} catch {
		return { ...at, error: 'this entry could not be decoded' };
	}
}

async function readRecentEvents(provider, agentId) {
	const rep = new Contract(REPUTATION_REGISTRY_MAINNET, REPUTATION_REGISTRY_ABI, provider);
	const latest = await provider.getBlockNumber();
	const from = Math.max(0, latest - LOG_WINDOW_BLOCKS);
	const logs = await rep.queryFilter(rep.filters.NewFeedback(agentId), from, latest);
	return {
		windowBlocks: LOG_WINDOW_BLOCKS,
		fromBlock: from,
		toBlock: latest,
		events: logs
			.map(describeFeedback)
			.sort((a, b) => b.blockNumber - a.blockNumber)
			.slice(0, 25),
	};
}

// Single source of truth: Zod shape with descriptions; JSON Schema derived.
const inputZodShape = {
	address: z
		.string()
		.min(1)
		.describe(
			'ERC-8004 agentId (uint). An EVM wallet address (0x...) or CAIP-10 "eip155:<chainId>:<wallet>" is accepted, but only reports whether the wallet holds an agent.',
		),
	chain: z
		.string()
		.describe(
			'Chain to query (default: base). Accepts name or numeric chainId. Overridden by CAIP-10 input.',
		)
		.optional(),
};

const inputJsonSchema = jsonSchemaFromZod(inputZodShape);

export async function buildAgentReputationTool() {
	const handler = await paid(
		{
			toolName: TOOL_NAME,
			description: TOOL_DESCRIPTION,
			scheme: 'exact',
			priceUsd: '$0.01',
			inputSchema: inputJsonSchema,
			example: { address: '1', chain: 'base' },
			outputExample: {
				chain: 'base',
				agentId: '1',
				identity: { owner: '0x...', agentWallet: '0x...', uri: 'ipfs://...' },
				reputation: {
					average: 87.5,
					count: '6',
					clientCount: 4,
					summaryValue: '8750',
					summaryValueDecimals: 2,
				},
				events: { events: [{ kind: 'feedback', value: 90, client: '0x...', tag1: '', uri: '' }] },
			},
		},
		async ({ address, chain }) => {
			const defaultChain = resolveChain(chain);
			const parsed = parseAgentInput(address, defaultChain);
			// Endpoint failover: an override (MCP_AGENT_REP_RPC_<id>) is tried first,
			// then the chain's built-in public endpoints, each with a bounded timeout.
			const overrides = [process.env[`MCP_AGENT_REP_RPC_${parsed.chain.id}`]].filter(Boolean);
			const provider = makeEvmProvider(parsed.chain.id, { overrides, timeoutMs: 12_000 });

			const where = {
				chain: parsed.chain.name,
				chainId: parsed.chain.id,
				input: address,
				...(parsed.kind === 'wallet' && { resolvedWallet: parsed.wallet }),
				identityRegistry: IDENTITY_REGISTRY_MAINNET,
				reputationRegistry: REPUTATION_REGISTRY_MAINNET,
			};
			const unavailable = (err) =>
				toolError(
					'reputation_unavailable',
					`could not read the ERC-8004 registries on ${parsed.chain.name}: ${readFailure(err)}`,
					where,
				);

			if (parsed.kind === 'wallet') {
				let holdsAgent;
				try {
					holdsAgent = await walletHoldsAgent(provider, parsed.wallet);
				} catch (err) {
					return unavailable(err);
				}
				return holdsAgent
					? toolError(
							'wallet_lookup_unavailable',
							`${parsed.wallet} holds an ERC-8004 agent on ${parsed.chain.name}, but the registry cannot say which one. Call again with the numeric agentId.`,
							where,
					  )
					: toolError(
							'no_agent_registered_for_wallet',
							`no ERC-8004 agent is registered for ${parsed.wallet} on ${parsed.chain.name}`,
							where,
					  );
			}

			const { agentId } = parsed;
			let identity, ownerError, reputation, events;
			try {
				[{ identity, ownerError }, reputation, events] = await Promise.all([
					readIdentity(provider, agentId),
					readReputationAggregate(provider, agentId),
					readRecentEvents(provider, agentId).catch((err) => ({
						windowBlocks: LOG_WINDOW_BLOCKS,
						events: null,
						error: readFailure(err),
					})),
				]);
			} catch (err) {
				return unavailable(err);
			}

			const isZero = identity.owner === ZeroAddress;
			// ownerOf reverts for an agentId that was never registered. Without an owner
			// or any feedback there is nothing to sell; if ownerOf failed for another
			// reason, this cannot tell an unknown agent from an unrated one.
			if (reputation.clientCount === 0 && (isZero || ownerError)) {
				return isZero || isRevert(ownerError)
					? toolError(
							'agent_not_registered',
							`no ERC-8004 agent is registered with agentId ${agentId} on ${parsed.chain.name}`,
							where,
					  )
					: unavailable(ownerError);
			}
			return {
				chain: parsed.chain.name,
				chainId: parsed.chain.id,
				agentId: agentId.toString(),
				agentRegistry: `eip155:${parsed.chain.id}:${IDENTITY_REGISTRY_MAINNET}`,
				reputationRegistry: REPUTATION_REGISTRY_MAINNET,
				identity: isZero ? null : identity,
				reputation,
				events,
				fetchedAt: new Date().toISOString(),
			};
		},
	);
	return {
		name: TOOL_NAME,
		title: 'Agent reputation ($0.01)',
		description: TOOL_DESCRIPTION,
		inputSchema: inputZodShape,
		// Read-only on-chain lookup — reputation events accrue between calls,
		// so not idempotent.
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		handler,
	};
}
