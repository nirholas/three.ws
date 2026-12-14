// Proof that an EVM transaction is the ERC-8004 registration a given prep asked
// for. /api/agents/onchain/confirm links the signed-in account to the wallet
// that sent the transaction, so the receipt has to prove more than "this wallet
// once called the registry": it must carry the registry's own Registered event
// for exactly the metadata URI this prep pinned, owned by that wallet. The URI
// embeds the prep's creation time, so no other prep (and no public transaction
// of someone else's wallet) can satisfy it.

import { Interface } from 'ethers';

const REGISTRY_EVENTS = new Interface(['event Registered(uint256 indexed agentId, string agentURI, address indexed owner)']);

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Lowercase form of an EVM address (the form SIWE stores), or null. */
export function normalizeEvmAddress(value) {
	return typeof value === 'string' && EVM_ADDRESS.test(value) ? value.toLowerCase() : null;
}

function fail(code, message) {
	const e = new Error(message);
	e.code = code;
	e.status = 422;
	return e;
}

/**
 * @param {{ status?: number, from?: string, to?: string|null, logs?: Array<{address: string, topics: string[], data: string}> }} receipt
 * @param {{ registry: string|null, owner: string, agentURI: string }} want
 * @returns {{ agentId: string }} the on-chain agent id from the Registered event
 */
export function verifyRegistrationReceipt(receipt, { registry, owner, agentURI }) {
	const registryAddr = normalizeEvmAddress(registry);
	if (!registryAddr) throw fail('registry_unconfigured', 'No ERC-8004 registry is configured for this chain.');
	const ownerAddr = normalizeEvmAddress(owner);
	if (!ownerAddr) throw fail('validation_error', 'wallet_address is not an EVM address.');
	if (!receipt || receipt.status !== 1) throw fail('tx_failed', 'Transaction failed on-chain.');
	if (normalizeEvmAddress(receipt.to) !== registryAddr) throw fail('tx_wrong_target', 'tx target does not match expected registry.');
	if (normalizeEvmAddress(receipt.from) !== ownerAddr) throw fail('tx_wrong_sender', 'tx sender does not match wallet_address.');

	for (const log of receipt.logs || []) {
		if (normalizeEvmAddress(log.address) !== registryAddr) continue;
		let parsed = null;
		try {
			parsed = REGISTRY_EVENTS.parseLog({ topics: log.topics, data: log.data });
		} catch {
			parsed = null;
		}
		if (!parsed || parsed.name !== 'Registered') continue;
		if (parsed.args.agentURI === agentURI && normalizeEvmAddress(parsed.args.owner) === ownerAddr) {
			return { agentId: parsed.args.agentId.toString() };
		}
	}
	throw fail('tx_not_this_registration', 'This transaction did not register the agent this deploy prepared. Sign the registration from this deploy and try again.');
}
