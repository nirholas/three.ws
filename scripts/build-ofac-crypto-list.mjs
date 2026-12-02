#!/usr/bin/env node
// Regenerates data/ofac-crypto-addresses.json, the committed snapshot of every
// digital currency address on the US Treasury OFAC SDN list.
//
//   npm run build:ofac-crypto-list
//
// Downloads SDN.CSV from Treasury (free, no key), extracts each address with
// api/_lib/ofac-sdn.js, and writes the snapshot sorted for stable diffs. The
// snapshot is the floor of api/_lib/sanctions-screen.js: it is what screening
// uses when Treasury is unreachable. Docs: docs/sanctions-screening.md.

import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { OFAC_SDN_CSV_URL, extractAddresses } from '../api/_lib/ofac-sdn.js';

const OUT = fileURLToPath(new URL('../data/ofac-crypto-addresses.json', import.meta.url));

const res = await fetch(OFAC_SDN_CSV_URL, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
if (!res.ok) {
	console.error(`Treasury download failed: HTTP ${res.status}`);
	process.exit(1);
}
const csv = await res.text();
const addresses = extractAddresses(csv);
if (addresses.length < 100) {
	console.error(`Refusing to write: only ${addresses.length} addresses parsed, the SDN format may have changed.`);
	process.exit(1);
}

// Treasury redirects to a dated object path (.../YYYY-MM-DD/<id>/SDN.CSV): that date is the publication date.
const published = /\/(\d{4}-\d{2}-\d{2})\//.exec(res.url)?.[1] ?? null;
const lastModified = res.headers.get('last-modified');
addresses.sort((a, b) => a.currency.localeCompare(b.currency) || a.address.localeCompare(b.address));

const byCurrency = {};
for (const a of addresses) byCurrency[a.currency] = (byCurrency[a.currency] || 0) + 1;

const snapshot = {
	source: OFAC_SDN_CSV_URL,
	fetched_at: new Date().toISOString(),
	published_at: published,
	last_modified: lastModified ? new Date(lastModified).toISOString() : null,
	count: addresses.length,
	by_currency: byCurrency,
	addresses,
};
await writeFile(OUT, JSON.stringify(snapshot, null, '\t') + '\n');
console.log(`wrote ${addresses.length} addresses (published ${published}) to data/ofac-crypto-addresses.json`);
console.log(byCurrency);
