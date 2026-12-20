// Fund an agent monthly with one scan: a Base spend permission, packed into a
// Prolink QR code.
//
// Solana already has its own owner-funded agent budgets enforced on chain
// (onchain-allowance.js, the Solana Subscriptions and Allowances program). This
// is the Base leg next to it: a person grants an agent a monthly USDC allowance
// from their Base account with one signature.
//
// The request is a Coinbase SpendPermission (account = the person's Base
// account, spender = the agent's EVM key, token = USDC, allowance per 30-day
// period, 12 periods), encoded with @base-org/account's Prolink encoder into a
// base.app/base-pay link short enough for a QR code. Scanning it opens the Base
// app with the signature request already filled in.
//
// Nothing here trusts a redirect or a client claim. Status comes from the
// SpendPermissionManager on chain (approved, revoked, spent this period). A
// signature the person made but that is not on chain yet (spend permissions
// land on chain at the agent's first pull, through approveWithSignature) is
// looked up by permission hash in the Base account wallet service the SDK reads,
// and only counted after the signature verifies against the account on chain.
//
// The link is stateless: the salt packs the start time and the allowance, so
// the server rebuilds the exact permission from (agent, account, salt) and
// checks it against the hash before it reads anything.
//
// Doc: docs/agent-allowance.md.

import { createPublicClient, getAddress, http, isAddress, toHex } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import { encodeProlink, decodeProlink } from '@base-org/account/prolink';
import {
	SPEND_PERMISSION_MANAGER,
	SPEND_PERMISSION_ABI,
	PASSPORT_CHAINS,
	spendPermissionArgs,
	spendPermissionTypedData,
	spendPermissionHash,
} from './agent-passport.js';

/** One allowance period: 30 days. */
export const PERIOD_SECONDS = 30 * 86_400;
/** A grant runs for 12 periods (360 days), then the person grants again. */
export const PERIODS = 12;
export const MIN_MONTHLY_USD = 1;
export const MAX_MONTHLY_USD = 1000;
/** The Base app's Prolink entry point (createProlinkUrl's default in @base-org/account). */
export const PROLINK_BASE_URL = 'https://base.app/base-pay';
/** The wallet service @base-org/account's fetchPermission reads signed permissions from. */
export const BASE_WALLET_RPC_URL = 'https://rpc.wallet.coinbase.com';

const CHAINS = { 84532: baseSepolia, 8453: base };
const DEFAULT_RPC = { 84532: 'https://sepolia.base.org', 8453: 'https://mainnet.base.org' };
const START_BITS = 48n;
const ALLOWANCE_BITS = 64n;
const RANDOM_BITS = 144n;
const mask = (bits) => (1n << bits) - 1n;

export class AllowanceLinkError extends Error {
	constructor(code, message, status = 400) {
		super(message);
		this.name = 'AllowanceLinkError';
		this.code = code;
		this.status = status;
	}
}

/**
 * Which chain links are built for. Base Sepolia (84532) unless the owner sets
 * ALLOWANCE_PROLINK_CHAIN_ID=8453 for Base mainnet. ALLOWANCE_PROLINK_RPC_URL
 * overrides the public RPC used for status reads.
 */
export function allowanceConfig(env = process.env) {
	const chainId = Number(env.ALLOWANCE_PROLINK_CHAIN_ID || 84532);
	if (!CHAINS[chainId]) {
		throw new AllowanceLinkError(
			'allowance_link_misconfigured',
			`ALLOWANCE_PROLINK_CHAIN_ID must be 84532 or 8453, got ${env.ALLOWANCE_PROLINK_CHAIN_ID}`,
			503,
		);
	}
	return {
		chainId,
		testnet: PASSPORT_CHAINS[chainId].testnet,
		usdc: PASSPORT_CHAINS[chainId].usdc,
		explorer: PASSPORT_CHAINS[chainId].explorer,
		rpcUrl: env.ALLOWANCE_PROLINK_RPC_URL || DEFAULT_RPC[chainId],
	};
}

export function allowanceClient(config) {
	return createPublicClient({
		chain: CHAINS[config.chainId],
		transport: http(config.rpcUrl, { timeout: 8_000, retryCount: 1 }),
	});
}

