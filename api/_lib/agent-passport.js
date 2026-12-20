// Agent passport: a public, checkable record of what an agent's key may spend,
// to whom and until when, signed by the platform and backed by chain state.
//
// Anyone dealing with an agent should be able to answer, without trusting us:
// which key acts for it, what that key may spend, to whom, until when, and
// whether the owner can take that power back. Every limit in a passport is an
// onchain object a verifier reads directly:
//
//   - a spend permission on Coinbase's Spend Permission Manager (a per-period
//     token allowance on a Coinbase Smart Wallet, revocable by the account), or
//   - an account policy on Base's PolicyManager (an installed call plan the
//     account can always uninstall),
//
// plus the agent's ERC-8004 identity entry and, optionally, a basename that
// resolves to the acting key and a builder code for attribution.
//
// This module is pure: record building, canonical bytes, the ed25519 signature
// (the platform attester, the same key behind signed agent manifests), the
// chain reads as one injectable step, and the verdict over those reads. The DB
// and HTTP side lives in agent-passport-store.js and api/agents/[id]/passport.js.
//
// Doc: docs/agent-passport.md.

import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';
import { getAddress, hashTypedData, isAddress, isHex, namehash, parseAbi } from 'viem';
import { IDENTITY_REGISTRY_MAINNET, IDENTITY_REGISTRY_TESTNET } from './erc8004-chains.js';
import { isValidBuilderCode } from './x402-builder-code.js';

/** Wire version of the signed record. Bump on any change to the signed bytes. */
export const PASSPORT_VERSION = 'threews.agent.passport.v1';

/**
 * Coinbase SpendPermissionManager. Same CREATE2 address on Base and Base Sepolia
 * (coinbase/spend-permissions README, commit e0004e63).
 */
export const SPEND_PERMISSION_MANAGER = '0xf85210B21cC50302F477BA56686d2019dC9b67Ad';

/** Base PolicyManager (base/account-policies README, commit e7e85ca9), Base and Base Sepolia. */
export const POLICY_MANAGER = '0xFdE76E26d450d6968F7F92323088d9c50179e15B';

/**
 * Chains a passport may live on. Basenames registries and roots come from the
 * base/basenames README (commit 1809bbc9); every address was probed with
 * eth_getCode on 2026-12-20.
 */
export const PASSPORT_CHAINS = Object.freeze({
	8453: Object.freeze({
		name: 'Base',
		testnet: false,
		explorer: 'https://basescan.org',
		usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
		erc8004Registry: IDENTITY_REGISTRY_MAINNET,
		basenameRegistry: '0xb94704422c2a1e396835a571837aa5ae53285a95',
		basenameRoot: 'base.eth',
	}),
	84532: Object.freeze({
		name: 'Base Sepolia',
		testnet: true,
		explorer: 'https://sepolia.basescan.org',
		usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
		erc8004Registry: IDENTITY_REGISTRY_TESTNET,
		basenameRegistry: '0x1493b2567056c2181630115660963E13A8E32735',
		basenameRoot: 'basetest.eth',
	}),
});

export const SPEND_PERMISSION_ABI = parseAbi([
	'struct SpendPermission { address account; address spender; address token; uint160 allowance; uint48 period; uint48 start; uint48 end; uint256 salt; bytes extraData; }',
	'struct PeriodSpend { uint48 start; uint48 end; uint160 spend; }',
	'function approve(SpendPermission spendPermission) returns (bool)',
	'function revoke(SpendPermission spendPermission)',
	'function revokeAsSpender(SpendPermission spendPermission)',
	'function spend(SpendPermission spendPermission, uint160 value)',
	'function getHash(SpendPermission spendPermission) view returns (bytes32)',
	'function isApproved(SpendPermission spendPermission) view returns (bool)',
	'function isRevoked(SpendPermission spendPermission) view returns (bool)',
	'function isValid(SpendPermission spendPermission) view returns (bool)',
	'function getCurrentPeriod(SpendPermission spendPermission) view returns (PeriodSpend)',
	'error ExceededSpendPermission(uint256 value, uint256 allowance)',
	'error UnauthorizedSpendPermission()',
	'error AfterSpendPermissionEnd(uint48 currentTimestamp, uint48 end)',
	'error BeforeSpendPermissionStart(uint48 currentTimestamp, uint48 start)',
]);

