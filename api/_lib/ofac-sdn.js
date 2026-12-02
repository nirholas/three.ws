// Parser and address normalizer for the US Treasury OFAC SDN list.
//
// OFAC publishes every sanctioned digital currency address inside the remarks
// column of SDN.CSV, as "Digital Currency Address - <TAG> <address>" (repeated,
// optionally prefixed "alt."). The generator (scripts/build-ofac-crypto-list.mjs)
// and the runtime refresh (api/_lib/sanctions-screen.js) share this one parser so
// the committed snapshot and the live copy can never disagree on format.

import Papa from 'papaparse';

export const OFAC_SDN_CSV_URL = 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// Bech32 is case-insensitive by spec (a checksum covers either all-lower or all-upper form).
const BECH32_ADDRESS = /^(bc1|ltc1|tb1)[0-9a-zA-Z]+$/i;
const ADDRESS_ENTRY = /Digital Currency Address - ([A-Z0-9]+)[ \t]+([^\s;]+)/g;

/**
 * Canonical lookup form of an address. EVM and bech32 are lowercased; base58
 * (Solana, Bitcoin legacy, Tron) is case-sensitive and kept exactly. Returns
 * null for anything that is not a non-empty string.
 * @param {unknown} address
 * @returns {string|null}
 */
export function normalizeAddress(address) {
	if (typeof address !== 'string') return null;
	const a = address.trim();
	if (!a) return null;
	if (EVM_ADDRESS.test(a) || BECH32_ADDRESS.test(a)) return a.toLowerCase();
	return a;
}

/**
 * Every digital currency address in an SDN.CSV body, with the currency tag and
 * the SDN entry it belongs to. Duplicate (currency, address) pairs collapse.
 * @param {string} csvText
 * @returns {Array<{ address: string, currency: string, uid: string, name: string }>}
 */
export function extractAddresses(csvText) {
	const parsed = Papa.parse(csvText, { skipEmptyLines: true });
	const seen = new Set();
	const out = [];
	for (const row of parsed.data) {
		const remarks = row[row.length - 1];
		if (typeof remarks !== 'string' || !remarks.includes('Digital Currency Address')) continue;
		for (const m of remarks.matchAll(ADDRESS_ENTRY)) {
			const address = normalizeAddress(m[2].replace(/[.,]+$/, ''));
			if (!address) continue;
			const key = `${m[1]}:${address}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ address, currency: m[1], uid: String(row[0]).trim(), name: String(row[1] ?? '').trim() });
		}
	}
	return out;
}
