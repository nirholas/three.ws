/**
 * ERC-7710 / MetaMask Delegation Toolkit ABIs and addresses.
 *
 * Source of deployment addresses: @metamask/delegation-deployments, release
 * 1.3.0 of the framework (the same addresses on every chain).
 *
 * Sepolia and Base Sepolia are built in. Any other chain the framework has
 * been deployed to, mainnets included, is opt-in through env vars:
 *
 *   THREE_WS_DELEGATION_MANAGER_<chainId>=0x…
 *   THREE_WS_ENFORCER_<NAME>_<chainId>=0x…
 *
 * where <chainId> is the EVM chain id and <NAME> is one of
 * ALLOWED_TARGETS / ERC20_LIMIT / ERC20_PERIOD / NATIVE_LIMIT / NATIVE_PERIOD /
 * TIMESTAMP. The lookup helpers in this file read the env first and fall back
 * to the built-in registry.
 *
 * Until a chain has either an env override or a registered address,
 * `getDelegationManager(chainId)` throws — preventing the SDK from
 * silently emitting transactions to the zero address.
 */

import { loadViem } from '../peer.js';

const DELEGATION_TUPLE =
	'tuple(address delegate, address delegator, bytes32 authority, tuple(address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature)';

export const DELEGATION_MANAGER_ABI = [
	`function disableDelegation(${DELEGATION_TUPLE} delegation) external`,
	'function disabledDelegations(bytes32 delegationHash) external view returns (bool)',
	`event DisabledDelegation(bytes32 indexed delegationHash, address indexed delegator, address indexed delegate, ${DELEGATION_TUPLE} delegation)`,
];

const SEPOLIA = 11155111;
const BASE_SEPOLIA = 84532;

/** @param {string} address The address a contract has on every built-in chain. */
const onBuiltInChains = (address) =>
	Object.freeze({ [SEPOLIA]: address, [BASE_SEPOLIA]: address });

/**
 * Known DelegationManager addresses keyed by chainId.
 * No entry == not built in; set `THREE_WS_DELEGATION_MANAGER_<chainId>` to opt
 * into a chain.
 *
 * @type {Record<number, string>}
 */
export const DELEGATION_MANAGER_DEPLOYMENTS = onBuiltInChains(
	'0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3',
);

/**
 * Caveat enforcer contract addresses keyed by chainId.
 * Same opt-in convention as DELEGATION_MANAGER_DEPLOYMENTS.
 *
 * @type {Record<string, Record<number, string>>}
 */
export const CAVEAT_ENFORCERS = Object.freeze({
	AllowedTargetsEnforcer: onBuiltInChains('0x7F20f61b1f09b08D970938F6fa563634d65c4EeB'),
	ERC20TransferAmountEnforcer: onBuiltInChains('0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc'),
	ERC20PeriodTransferEnforcer: onBuiltInChains('0x474e3Ae7E169e940607cC624Da8A15Eb120139aB'),
	NativeTokenTransferAmountEnforcer: onBuiltInChains('0xF71af580b9c3078fbc2BBF16FbB8EEd82b330320'),
	NativeTokenPeriodTransferEnforcer: onBuiltInChains('0x9BC0FAf4Aca5AE429F4c06aEEaC517520CB16BD9'),
	TimestampEnforcer: onBuiltInChains('0x1046bb45C8d673d4ea75321280DB34899413c069'),
});

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function envAddress(key) {
	if (typeof process === 'undefined' || !process.env) return null;
	const raw = process.env[key];
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
	if (trimmed.toLowerCase() === ZERO_ADDRESS) return null;
	return trimmed;
}

/**
 * Resolve the DelegationManager address for a chain. Throws if no real
 * deployment is configured (so the SDK cannot accidentally send a tx to the
 * zero address).
 *
 * @param {number} chainId
 * @returns {string} 0x EVM address
 */
export function getDelegationManager(chainId) {
	const env = envAddress(`THREE_WS_DELEGATION_MANAGER_${chainId}`);
	if (env) return env;
	const known = DELEGATION_MANAGER_DEPLOYMENTS[chainId];
	if (known && known.toLowerCase() !== ZERO_ADDRESS) return known;
	throw new Error(
		`erc7710_not_configured: no DelegationManager deployment for chainId ${chainId}. ` +
			`Set THREE_WS_DELEGATION_MANAGER_${chainId}=0x… to opt in.`,
	);
}

/**
 * Resolve a caveat enforcer address. Same gate as getDelegationManager.
 *
 * @param {'AllowedTargetsEnforcer'|'ERC20TransferAmountEnforcer'|'ERC20PeriodTransferEnforcer'|'NativeTokenTransferAmountEnforcer'|'NativeTokenPeriodTransferEnforcer'|'TimestampEnforcer'} name
 * @param {number} chainId
 * @returns {string} 0x EVM address
 */
export function getCaveatEnforcer(name, chainId) {
	const map = {
		AllowedTargetsEnforcer: 'ALLOWED_TARGETS',
		ERC20TransferAmountEnforcer: 'ERC20_LIMIT',
		ERC20PeriodTransferEnforcer: 'ERC20_PERIOD',
		NativeTokenTransferAmountEnforcer: 'NATIVE_LIMIT',
		NativeTokenPeriodTransferEnforcer: 'NATIVE_PERIOD',
		TimestampEnforcer: 'TIMESTAMP',
	};
	const slug = map[name];
	if (!slug) throw new Error(`unknown_enforcer: ${name}`);
	const env = envAddress(`THREE_WS_ENFORCER_${slug}_${chainId}`);
	if (env) return env;
	const known = CAVEAT_ENFORCERS[name]?.[chainId];
	if (known && known.toLowerCase() !== ZERO_ADDRESS) return known;
	throw new Error(
		`erc7710_not_configured: no ${name} deployment for chainId ${chainId}. ` +
			`Set THREE_WS_ENFORCER_${slug}_${chainId}=0x… to opt in.`,
	);
}

/**
 * ABI-encode an array of caveat objects into bytes for the DelegationManager.
 * Each caveat is `(address enforcer, bytes terms, bytes args)`.
 *
 * Async because `viem` is an optional peer dependency resolved at call time
 * (see ../peer.js); a consumer without viem installed must still be able to
 * import this module.
 *
 * @param {Array<{enforcer: string, terms: string, args: string}>} caveats
 * @returns {Promise<string>} hex-encoded bytes
 */
export async function encodeCaveats(caveats) {
	if (!Array.isArray(caveats)) {
		throw new TypeError('encodeCaveats: expected an array of caveats');
	}
	const normalised = caveats.map((c, i) => {
		if (!c || typeof c !== 'object') {
			throw new TypeError(`encodeCaveats: caveat[${i}] is not an object`);
		}
		if (!/^0x[0-9a-fA-F]{40}$/.test(c.enforcer || '')) {
			throw new TypeError(`encodeCaveats: caveat[${i}].enforcer must be a 0x EVM address`);
		}
		const terms = c.terms || '0x';
		const args = c.args || '0x';
		if (!/^0x[0-9a-fA-F]*$/.test(terms) || !/^0x[0-9a-fA-F]*$/.test(args)) {
			throw new TypeError(`encodeCaveats: caveat[${i}].terms / .args must be 0x-hex`);
		}
		return { enforcer: c.enforcer, terms, args };
	});
	const { encodeAbiParameters, parseAbiParameters } = await loadViem('encodeCaveats()');
	return encodeAbiParameters(
		parseAbiParameters('(address enforcer, bytes terms, bytes args)[]'),
		[normalised],
	);
}