export const POLICY_MANAGER_ABI = parseAbi([
	'struct PolicyBinding { address account; address policy; bytes policyConfig; uint40 validAfter; uint40 validUntil; uint256 salt; }',
	'function getPolicyId(PolicyBinding binding) pure returns (bytes32)',
	'function isPolicyInstalled(address policy, bytes32 policyId) view returns (bool)',
	'function isPolicyUninstalled(address policy, bytes32 policyId) view returns (bool)',
	'function isPolicyActiveNow(address policy, bytes32 policyId) view returns (bool)',
]);

export const IDENTITY_OWNER_ABI = parseAbi(['function ownerOf(uint256 tokenId) view returns (address)']);
export const BASENAME_REGISTRY_ABI = parseAbi(['function resolver(bytes32 node) view returns (address)']);
export const BASENAME_RESOLVER_ABI = parseAbi(['function addr(bytes32 node) view returns (address)']);
export const ERC20_META_ABI = parseAbi([
	'function symbol() view returns (string)',
	'function decimals() view returns (uint8)',
]);

/** Base's builder-code endpoint (base/skills build-on-base/scripts/register.sh, commit 95b8ab28). */
export const BUILDER_CODE_ENDPOINT = 'https://api.base.dev/v1/agents/builder-codes';

export class PassportError extends Error {
	constructor(code, message, status = 400) {
		super(message);
		this.name = 'PassportError';
		this.code = code;
		this.status = status;
	}
}

const UINT48_MAX = 2 ** 48 - 1;
const UINT160_MAX = (1n << 160n) - 1n;
const UINT256_MAX = (1n << 256n) - 1n;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function chainOf(chainId) {
	const chain = PASSPORT_CHAINS[Number(chainId)];
	if (!chain) throw new PassportError('unsupported_chain', `chain ${chainId} is not a passport chain (8453 or 84532)`);
	return chain;
}

function addr(value, field) {
	if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
		throw new PassportError('invalid_address', `${field} must be a 0x address`);
	}
	return getAddress(value);
}

function uint(value, field, max) {
	let n;
	try {
		n = BigInt(value);
	} catch {
		throw new PassportError('invalid_number', `${field} must be an integer`);
	}
	if (n < 0n || n > max) throw new PassportError('invalid_number', `${field} is out of range`);
	return n;
}

function seconds(value, field) {
	const n = Number(value);
	if (!Number.isInteger(n) || n < 0 || n > UINT48_MAX) throw new PassportError('invalid_number', `${field} must be a uint48`);
	return n;
}

/**
 * Normalize a SpendPermission struct into its JSON storage form (big numbers
 * as decimal strings, addresses checksummed). Throws PassportError on anything
 * the manager itself would reject at approve time.
 */
export function normalizeSpendPermission(p) {
	if (!p || typeof p !== 'object') throw new PassportError('invalid_grant', 'spend_permission is required');
	const out = {
		account: addr(p.account, 'spend_permission.account'),
		spender: addr(p.spender, 'spend_permission.spender'),
		token: addr(p.token, 'spend_permission.token'),
		allowance: uint(p.allowance, 'spend_permission.allowance', UINT160_MAX).toString(),
		period: seconds(p.period, 'spend_permission.period'),
		start: seconds(p.start, 'spend_permission.start'),
		end: seconds(p.end, 'spend_permission.end'),
		salt: uint(p.salt ?? 0, 'spend_permission.salt', UINT256_MAX).toString(),
		extraData: p.extraData == null || p.extraData === '' ? '0x' : String(p.extraData),
	};
	if (!isHex(out.extraData)) throw new PassportError('invalid_grant', 'spend_permission.extraData must be hex');
	if (out.allowance === '0') throw new PassportError('invalid_grant', 'spend_permission.allowance must be above zero');
	if (out.period === 0) throw new PassportError('invalid_grant', 'spend_permission.period must be above zero');
	if (out.start >= out.end) throw new PassportError('invalid_grant', 'spend_permission.start must be before end');
	return out;
}

