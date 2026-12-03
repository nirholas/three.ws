#!/usr/bin/env node
// Measure the TLS posture of the public edge: legacy protocols refused, AEAD-only
// TLS 1.2, hybrid post-quantum key exchange on TLS 1.3. Rules and rationale live
// in scripts/lib/tls-posture.mjs; the runbook is docs/ops/gcp-production.md
// ("TLS policy") and the inventory it belongs to is docs/security/crypto-inventory.md.
//
//   npm run check:tls                                  # three.ws + www.three.ws
//   npm run check:tls -- three.ws --connect 136.82.11.20   # a specific LB before DNS points at it
//   npm run check:tls -- --json
//
// Exits 1 when any host fails a check.

import { evaluateTlsPosture, probeTlsPosture } from './lib/tls-posture.mjs';

const args = process.argv.slice(2);
const json = args.includes('--json');
const connectIdx = args.indexOf('--connect');
const connectTo = connectIdx >= 0 ? args[connectIdx + 1] : undefined;
if (connectIdx >= 0 && !connectTo) {
	console.error('--connect needs an address, e.g. --connect 136.82.11.20');
	process.exit(2);
}
const hosts = args.filter((a, i) => !a.startsWith('--') && !(connectIdx >= 0 && i === connectIdx + 1));
const targets = hosts.length ? hosts : ['three.ws', 'www.three.ws'];

const results = await Promise.all(targets.map(async (host) => {
	const probe = await probeTlsPosture(host, { connectTo });
	return { ...probe, verdict: evaluateTlsPosture(probe) };
}));

if (json) {
	console.log(JSON.stringify(results, null, 2));
} else {
	for (const r of results) {
		const where = r.connectTo ? `${r.host} via ${r.connectTo}` : r.host;
		console.log(`${r.verdict.pass ? 'PASS' : 'FAIL'}  ${where}`);
		const line = (label, h) => console.log(`      ${label.padEnd(16)} ${h.ok ? `accepted  ${h.protocol} ${h.cipher}${h.group ? ` ${h.group}` : ''}` : `refused   ${h.error}`}`);
		line('TLS 1.0', r.tls10);
		line('TLS 1.1', r.tls11);
		line('TLS 1.2 CBC-only', r.tls12Cbc);
		line('TLS 1.2', r.tls12);
		line('TLS 1.3 PQ-first', r.tls13);
		for (const f of r.verdict.findings) {
			console.log(`      ${f.level.toUpperCase().padEnd(5)} ${f.message}`);
			if (f.action && f.level !== 'info') console.log(`            fix: ${f.action}`);
		}
	}
}
process.exit(results.every((r) => r.verdict.pass) ? 0 : 1);
