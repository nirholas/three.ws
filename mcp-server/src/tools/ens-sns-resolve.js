// `ens_sns_resolve` — paid MCP tool that resolves a human-readable name
// to one or more on-chain addresses across ENS (Ethereum) and SNS (Solana).
//
// Pricing: $0.0005 USDC, settled `exact` in USDC on Solana mainnet.
//
// Resolution paths:
//   - ENS  (foo.eth, sub.foo.eth) → Ethereum mainnet via the configured RPC
//     (MCP_ENS_RPC_URL, then MAINNET_RPC_URL), then built-in public endpoints,
//     with an 8-second timeout.
//   - SNS  (foo.sol)              → the .sol record on Solana, read with the
//     same RPC failover as the other Solana tools. Returns the wallet the name
//     points at, its favorite domain and up to 25 of its .sol domains.
//
// The suffix picks the registry. A name with no suffix is tried in both.

import { getPrimaryDomain, getSolDomainsForOwner, resolve } from '@bonfida/spl-name-service';
import { z } from 'zod';

import { paid, toolError } from '../payments.js';
import { jsonSchemaFromZod } from './_shared.js';
import { makeEvmProvider } from '../lib/evm-rpc.js';
import { withSolanaConnection } from '../lib/solana-rpc.js';

const TOOL_NAME = 'ens_sns_resolve';
const TOOL_DESCRIPTION =
	"Resolve a human-readable name to addresses across ENS (Ethereum) and SNS (Solana). For .eth: returns Ethereum address via ethers. For .sol: returns the Solana wallet the name points at, read on-chain, plus the wallet's other .sol domains. Names without a suffix are tried against both registries. Use this to turn a .sol or .eth name into a wallet address before looking that wallet up or paying it. Paid: $0.0005 USDC.";

const ENS_RE = /^(?:[a-z0-9-]+\.)*[a-z0-9-]+\.eth$/i;
const BARE_RE = /^[a-z0-9-]{1,63}$/i;

// Error types that mean the name has no owner to return. Every other error is a
// failed read and is reported as one.
const NOT_REGISTERED = new Set(['DomainDoesNotExist', 'DomainExpired']);
const SNS_TIMEOUT_MS = 15_000;
const SNS_EXTRA_TIMEOUT_MS = 8_000;
const SNS_DOMAIN_LIST_LIMIT = 25;

function env(k, def) {
	const v = process.env[k];
	return v && String(v).trim() ? String(v).trim() : def;
}