/** The struct as viem wants it for calls (bigints where Solidity has uint160/uint256). */
export function spendPermissionArgs(p) {
	return {
		account: p.account,
		spender: p.spender,
		token: p.token,
		allowance: BigInt(p.allowance),
		period: Number(p.period),
		start: Number(p.start),
		end: Number(p.end),
		salt: BigInt(p.salt),
		extraData: p.extraData,
	};
}

/** EIP-712 typed data the manager hashes (getHash) and an account signs for approveWithSignature. */
export function spendPermissionTypedData(p, chainId) {
	return {
		domain: { name: 'Spend Permission Manager', version: '1', chainId: Number(chainId), verifyingContract: SPEND_PERMISSION_MANAGER },
		types: {
			SpendPermission: [
				{ name: 'account', type: 'address' },
				{ name: 'spender', type: 'address' },
				{ name: 'token', type: 'address' },
				{ name: 'allowance', type: 'uint160' },
				{ name: 'period', type: 'uint48' },
				{ name: 'start', type: 'uint48' },
				{ name: 'end', type: 'uint48' },
				{ name: 'salt', type: 'uint256' },
				{ name: 'extraData', type: 'bytes' },
			],
		},
		primaryType: 'SpendPermission',
		message: spendPermissionArgs(p),
	};
}

/** The permission hash, computed offline. Equals SpendPermissionManager.getHash on that chain. */
export function spendPermissionHash(p, chainId) {
	return hashTypedData(spendPermissionTypedData(p, chainId));
}

/** Normalize a PolicyBinding (base/account-policies) into its JSON storage form. */
export function normalizePolicyBinding(b) {
	if (!b || typeof b !== 'object') throw new PassportError('invalid_grant', 'binding is required');
	const out = {
		account: addr(b.account, 'binding.account'),
		policy: addr(b.policy, 'binding.policy'),
		policyConfig: b.policyConfig == null || b.policyConfig === '' ? '0x' : String(b.policyConfig),
		validAfter: Number(b.validAfter ?? 0),
		validUntil: Number(b.validUntil ?? 0),
		salt: uint(b.salt ?? 0, 'binding.salt', UINT256_MAX).toString(),
	};
	if (!isHex(out.policyConfig)) throw new PassportError('invalid_grant', 'binding.policyConfig must be hex');
	for (const k of ['validAfter', 'validUntil']) {
		if (!Number.isInteger(out[k]) || out[k] < 0 || out[k] > 2 ** 40 - 1) {
			throw new PassportError('invalid_number', `binding.${k} must be a uint40`);
		}
	}
	return out;
}

function policyBindingArgs(b) {
	return { ...b, salt: BigInt(b.salt) };
}

/**
 * Build one grant entry of the record from its onchain object.
 *
 * spend-permission: `{ kind, spend_permission }`. Tokens move from the account
 * to the spender (the acting key), so the payee is the spender.
 * policy: `{ kind, binding, policy_id, token?, allowance?, period?, payees? }`.
 * A policy's limits live in its own contract, so the stated limits are the
 * issuer's description; what the verifier reads is whether the policy is
 * installed and active for this account.
 */
