// ENS (Ethereum) + SNS (Solana) name resolution.
//
// SNS: the name's .sol record, read from Solana over SOLANA_RPC_URL with
// `@bonfida/spl-name-service`.
//
// ENS: ethers JsonRpcProvider against the configured ETH_RPC_URL, falling
// back to ethers' default public provider rotation. A `.eth` lookup is a
// multi-round-trip call (registry → resolver → addr), and the community
// endpoints behind the default rotation are heavily throttled, so the budget
// is per-lane and overridable with NAME_RESOLVE_TIMEOUT_MS.

import { ethers } from 'ethers';

import { ETH_RPC_URL, NAME_RESOLVE_TIMEOUT_MS } from '../config.js';
import { getConnection } from './solana.js';

const ENS_RE = /^(?:[a-z0-9-]+\.)*[a-z0-9-]+\.eth$/i;
const SOL_RE = /^[a-z0-9-]{1,63}(?:\.sol)?$/i;

// A reverse/favorite lookup is a bonus field, never the answer, so it gets a
// tighter budget than the resolution it decorates.
const EXTRA_RATIO = 0.6;
// getAllDomains is a getProgramAccounts scan: valuable, but the slowest call in
// the set and the first thing a throttled RPC drops. Bounded and best-effort.
const DOMAIN_LIST_LIMIT = 25;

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
	const provider = ETH_RPC_URL
		? new ethers.JsonRpcProvider(ETH_RPC_URL)
		: ethers.getDefaultProvider('mainnet');
	try {
		const address = await withTimeout(provider.resolveName(name), NAME_RESOLVE_TIMEOUT_MS, 'ens');
		if (!address) return null;
		let reverseName = null;
		try {
			reverseName = await withTimeout(
				provider.lookupAddress(address),
				Math.round(NAME_RESOLVE_TIMEOUT_MS * EXTRA_RATIO),
				'ens-reverse',
			);
		} catch {
			// best effort
		}
		return { network: 'ethereum', name, address, reverseName, rpc: ETH_RPC_URL || 'ethers-default' };
	} finally {
		// ethers keeps a poller alive per provider; without this the process
		// hangs after the tool returns.
		provider.destroy?.();
	}
}

// The wallet `<bare>.sol` points at. Throws when the name is not registered.
export async function snsResolve(connection, bare) {
	const { resolve } = await import('@bonfida/spl-name-service');
	return resolve(connection, `${bare}.sol`);
}

// Favorites are stored by the .sns registry, where the same label can have
// another owner, so the .sol name is checked before it is returned.
export async function snsFavoriteDomain(connection, owner) {
	const { getPrimaryDomain } = await import('@bonfida/spl-name-service');
	const { reverse } = await getPrimaryDomain(connection, owner);
	const target = await snsResolve(connection, reverse);
	return target.equals(owner) ? `${reverse}.sol` : null;
}

export async function snsOwnedDomains(connection, owner) {
	const { getSolDomainsForOwner } = await import('@bonfida/spl-name-service');
	const domains = await getSolDomainsForOwner(connection, owner);
	return domains.slice(0, DOMAIN_LIST_LIMIT).map((d) => `${d.domain}.sol`);
}

// Error types that mean the name has no owner to return. Every other error is a
// failed read and is reported as one.
const NOT_REGISTERED = new Set(['DomainDoesNotExist', 'DomainExpired']);

async function resolveSns(name) {
	const bare = name.toLowerCase().replace(/\.sol$/, '');
	if (!/^[a-z0-9-]{1,63}$/.test(bare)) return null;

	const connection = getConnection();
	const owner = await withTimeout(snsResolve(connection, bare), NAME_RESOLVE_TIMEOUT_MS, 'sns').catch((e) => {
		if (NOT_REGISTERED.has(e?.type)) return null;
		throw e;
	});
	if (!owner) return null;

	const extraMs = Math.round(NAME_RESOLVE_TIMEOUT_MS * EXTRA_RATIO);
	const [favoriteDomain, allDomains] = await Promise.all([
		withTimeout(snsFavoriteDomain(connection, owner), extraMs, 'sns-favorite').catch(() => null),
		withTimeout(snsOwnedDomains(connection, owner), extraMs, 'sns-domains').catch(() => []),
	]);

	return {
		network: 'solana',
		name: `${bare}.sol`,
		address: owner.toBase58(),
		favoriteDomain,
		allDomains,
		source: 'spl-name-service (on-chain)',
	};
}

/**
 * Decide which lane(s) an input belongs to, before any network call is made.
 * A bare label (no suffix) is an SNS label: `.sol` is the only namespace where
 * the suffix is optional. Exported so the routing is testable without a chain.
 *
 * @param {unknown} name
 * @returns {{ trimmed: string, isEns: boolean, isSol: boolean }}
 */
export function classifyName(name) {
	const trimmed = String(name || '').trim().toLowerCase();
	const isEns = ENS_RE.test(trimmed);
	const isSol = /\.sol$/.test(trimmed) || (!isEns && SOL_RE.test(trimmed));
	return { trimmed, isEns, isSol };
}

export async function resolveName(name) {
	const { trimmed, isEns, isSol } = classifyName(name);

	const tasks = [];
	if (isEns) tasks.push(['ens', resolveEns(trimmed).catch((e) => ({ error: e?.message || 'ens failed' }))]);
	if (isSol) tasks.push(['sns', resolveSns(trimmed).catch((e) => ({ error: e?.message || 'sns failed' }))]);
	if (!isEns && !isSol) {
		return { ok: false, error: 'invalid_name', message: 'name does not look like a .eth, .sol, or bare label' };
	}
	const results = await Promise.all(tasks.map((t) => t[1]));
	const out = { ok: false, input: trimmed, ens: null, sns: null };
	tasks.forEach(([key], i) => {
		out[key] = results[i] || null;
	});
	if (out.ens && !out.ens.error) out.ok = true;
	if (out.sns && !out.sns.error) out.ok = true;
	if (!out.ok) {
		out.error = 'not_found';
		out.message = 'name did not resolve in either ENS or SNS';
	}
	out.fetchedAt = new Date().toISOString();
	return out;
}
