/**
 * ERC-7710 delegation toolkit — low-level helpers.
 *
 * Used by PermissionsClient.grant() and the advanced sub-entry.
 * Consumers who need direct delegation control should import from
 * '@three-ws/sdk/permissions/advanced' instead of this internal module.
 */

import { PermissionError } from '../permissions.js';
export { PermissionError };

import { getCaveatEnforcer, getDelegationManager } from '../erc7710/abi.js';

/** The `authority` of a delegation granted by the owner directly, not passed on. */
const ROOT_AUTHORITY = `0x${'f'.repeat(64)}`;

const PERIOD_SECONDS = { daily: 86400, weekly: 604800 };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Big-endian hex of an unsigned integer, padded to `bytes`, without the 0x. */
const uintHex = (value, bytes = 32) => BigInt(value).toString(16).padStart(bytes * 2, '0');

/** Look up a contract address, reporting a chain without one as a PermissionError. */
function onSupportedChain(lookup) {
	try {
		return lookup();
	} catch (err) {
		throw new PermissionError('chain_not_supported', err.message);
	}
}

/**
 * The DelegationManager address for a chain.
 *
 * @param {number} chainId
 * @returns {string}
 * @throws {PermissionError} 'chain_not_supported'
 */
export function requireDelegationManager(chainId) {
	return onSupportedChain(() => getDelegationManager(chainId));
}

/**
 * Translate a scope preset into the caveats the delegator signs: which contracts
 * may be called, how much of which token may be spent per period, and until when.
 *
 * @param {object} opts
 * @param {{ token: string, maxAmount: string, period: string, targets: string[] }} opts.preset
 * @param {number} opts.chainId
 * @param {number} opts.startDate  Unix seconds when the first spending period starts
 * @param {number} opts.expiry     Unix seconds when the delegation expires
 * @returns {Array<{ enforcer: string, terms: string, args: string }>}
 * @throws {PermissionError} 'validation_error' or 'chain_not_supported'
 */
export function buildScopeCaveats({ preset, chainId, startDate, expiry }) {
	const { token, maxAmount, period, targets } = preset;
	const invalid = (message) => new PermissionError('validation_error', message);

	if (!Array.isArray(targets) || !targets.length || !targets.every((t) => ADDRESS.test(t))) {
		throw invalid('targets must be a non-empty list of contract addresses');
	}
	if (!/^[0-9]+$/.test(maxAmount) || BigInt(maxAmount) === 0n) {
		throw invalid('maxAmount must be a positive whole number of base units');
	}
	if (!['once', 'daily', 'weekly'].includes(period)) {
		throw invalid("period must be 'once', 'daily' or 'weekly'");
	}
	if (!Number.isSafeInteger(expiry) || expiry <= startDate) {
		throw invalid('the delegation must expire in the future');
	}
	const native = token === 'native';
	if (!native && !ADDRESS.test(token)) {
		throw invalid("token must be 'native' or an ERC-20 contract address");
	}
	// The ERC-20 enforcers only let through transfer() calls on the token itself.
	if (!native && !targets.some((t) => t.toLowerCase() === token.toLowerCase())) {
		throw invalid('targets must include the ERC-20 token contract');
	}

	const kind = native ? 'NativeToken' : 'ERC20';
	const spendEnforcer =
		period === 'once' ? `${kind}TransferAmountEnforcer` : `${kind}PeriodTransferEnforcer`;
	const spendTerms =
		(native ? '' : token.slice(2)) +
		uintHex(maxAmount) +
		(period === 'once' ? '' : uintHex(PERIOD_SECONDS[period]) + uintHex(startDate));

	return [
		['AllowedTargetsEnforcer', targets.map((t) => t.slice(2)).join('')],
		[spendEnforcer, spendTerms],
		// Not valid after `expiry`; the first half would be a "not before" time.
		['TimestampEnforcer', uintHex(0, 16) + uintHex(expiry, 16)],
	].map(([name, terms]) => ({
		enforcer: onSupportedChain(() => getCaveatEnforcer(name, chainId)),
		terms: `0x${terms.toLowerCase()}`,
		args: '0x',
	}));
}

/**
 * Build an unsigned delegation envelope ready to be signed via `signDelegation`.
 *
 * @param {object} opts
 * @param {string}   opts.delegator  EIP-55 address of the human delegator
 * @param {string}   opts.delegate   EIP-55 address of the agent's smart account
 * @param {Array}    opts.caveats    Array of caveat objects {enforcer, terms, args}
 * @param {number}   opts.expiry     Unix timestamp (seconds) when the delegation expires
 * @param {number}   opts.chainId    EVM chain ID
 * @returns {{ delegate: string, delegator: string, authority: string, caveats: Array, salt: bigint, chainId: number }}
 */