export function buildGrant(input, chainId) {
	const kind = input?.kind;
	if (kind === 'spend-permission') {
		const p = normalizeSpendPermission(input.spend_permission || input.permission);
		return {
			kind,
			token: p.token,
			allowance: p.allowance,
			period: p.period,
			start: p.start,
			end: p.end,
			payees: [p.spender],
			onchain_ref: {
				manager: SPEND_PERMISSION_MANAGER,
				hash: spendPermissionHash(p, chainId),
				spend_permission: p,
			},
		};
	}
	if (kind === 'policy') {
		const b = normalizePolicyBinding(input.binding);
		if (!BYTES32_RE.test(String(input.policy_id || ''))) {
			throw new PassportError('invalid_grant', 'policy_id must be the bytes32 id PolicyManager.getPolicyId returns');
		}
		const grant = {
			kind,
			token: input.token ? addr(input.token, 'token') : null,
			allowance: input.allowance != null ? uint(input.allowance, 'allowance', UINT256_MAX).toString() : null,
			period: input.period != null ? seconds(input.period, 'period') : null,
			start: b.validAfter,
			end: b.validUntil,
			onchain_ref: { manager: POLICY_MANAGER, policy: b.policy, policy_id: input.policy_id.toLowerCase(), binding: b },
		};
		if (Array.isArray(input.payees) && input.payees.length) grant.payees = input.payees.map((p, i) => addr(p, `payees[${i}]`));
		return grant;
	}
	throw new PassportError('invalid_grant', "grant kind must be 'spend-permission' or 'policy'");
}

/** The lowercase basename root for a chain: base.eth on Base, basetest.eth on Base Sepolia. */
export function basenameRoot(chainId) {
	return chainOf(chainId).basenameRoot;
}

/** Validate a full basename (`label.base.eth`) for the chain. Returns it lowercased. */
export function normalizeBasename(name, chainId) {
	const root = basenameRoot(chainId);
	const n = String(name || '').trim().toLowerCase();
	if (!n.endsWith(`.${root}`) || n.length <= root.length + 1) {
		throw new PassportError('invalid_basename', `basename must end in .${root} on this chain`);
	}
	if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(n.slice(0, -(root.length + 1)))) {
		throw new PassportError('invalid_basename', 'basename labels may use a-z, 0-9 and hyphens');
	}
	return n;
}

function revokeBlock(grants) {
	const kinds = new Set(grants.map((g) => g.kind));
	const how = [];
	if (kinds.has('spend-permission')) {
		how.push('The account calls revoke(spendPermission) on the Spend Permission Manager; the agent key can also give up a grant with revokeAsSpender.');
	}
	if (kinds.has('policy')) how.push('The account calls uninstall on the PolicyManager, which it can always do.');
	return {
		how: how.join(' ') || 'No grants: the acting key has no spending power to revoke.',
		tx_target: kinds.has('spend-permission') ? SPEND_PERMISSION_MANAGER : kinds.has('policy') ? POLICY_MANAGER : null,
	};
}

/**
 * Build the unsigned record.
 *
 * @param {object} a
 * @param {string} a.agentId
 * @param {number} a.chainId               8453 or 84532
 * @param {string} a.actingKey             the agent's EVM key (agent_identities.wallet_address)
 * @param {string} a.account               the owner's smart wallet the grants draw from
 * @param {object[]} [a.grants]            inputs for buildGrant
 * @param {{registry?:string, agent_id:string|number}} [a.erc8004]
 * @param {string} [a.basename]
 * @param {string} [a.builderCode]
 * @param {string} a.issuedAt              ISO time the owner registered the passport
 */