/** Whole cents of USD to USDC base units (6 decimals). */
export function monthlyUnits(monthlyUsd) {
	const n = typeof monthlyUsd === 'string' ? Number(monthlyUsd) : monthlyUsd;
	if (typeof n !== 'number' || !Number.isFinite(n))
		throw new AllowanceLinkError('invalid_amount', 'monthly_usd must be a number');
	if (n < MIN_MONTHLY_USD || n > MAX_MONTHLY_USD) {
		throw new AllowanceLinkError(
			'invalid_amount',
			`monthly_usd must be between ${MIN_MONTHLY_USD} and ${MAX_MONTHLY_USD}`,
		);
	}
	const cents = Math.round(n * 100);
	if (Math.abs(cents - n * 100) > 1e-6)
		throw new AllowanceLinkError('invalid_amount', 'monthly_usd has at most two decimals');
	return BigInt(cents) * 10_000n;
}

export function normalizeAccount(value) {
	if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
		throw new AllowanceLinkError(
			'invalid_account',
			'account must be the 0x address of your Base account',
		);
	}
	const account = getAddress(value);
	if (BigInt(account) === 0n)
		throw new AllowanceLinkError('invalid_account', 'account must not be the zero address');
	return account;
}

/** salt = start (48 bits) | allowance units (64 bits) | random (144 bits). */
export function packSalt({ start, allowanceUnits, random }) {
	const s = BigInt(start);
	const a = BigInt(allowanceUnits);
	const r = BigInt(random);
	if (
		s > mask(START_BITS) ||
		a > mask(ALLOWANCE_BITS) ||
		r > mask(RANDOM_BITS) ||
		s < 0n ||
		a <= 0n ||
		r < 0n
	) {
		throw new AllowanceLinkError('invalid_salt', 'salt fields out of range');
	}
	return (s << (ALLOWANCE_BITS + RANDOM_BITS)) | (a << RANDOM_BITS) | r;
}

export function unpackSalt(salt) {
	let n;
	try {
		n = BigInt(salt);
	} catch {
		throw new AllowanceLinkError('invalid_salt', 'salt must be an integer or 0x hex');
	}
	if (n <= 0n || n > mask(256n))
		throw new AllowanceLinkError('invalid_salt', 'salt is out of range');
	const start = Number(n >> (ALLOWANCE_BITS + RANDOM_BITS));
	const allowanceUnits = (n >> RANDOM_BITS) & mask(ALLOWANCE_BITS);
	if (allowanceUnits === 0n)
		throw new AllowanceLinkError('invalid_salt', 'salt carries no allowance');
	return { start, allowanceUnits };
}

function randomSaltBits() {
	const bytes = crypto.getRandomValues(new Uint8Array(18));
	return BigInt(toHex(bytes));
}

/** The exact SpendPermission a link asks for (JSON storage form, as agent-passport.js uses). */
export function buildAllowancePermission({
	account,
	spender,
	chainId,
	allowanceUnits,
	start,
	random = randomSaltBits(),
}) {
	const config = { usdc: PASSPORT_CHAINS[chainId]?.usdc };
	if (!config.usdc)
		throw new AllowanceLinkError('unsupported_chain', `chain ${chainId} is not supported`);
	const startSec = Math.floor(Number(start));
	return {
		account: normalizeAccount(account),
		spender: getAddress(spender),
		token: getAddress(config.usdc),
		allowance: BigInt(allowanceUnits).toString(),
		period: PERIOD_SECONDS,
		start: startSec,
		end: startSec + PERIODS * PERIOD_SECONDS,
		salt: packSalt({ start: startSec, allowanceUnits, random }).toString(),
		extraData: '0x',
	};
}

/** Rebuild the permission a link carried from what its status URL holds. */
export function permissionFromSalt({ account, spender, chainId, salt }) {
	const { start, allowanceUnits } = unpackSalt(salt);
	const permission = buildAllowancePermission({
		account,
		spender,
		chainId,
		allowanceUnits,
		start,
		random: 0n,
	});
	permission.salt = BigInt(salt).toString();
	return permission;
}

/** The EIP-7871 wallet_sign request the Prolink carries (JSON-safe: hex for big numbers). */
export function walletSignRequest(permission, chainId) {
	const typed = spendPermissionTypedData(permission, chainId);
	return {
		method: 'wallet_sign',
		params: [
			{
				version: '1',
				chainId: toHex(chainId),
				type: '0x01',
				data: {
					types: typed.types,
					domain: typed.domain,
					primaryType: typed.primaryType,
					message: {
						account: permission.account,
						spender: permission.spender,
						token: permission.token,
						allowance: toHex(BigInt(permission.allowance)),
						period: permission.period,
						start: permission.start,
						end: permission.end,
						salt: toHex(BigInt(permission.salt), { size: 32 }),
						extraData: permission.extraData,
					},
				},
			},
		],
		chainId,
	};
}

/** base.app/base-pay?p=<prolink>, the same URL createProlinkUrl builds. */
export function prolinkUrl(payload, url = PROLINK_BASE_URL) {
	const link = new URL(url);
	link.searchParams.set('p', payload);
	return link.toString();
}