export function encodeScopedDelegation({ delegator, delegate, caveats, expiry, chainId }) {
	if (!delegator || !delegate) {
		throw new PermissionError('validation_error', 'delegator and delegate addresses are required');
	}
	if (!Array.isArray(caveats)) {
		throw new PermissionError('validation_error', 'caveats must be an array');
	}
	return {
		delegate,
		delegator,
		authority: ROOT_AUTHORITY,
		caveats: caveats.map((c) => ({
			enforcer: c.enforcer,
			terms: c.terms ?? '0x',
			args: c.args ?? '0x',
		})),
		salt: BigInt(expiry),
		chainId,
	};
}

/**
 * EIP-712 sign a delegation envelope using the provided ethers Signer.
 *
 * @param {{ delegate: string, delegator: string, authority: string, caveats: Array, salt: bigint, chainId: number }} unsigned
 * @param {import('ethers').Signer} signer
 * @returns {Promise<object>} signed delegation (unsigned + signature)
 */
export async function signDelegation(unsigned, signer) {
	// Throws if no real deployment is configured — this prevents EIP-712
	// signatures from binding to the zero address, which would silently
	// authorize an unowned contract on every chain.
	const verifyingContract = requireDelegationManager(unsigned.chainId);
	const domain = {
		name: 'DelegationManager',
		version: '1',
		chainId: unsigned.chainId,
		verifyingContract,
	};

	// `args` is filled in by whoever redeems, so the contract leaves it out of
	// the signed Caveat type.
	const types = {
		Caveat: [
			{ name: 'enforcer', type: 'address' },
			{ name: 'terms', type: 'bytes' },
		],
		Delegation: [
			{ name: 'delegate', type: 'address' },
			{ name: 'delegator', type: 'address' },
			{ name: 'authority', type: 'bytes32' },
			{ name: 'caveats', type: 'Caveat[]' },
			{ name: 'salt', type: 'uint256' },
		],
	};

	const value = {
		delegate: unsigned.delegate,
		delegator: unsigned.delegator,
		authority: unsigned.authority,
		caveats: unsigned.caveats.map(({ enforcer, terms }) => ({ enforcer, terms })),
		salt: unsigned.salt,
	};

	const signature = await signer.signTypedData(domain, types, value);
	return { ...unsigned, signature };
}

/**
 * Check on-chain whether a delegation hash is still active.
 *
 * @param {object} opts
 * @param {string}   opts.hash     Delegation hash (keccak256, hex)
 * @param {number}   opts.chainId  EVM chain ID
 * @param {string}   [opts.rpcUrl] RPC endpoint URL
 * @returns {Promise<{ valid: boolean; reason?: string }>}
 * @throws {PermissionError} 'chain_not_supported' with no RPC or no deployment,
 *   'rpc_error' when the chain could not answer (never reported as valid).
 */
export async function isDelegationValid({ hash, chainId, rpcUrl }) {
	const url = rpcUrl ?? (typeof process !== 'undefined' ? process.env[`RPC_URL_${chainId}`] : null);
	if (!url) {
		throw new PermissionError(
			'chain_not_supported',
			`No RPC URL available for chain ${chainId}. Pass rpcUrl or set RPC_URL_${chainId} env var.`,
		);
	}
	const managerAddr = requireDelegationManager(chainId);

	// eth_call: disabledDelegations(bytes32) — keccak256 selector 0x2d40d052.
	// This is the only revocation getter the deployed DelegationManager exposes.
	const callData = '0x2d40d052' + hash.replace('0x', '').padStart(64, '0');
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'eth_call',
			params: [{ to: managerAddr, data: callData }, 'latest'],
		}),
	});
	const json = await res.json();
	// Never fail open: a revocation check that could not read the chain must say
	// so, or a caller treats an unanswered question as "still valid" and honours a
	// delegation the owner already disabled.
	if (json?.error || typeof json?.result !== 'string') {
		throw new PermissionError(
			'rpc_error',
			json?.error?.message || 'delegation revocation check did not return a result',
		);
	}
	const disabled = BigInt(json.result || '0x0') !== 0n;
	return disabled ? { valid: false, reason: 'delegation_revoked' } : { valid: true };
}

/**
 * Convert a signed delegation to the `permissions.delegations[]` entry shape
 * used in the agent manifest (`agent-manifest/0.2`).
 *
 * @param {{ chainId: number, delegator: string, delegate: string, hash: string, scope?: object }} signed
 * @returns {{ chainId: number, delegator: string, delegate: string, hash: string, scope: object }}
 */
export function delegationToManifestEntry({ chainId, delegator, delegate, hash, scope = {} }) {
	return { chainId, delegator, delegate, hash, scope };
}