export function buildPassportRecord(a) {
	if (!a?.agentId) throw new PassportError('invalid_record', 'agentId is required');
	const chainId = Number(a.chainId);
	const chain = chainOf(chainId);
	const actingKey = addr(a.actingKey, 'acting_key');
	const account = addr(a.account, 'account');
	const grants = (a.grants || []).map((g) => buildGrant(g, chainId));
	for (const [i, g] of grants.entries()) {
		if (g.kind === 'spend-permission') {
			const p = g.onchain_ref.spend_permission;
			if (p.account !== account) throw new PassportError('grant_mismatch', `grants[${i}] draws from ${p.account}, not the passport account`);
			if (p.spender !== actingKey) throw new PassportError('grant_mismatch', `grants[${i}] names spender ${p.spender}, not the agent's acting key`);
		} else if (g.onchain_ref.binding.account !== account) {
			throw new PassportError('grant_mismatch', `grants[${i}] is bound to ${g.onchain_ref.binding.account}, not the passport account`);
		}
	}
	const issuedAt = new Date(a.issuedAt);
	if (Number.isNaN(issuedAt.getTime())) throw new PassportError('invalid_record', 'issuedAt must be a date');

	const record = {
		v: PASSPORT_VERSION,
		agent_id: String(a.agentId),
		chain_id: chainId,
		acting_key: actingKey,
		account,
		grants,
		erc8004: null,
		revoke: revokeBlock(grants),
		issued_at: issuedAt.toISOString(),
	};
	if (a.erc8004?.agent_id != null && a.erc8004.agent_id !== '') {
		record.erc8004 = {
			registry: addr(a.erc8004.registry || chain.erc8004Registry, 'erc8004.registry'),
			agent_id: uint(a.erc8004.agent_id, 'erc8004.agent_id', UINT256_MAX).toString(),
		};
	}
	if (a.basename) record.basename = normalizeBasename(a.basename, chainId);
	if (a.builderCode) {
		if (!isValidBuilderCode(a.builderCode)) throw new PassportError('invalid_builder_code', 'builder code is not a valid ERC-8021 code');
		record.builder_code = String(a.builderCode);
	}
	return record;
}

// Deterministic JSON: keys sorted recursively, undefined dropped, so both sides
// hash identical bytes regardless of insertion order.
function canonicalize(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
	if (value && typeof value === 'object') {
		const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
		return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
	}
	return JSON.stringify(value === undefined ? null : value);
}

/** sha256 (hex) of the canonical record with its `sig` removed. */
export function passportDigest(record) {
	const { sig: _sig, ...body } = record || {};
	return createHash('sha256').update(canonicalize(body), 'utf8').digest('hex');
}

/** The bytes run through ed25519. Domain-separated so it cannot be replayed as another three.ws signature. */
export function passportSigningMessage(digest) {
	return Buffer.from(`${PASSPORT_VERSION}:${digest}`, 'utf8');
}

/**
 * Sign a record with an ed25519 secret key (a Solana Keypair's 64-byte secretKey
 * or a 32-byte seed). Returns the record with `sig` attached.
 */
export function signPassport(record, secretKey) {
	const seed = secretKey.slice(0, 32);
	const issuer = bs58.encode(ed25519.getPublicKey(seed));
	const digest = passportDigest(record);
	const signature = bs58.encode(ed25519.sign(passportSigningMessage(digest), seed));
	return { ...record, sig: { alg: 'ed25519', issuer, digest, signature } };
}

/** Offline signature check. `issuer` pins the accepted platform key. */
export function verifyPassportSignature(record, { issuer } = {}) {
	const sig = record?.sig;
	if (!sig?.signature || !sig?.issuer) return { valid: false, reason: 'unsigned', digest: null };
	if (record.v !== PASSPORT_VERSION) return { valid: false, reason: 'unsupported_version', digest: null };
	if (sig.alg !== 'ed25519') return { valid: false, reason: 'unsupported_algorithm', digest: null };
	const digest = passportDigest(record);
	if (sig.digest && String(sig.digest).toLowerCase() !== digest) return { valid: false, reason: 'digest_mismatch', digest };
	if (issuer && issuer !== sig.issuer) return { valid: false, reason: 'issuer_mismatch', digest };
	let ok;
	try {
		ok = ed25519.verify(bs58.decode(sig.signature), passportSigningMessage(digest), bs58.decode(sig.issuer));
	} catch {
		return { valid: false, reason: 'malformed_signature', digest };
	}
	return ok ? { valid: true, reason: 'ok', digest } : { valid: false, reason: 'signature_invalid', digest };
}

function errorName(err) {
	let e = err;
	for (let i = 0; e && i < 6; i++) {
		if (e.data?.errorName) return e.data.errorName;
		if (e.errorName) return e.errorName;
		e = e.cause;
	}
	return null;
}

