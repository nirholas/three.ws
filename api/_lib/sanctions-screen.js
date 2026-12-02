// OFAC sanctioned digital-currency-address screening.
//
// Sources, in order of authority:
//   1. A copy fetched from Treasury at runtime, refreshed when older than 24h.
//   2. data/ofac-crypto-addresses.json, the snapshot committed with the code
//      (scripts/build-ofac-crypto-list.mjs). Always loaded, so screening never
//      silently disappears when Treasury is unreachable.
// The two are merged (union): an address stays blocked until a regenerated
// snapshot drops it. Matching is case-insensitive for EVM and bech32, exact for
// base58 (Solana, Bitcoin legacy, Tron). See docs/sanctions-screening.md.

import { readFileSync } from 'node:fs';

import { OFAC_SDN_CSV_URL, extractAddresses, normalizeAddress } from './ofac-sdn.js';
import { logAudit } from './audit.js';

const TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 20_000;
// A download smaller than this share of the snapshot is treated as truncated or
// reformatted and ignored, so a bad response can never shrink the list.
const MIN_SNAPSHOT_SHARE = 0.8;

/** @type {{ source: string, published_at: string|null, count: number, addresses: Array<{address:string,currency:string,uid:string,name:string}> }|null} */
let snapshot = null;
/** @type {Map<string, {address:string,currency:string,currencies:string[],uid:string,name:string}>|null} */
let merged = null;
let runtimeLoadedAt = 0;
let runtimeCount = 0;
let nextAttemptAt = 0;
/** @type {Promise<void>|null} */
let inflight = null;

function loadSnapshot() {
	if (!snapshot) snapshot = JSON.parse(readFileSync(new URL('../../data/ofac-crypto-addresses.json', import.meta.url), 'utf8'));
	return snapshot;
}

function indexEntries(index, entries) {
	for (const e of entries) {
		const prior = index.get(e.address);
		if (!prior) index.set(e.address, { ...e, currencies: [e.currency] });
		else if (!prior.currencies.includes(e.currency)) prior.currencies.push(e.currency);
	}
}

function snapshotIndex() {
	if (!merged) {
		merged = new Map();
		indexEntries(merged, loadSnapshot().addresses);
	}
	return merged;
}

async function fetchRuntimeList() {
	const res = await fetch(OFAC_SDN_CSV_URL, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`Treasury SDN download returned HTTP ${res.status}`);
	const entries = extractAddresses(await res.text());
	if (entries.length < loadSnapshot().count * MIN_SNAPSHOT_SHARE) {
		throw new Error(`Treasury SDN download parsed to ${entries.length} addresses, expected at least ${Math.floor(loadSnapshot().count * MIN_SNAPSHOT_SHARE)}`);
	}
	return entries;
}

async function refresh() {
	try {
		const entries = await fetchRuntimeList();
		const next = new Map();
		indexEntries(next, loadSnapshot().addresses);
		indexEntries(next, entries);
		merged = next;
		runtimeLoadedAt = Date.now();
		runtimeCount = entries.length;
	} catch (err) {
		nextAttemptAt = Date.now() + RETRY_AFTER_FAILURE_MS;
		console.warn('[sanctions-screen] runtime list refresh failed, screening on', runtimeLoadedAt ? 'the last good copy' : 'the committed snapshot', '-', err?.message || err);
	} finally {
		inflight = null;
	}
}

/** Waits for a refresh only when the runtime copy is stale and Treasury was not just tried. */
async function ensureFresh() {
	snapshotIndex();
	if (process.env.OFAC_RUNTIME_REFRESH === '0') return;
	const now = Date.now();
	if (runtimeLoadedAt && now - runtimeLoadedAt < TTL_MS) return;
	if (now < nextAttemptAt) return;
	inflight ||= refresh();
	await inflight;
}

/**
 * The SDN entry for an address, or null when it is not sanctioned. Never throws.
 * @param {unknown} address
 * @returns {Promise<{address:string,currency:string,currencies:string[],uid:string,name:string}|null>}
 */
export async function isSanctionedAddress(address) {
	const key = normalizeAddress(address);
	if (!key) return null;
	await ensureFresh();
	return merged.get(key) ?? null;
}

/**
 * The sanctioned subset of a list of addresses, in input order. Blank and
 * non-string entries are skipped. Never throws.
 * @param {unknown[]} addresses
 */
export async function screenAddresses(addresses) {
	const keys = [...new Set((addresses || []).map(normalizeAddress).filter(Boolean))];
	if (!keys.length) return [];
	await ensureFresh();
	return keys.flatMap((k) => (merged.has(k) ? [merged.get(k)] : []));
}

/**
 * Screen addresses for a money move. On a hit, writes an audit_log row (the
 * sanctioned address, its currency tag and SDN uid; nothing about the caller
 * beyond the request IP/UA the audit helper already records) and returns the
 * hits so the caller can refuse; returns [] when clean.
 * @param {string[]} addresses
 * @param {{ userId?: string|null, context?: string, req?: object|null }} [opts]
 */
export async function screenForMoneyMove(addresses, { userId = null, context = 'real-funds', req = null } = {}) {
	const hits = await screenAddresses(addresses);
	for (const hit of hits) {
		logAudit({
			userId,
			action: 'sanctions.address_blocked',
			resourceId: hit.address,
			meta: { context, currency: hit.currency, sdn_uid: hit.uid },
			req,
		});
	}
	return hits;
}

/**
 * Throwing form for service code that has no HTTP response: raises an error
 * carrying status 451 and code sanctioned_address.
 * @param {unknown[]} addresses
 * @param {{ userId?: string|null, context?: string, req?: object|null }} [opts]
 */
export async function assertNotSanctioned(addresses, opts = {}) {
	const hits = await screenForMoneyMove(addresses, opts);
	if (hits.length) throw sanctionedError();
}

export const SANCTIONED_ADDRESS_MESSAGE =
	'This transaction involves a wallet address on a sanctions list published by the US Treasury (OFAC), so it was not processed. Nothing was sent.';

export function sanctionedError() {
	return Object.assign(new Error(SANCTIONED_ADDRESS_MESSAGE), { status: 451, code: 'sanctioned_address', expose: true });
}

/** What is loaded right now: which source is live, how many addresses, list dates. */
export function sanctionsListStatus() {
	const snap = loadSnapshot();
	return {
		source: runtimeLoadedAt ? 'runtime' : 'snapshot',
		addresses: snapshotIndex().size,
		snapshot_published_at: snap.published_at,
		runtime_loaded_at: runtimeLoadedAt ? new Date(runtimeLoadedAt).toISOString() : null,
		runtime_count: runtimeCount,
	};
}

export function resetSanctionsCacheForTests() {
	merged = null;
	runtimeLoadedAt = 0;
	runtimeCount = 0;
	nextAttemptAt = 0;
	inflight = null;
}