async function withTimeout(promise, ms, label) {
	let timer;
	const timeout = new Promise((_, rej) => {
		timer = setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms);
	});
	try {
		return await Promise.race([promise, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

async function resolveEns(name) {
	// Ethereum mainnet (chainId 1) with endpoint failover: any operator override
	// is tried first, then the built-in redundant public endpoints. Every RPC
	// call is timeout-bounded inside the provider, and the outer withTimeout
	// races the whole resolution as a final guard.
	const overrides = [env('MCP_ENS_RPC_URL'), env('MAINNET_RPC_URL')].filter(Boolean);
	const provider = makeEvmProvider(1, { overrides, timeoutMs: 8000 });
	const address = await withTimeout(provider.resolveName(name), 4000, 'ens');
	if (!address) return null;
	let reverseName = null;
	try {
		reverseName = await withTimeout(provider.lookupAddress(address), 3000, 'ens-reverse');
	} catch {
		// reverse lookup is best-effort
	}
	return { network: 'ethereum', name, address, reverseName };
}

async function resolveSns(name) {
	const domain = `${name.replace(/\.sol$/, '')}.sol`;
	const read = (label) =>
		withSolanaConnection(async (conn) => {
			try {
				return await resolve(conn, label);
			} catch (err) {
				if (NOT_REGISTERED.has(err?.type)) return null;
				throw err;
			}
		});
	const owner = await withTimeout(read(domain), SNS_TIMEOUT_MS, 'sns');
	if (!owner) return null;

	// Extras: a slow or refused read leaves them empty and never fails the lookup.
	const [favoriteDomain, allDomains] = await Promise.all([
		withTimeout(
			withSolanaConnection((conn) => getPrimaryDomain(conn, owner)).then(async ({ reverse }) => {
				// Favorites are stored by the .sns registry, where the same label can
				// have another owner, so the .sol name is checked before it is returned.
				const favorite = `${reverse}.sol`;
				return (await read(favorite))?.equals(owner) ? favorite : null;
			}),
			SNS_EXTRA_TIMEOUT_MS,
			'sns-favorite',
		).catch(() => null),
		withTimeout(
			withSolanaConnection((conn) => getSolDomainsForOwner(conn, owner)),
			SNS_EXTRA_TIMEOUT_MS,
			'sns-domains',
		).then(
			(domains) => domains.slice(0, SNS_DOMAIN_LIST_LIMIT).map((d) => `${d.domain}.sol`),
			() => [],
		),
	]);

	return {
		network: 'solana',
		name: domain,
		address: owner.toBase58(),
		favoriteDomain,
		allDomains,
		source: 'spl-name-service (on-chain)',
	};
}

// Single source of truth: Zod shape with description + bounds; JSON Schema derived.
const inputZodShape = {
	name: z
		.string()
		.min(1)
		.max(253)
		.describe(
			'Name to resolve (e.g. "vitalik.eth", "bonfida.sol", or bare "vitalik" which is tried in both).',
		),
};

const inputJsonSchema = jsonSchemaFromZod(inputZodShape);

export async function buildEnsSnsResolveTool() {
	const handler = await paid(
		{
			toolName: TOOL_NAME,
			description: TOOL_DESCRIPTION,
			scheme: 'exact',
			priceUsd: '$0.0005',
			inputSchema: inputJsonSchema,
			example: { name: 'vitalik.eth' },
			outputExample: {
				ok: true,
				input: 'vitalik.eth',
				ens: {
					network: 'ethereum',
					name: 'vitalik.eth',
					address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
					reverseName: 'vitalik.eth',
				},
				sns: null,
			},
		},
		async ({ name }) => {
			const trimmed = String(name || '')
				.trim()
				.toLowerCase();
			const isBare = BARE_RE.test(trimmed);
			const isEns = isBare || ENS_RE.test(trimmed);
			const isSol = isBare || trimmed.endsWith('.sol');

			const tasks = [];
			if (isEns)
				tasks.push([
					'ens',
					resolveEns(isBare ? `${trimmed}.eth` : trimmed).catch((e) => ({ error: e?.message || 'ens failed' })),
				]);
			if (isSol)
				tasks.push([
					'sns',
					resolveSns(trimmed).catch((e) => ({ error: e?.message || 'sns failed' })),
				]);
			if (!isEns && !isSol) {
				return toolError(
					'invalid_name',
					'name does not look like a .eth, .sol, or bare label',
				);
			}
			const results = await Promise.all(tasks.map((t) => t[1]));
			const out = { ok: false, input: trimmed, ens: null, sns: null };
			tasks.forEach(([key], i) => {
				out[key] = results[i] || null;
			});
			if (out.ens && !out.ens.error) out.ok = true;
			if (out.sns && !out.sns.error) out.ok = true;
			if (!out.ok) {
				const failed = tasks.filter(([key]) => out[key]?.error).map(([key]) => key.toUpperCase());
				out.error = failed.length ? 'lookup_failed' : 'not_found';
				out.message = failed.length
					? `could not read ${failed.join(' and ')}; try again shortly`
					: 'no address is registered for this name';
			}
			out.fetchedAt = new Date().toISOString();
			return out;
		},
	);
	return {
		name: TOOL_NAME,
		title: 'ENS + SNS resolve ($0.0005)',
		description: TOOL_DESCRIPTION,
		inputSchema: inputZodShape,
		// Read-only external lookup. Not idempotent: name → address records can
		// be re-pointed between calls.
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		handler,
	};
}