/**
 * Read every chain fact the verdict needs, in one place, as plain JSON. The
 * verdict (evaluatePassport) is a pure function of this object, which is what
 * lets the tests pin fixed chain reads.
 *
 * @param {object} record
 * @param {{readContract:Function, getBlock:Function}} client  a viem PublicClient on record.chain_id
 */
export async function readPassportChain(record, client) {
	const chain = chainOf(record.chain_id);
	const block = await client.getBlock({ blockTag: 'latest' });
	const reads = { block_number: Number(block.number), block_time: Number(block.timestamp), grants: [], erc8004: null, basename: null, tokens: {} };

	for (const g of record.grants) {
		if (g.kind === 'spend-permission') {
			const args = [spendPermissionArgs(g.onchain_ref.spend_permission)];
			const call = (functionName) => client.readContract({ address: g.onchain_ref.manager, abi: SPEND_PERMISSION_ABI, functionName, args });
			const [hash, approved, revoked] = await Promise.all([call('getHash'), call('isApproved'), call('isRevoked')]);
			let period = null;
			let periodError = null;
			try {
				const p = await call('getCurrentPeriod');
				period = { start: Number(p.start), end: Number(p.end), spend: p.spend.toString() };
			} catch (err) {
				periodError = errorName(err) || 'read_failed';
			}
			reads.grants.push({ kind: g.kind, hash, approved, revoked, period, period_error: periodError });
		} else {
			const { policy, policy_id: policyId, binding } = g.onchain_ref;
			const call = (functionName, args) => client.readContract({ address: g.onchain_ref.manager, abi: POLICY_MANAGER_ABI, functionName, args });
			const [computedId, installed, uninstalled, activeNow] = await Promise.all([
				call('getPolicyId', [policyBindingArgs(binding)]),
				call('isPolicyInstalled', [policy, policyId]),
				call('isPolicyUninstalled', [policy, policyId]),
				call('isPolicyActiveNow', [policy, policyId]),
			]);
			reads.grants.push({ kind: g.kind, policy_id: computedId, installed, uninstalled, active_now: activeNow });
		}
	}

	for (const token of new Set(record.grants.map((g) => g.token).filter(Boolean))) {
		if (token.toLowerCase() === chain.usdc.toLowerCase()) {
			reads.tokens[token] = { symbol: 'USDC', decimals: 6 };
			continue;
		}
		const [symbol, decimals] = await Promise.all([
			client.readContract({ address: token, abi: ERC20_META_ABI, functionName: 'symbol' }).catch(() => null),
			client.readContract({ address: token, abi: ERC20_META_ABI, functionName: 'decimals' }).catch(() => null),
		]);
		reads.tokens[token] = { symbol, decimals: decimals == null ? null : Number(decimals) };
	}

	if (record.erc8004) {
		const owner = await client
			.readContract({ address: record.erc8004.registry, abi: IDENTITY_OWNER_ABI, functionName: 'ownerOf', args: [BigInt(record.erc8004.agent_id)] })
			.catch(() => null);
		reads.erc8004 = { owner };
	}

	if (record.basename) {
		const node = namehash(record.basename);
		const resolver = await client
			.readContract({ address: chain.basenameRegistry, abi: BASENAME_REGISTRY_ABI, functionName: 'resolver', args: [node] })
			.catch(() => null);
		let resolvesTo = null;
		if (resolver && !/^0x0{40}$/i.test(resolver)) {
			resolvesTo = await client.readContract({ address: resolver, abi: BASENAME_RESOLVER_ABI, functionName: 'addr', args: [node] }).catch(() => null);
		}
		reads.basename = { resolver, resolves_to: resolvesTo };
	}
	return reads;
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * The verdict: what is true on chain right now for each part of the record.
 * Pure over (record, reads). `ok` means the signature holds and every onchain
 * object the record names is the one the chain has; a revoked or expired grant
 * is still `ok` (the record is truthful), and its `status` says so.
 */
export function evaluatePassport(record, reads, signature) {
	const now = reads.block_time;
	const problems = [];
	if (signature && !signature.valid) problems.push(`signature: ${signature.reason}`);

	const grants = record.grants.map((g, i) => {
		const r = reads.grants[i];
		if (!r || r.kind !== g.kind) {
			problems.push(`grants[${i}]: no chain read`);
			return { index: i, kind: g.kind, status: 'unverified' };
		}
		if (g.kind === 'spend-permission') {
			const hashMatches = same(r.hash, g.onchain_ref.hash);
			if (!hashMatches) problems.push(`grants[${i}]: hash differs from the manager's getHash`);
			let status;
			if (r.revoked) status = 'revoked';
			else if (!r.approved) status = 'not_approved';
			else if (now >= g.end) status = 'expired';
			else if (now < g.start) status = 'not_started';
			else status = 'active';
			const out = { index: i, kind: g.kind, status, hash: g.onchain_ref.hash, hash_matches: hashMatches, approved: r.approved, revoked: r.revoked };
			if (status === 'active' && r.period) {
				const spent = BigInt(r.period.spend);
				const remaining = BigInt(g.allowance) - spent;
				out.period = {
					start: r.period.start,
					end: r.period.end,
					spent: spent.toString(),
					remaining: (remaining > 0n ? remaining : 0n).toString(),
				};
			}
			return out;
		}
		const idMatches = same(r.policy_id, g.onchain_ref.policy_id);
		if (!idMatches) problems.push(`grants[${i}]: policy id differs from PolicyManager.getPolicyId`);
		let status;
		if (r.uninstalled) status = 'revoked';
		else if (!r.installed) status = 'not_approved';
		else if (r.active_now) status = 'active';
		else if (g.end && now >= g.end) status = 'expired';
		else status = 'not_started';
		return { index: i, kind: g.kind, status, policy_id: g.onchain_ref.policy_id, policy_id_matches: idMatches, installed: r.installed, uninstalled: r.uninstalled };
	});

	let erc8004 = null;
	if (record.erc8004) {
		const owner = reads.erc8004?.owner || null;
		const heldBy = same(owner, record.acting_key) ? 'acting_key' : same(owner, record.account) ? 'account' : null;
		if (!owner) problems.push('erc8004: agent id is not registered');
		else if (!heldBy) problems.push('erc8004: entry is owned by neither the acting key nor the account');
		erc8004 = { registered: Boolean(owner), owner, held_by: heldBy };
	}

	let basename = null;
	if (record.basename) {
		const to = reads.basename?.resolves_to || null;
		const pointsAt = same(to, record.acting_key) ? 'acting_key' : same(to, record.account) ? 'account' : null;
		if (!pointsAt) problems.push('basename: does not resolve to the acting key or the account');
		basename = { name: record.basename, resolves_to: to, points_at: pointsAt };
	}

	return {
		ok: problems.length === 0,
		problems,
		checked_at_block: reads.block_number,
		checked_at: new Date(now * 1000).toISOString(),
		signature: signature ? { valid: signature.valid, reason: signature.reason } : null,
		grants,
		erc8004,
		basename,
	};
}

/** Signature check plus chain reads plus verdict. */
export async function verifyPassport(record, client, { issuer } = {}) {
	const signature = verifyPassportSignature(record, { issuer });
	const reads = await readPassportChain(record, client);
	return { verification: evaluatePassport(record, reads, signature), reads };
}

const PERIOD_WORDS = new Map([
	[3600, 'an hour'],
	[86400, 'a day'],
	[604800, 'a week'],
]);

function periodWords(period) {
	if (PERIOD_WORDS.has(period)) return PERIOD_WORDS.get(period);
	if (period % 86400 === 0) return `every ${period / 86400} days`;
	if (period % 3600 === 0) return `every ${period / 3600} hours`;
	return `every ${period} seconds`;
}

/** Format base units as a decimal amount without float rounding. */
export function formatUnits(units, decimals) {
	const n = BigInt(units);
	const d = BigInt(decimals);
	const whole = n / 10n ** d;
	const frac = (n % 10n ** d).toString().padStart(Number(decimals), '0').replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : whole.toString();
}

function amountWords(units, token) {
	if (!token || token.decimals == null) return `${units} base units of the token`;
	const n = formatUnits(units, token.decimals);
	return token.symbol === 'USDC' ? `$${n}` : `${n} ${token.symbol || 'tokens'}`;
}

const isoDay = (t) => new Date(t * 1000).toISOString().slice(0, 10);

/**
 * Plain words for a grant, in the tense its chain status calls for:
 * "This agent may spend up to $5 a day in USDC until 2027-01-31." while it is
 * live, and a past-tense line once it is revoked or expired, so the page never
 * reads as a live limit when the chain says otherwise. Token metadata is read
 * from chain.
 */
export function describeGrant(grant, tokens = {}, status = 'active') {
	const token = grant.token ? tokens[grant.token] : null;
	const unit = token?.symbol ? ` in ${token.symbol}` : '';
	const endDay = grant.end ? isoDay(grant.end) : null;
	const until = endDay ? ` until ${endDay}` : '';
	const limit =
		grant.allowance && grant.period
			? `up to ${amountWords(grant.allowance, token)} ${periodWords(grant.period)}${unit}`
			: "within that policy's rules";
	const what = grant.kind === 'spend-permission' ? 'allowance' : 'account policy';
	if (status === 'revoked') return `The owner revoked this agent's ${what} (${limit}). Its key can no longer spend under it.`;
	if (status === 'expired') return `This agent's ${what} (${limit}) ended${endDay ? ` on ${endDay}` : ''}.`;
	if (status === 'not_approved' || status === 'unverified') return `Claimed but not found on chain: an ${what} ${limit}${until}.`;
	const starts = status === 'not_started' && grant.start ? ` from ${isoDay(grant.start)}` : '';
	if (grant.kind === 'spend-permission') return `This agent may spend ${limit}${starts}${until}.`;
	return grant.allowance && grant.period
		? `An installed account policy lets this agent move ${limit}${starts}${until}.`
		: `An installed account policy lets this agent act for the account ${limit}${starts}${until}.`;
}

/** The revoke line, shown while at least one grant can still be used. */
export function revokeWords(statuses) {
	return statuses.some((s) => s === 'active' || s === 'not_started') ? 'The owner can revoke this at any time.' : null;
}

/** Explorer links a reader can follow to check each part themselves. */
export function passportLinks(record) {
	const { explorer } = chainOf(record.chain_id);
	const links = {
		account: `${explorer}/address/${record.account}`,
		acting_key: `${explorer}/address/${record.acting_key}`,
		spend_permission_manager: `${explorer}/address/${SPEND_PERMISSION_MANAGER}#readContract`,
	};
	if (record.grants.some((g) => g.kind === 'policy')) links.policy_manager = `${explorer}/address/${POLICY_MANAGER}#readContract`;
	if (record.erc8004) links.erc8004 = `${explorer}/token/${record.erc8004.registry}?a=${record.erc8004.agent_id}`;
	return links;
}

/**
 * The request that asks Base for a builder code for a wallet. Registering puts
 * the wallet on Base's mainnet builder-code registry, which is the owner's call,
 * so nothing in the product sends it: the owner runs it once and stores the
 * returned code on the passport.
 */
export function builderCodeRequest(walletAddress) {
	return {
		url: BUILDER_CODE_ENDPOINT,
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ wallet_address: addr(walletAddress, 'wallet_address') }),
	};
}

/** Send builderCodeRequest and return the code. Owner-run only; see builderCodeRequest. */
export async function registerBuilderCode(walletAddress, { fetchImpl = fetch } = {}) {
	const req = builderCodeRequest(walletAddress);
	const res = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body });
	const text = await res.text();
	if (!res.ok) throw new PassportError('builder_code_failed', `builder code request failed (${res.status}): ${text.slice(0, 200)}`, 502);
	let code;
	try {
		code = JSON.parse(text).builder_code;
	} catch {
		code = null;
	}
	if (!isValidBuilderCode(code)) throw new PassportError('builder_code_failed', 'response carried no valid builder_code', 502);
	return code;
}