export async function encodeAllowanceProlink(permission, chainId) {
	const payload = await encodeProlink(walletSignRequest(permission, chainId));
	return { payload, url: prolinkUrl(payload) };
}

/** Decode a link back to the permission it asks for (the SDK's own decoder). */
export async function decodeAllowanceProlink(urlOrPayload) {
	const payload = urlOrPayload.startsWith('http')
		? new URL(urlOrPayload).searchParams.get('p')
		: urlOrPayload;
	const decoded = await decodeProlink(payload);
	const params = Array.isArray(decoded.params) ? decoded.params[0] : null;
	if (decoded.method !== 'wallet_sign' || params?.data?.primaryType !== 'SpendPermission') {
		throw new AllowanceLinkError(
			'not_an_allowance_link',
			'the link is not a spend-permission request',
		);
	}
	const m = params.data.message;
	return {
		chainId: Number(BigInt(params.chainId)),
		verifyingContract: getAddress(params.data.domain.verifyingContract),
		permission: {
			account: getAddress(m.account),
			spender: getAddress(m.spender),
			token: getAddress(m.token),
			allowance: BigInt(m.allowance).toString(),
			period: Number(m.period),
			start: Number(m.start),
			end: Number(m.end),
			salt: BigInt(m.salt).toString(),
			extraData: m.extraData || '0x',
		},
	};
}

/** Plain terms shown beside the QR code. */
export function allowanceTerms(permission, { agentName, testnet }) {
	const dollars = (Number(BigInt(permission.allowance)) / 1e6).toFixed(2).replace(/\.00$/, '');
	const network = testnet ? 'Base Sepolia test USDC' : 'USDC on Base';
	return `Up to $${dollars} a month in ${network} for ${agentName || 'this agent'}. Cancel any time in your wallet.`;
}

/**
 * Look up a signed-but-not-yet-on-chain permission in the Base account wallet
 * service, the same JSON-RPC call @base-org/account's fetchPermission makes.
 * Returns the signature or null; never throws.
 */
export async function fetchSignedPermission(
	permissionHash,
	{ fetchImpl = fetch, timeoutMs = 4_000 } = {},
) {
	try {
		const res = await fetchImpl(BASE_WALLET_RPC_URL, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'coinbase_fetchPermission',
				params: [{ permissionHash }],
			}),
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!res.ok) return null;
		const body = await res.json();
		const signature = body?.result?.permission?.signature;
		return typeof signature === 'string' && signature.startsWith('0x') ? signature : null;
	} catch {
		return null;
	}
}

/**
 * On-chain status of a permission.
 *   pending   not approved on chain and no verified signature yet
 *   signed    the person signed (verified against their account on chain); it
 *             lands on chain at the agent's first pull
 *   active    approved on chain; `remaining_units` is what the agent may still pull this period
 *   revoked   the person (or the agent) revoked it
 *   expired   past the grant's end
 */
export async function readAllowanceStatus(
	permission,
	{
		chainId,
		client,
		lookupSignature = fetchSignedPermission,
		now = Math.floor(Date.now() / 1000),
	},
) {
	const args = spendPermissionArgs(permission);
	const hash = spendPermissionHash(permission, chainId);
	const read = (functionName) =>
		client.readContract({
			address: SPEND_PERMISSION_MANAGER,
			abi: SPEND_PERMISSION_ABI,
			functionName,
			args: [args],
		});
	const [revoked, approved] = await Promise.all([read('isRevoked'), read('isApproved')]);
	const base = {
		permission_hash: hash,
		allowance_units: permission.allowance,
		period_seconds: permission.period,
		start: permission.start,
		end: permission.end,
	};

	if (revoked) return { ...base, state: 'revoked' };
	if (now > permission.end) return { ...base, state: 'expired' };
	if (approved) {
		const period = await read('getCurrentPeriod');
		const spent = BigInt(period.spend);
		const allowance = BigInt(permission.allowance);
		return {
			...base,
			state: 'active',
			period_start: Number(period.start),
			period_end: Number(period.end),
			spent_units: spent.toString(),
			remaining_units: (allowance > spent ? allowance - spent : 0n).toString(),
		};
	}
	const signature = await lookupSignature(hash);
	if (signature) {
		const typed = spendPermissionTypedData(permission, chainId);
		const valid = await client
			.verifyTypedData({ address: permission.account, ...typed, signature })
			.catch(() => false);
		if (valid) return { ...base, state: 'signed', remaining_units: permission.allowance };
	}
	return { ...base, state: 'pending' };
}
