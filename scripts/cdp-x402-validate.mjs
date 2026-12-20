#!/usr/bin/env node
// scripts/cdp-x402-validate.mjs
//
// Asks Coinbase CDP whether an x402 resource is ready for Bazaar discovery:
// POST https://api.cdp.coinbase.com/platform/v2/x402/validate
// ({ resource, method }), the operation `validateX402Resource` in
// @coinbase/cdp-sdk. CDP probes the URL itself (one unpaid request, nothing is
// paid), runs its preflight checks (reachable, 402, PAYMENT-REQUIRED header,
// accepts, bazaar info and schema) and simulates whether its facilitator would
// index the resource. It also reports whether the resource is already indexed.
//
// The operation is public in CDP's OpenAPI spec, so it runs with no key. When
// CDP_API_KEY_ID and CDP_API_KEY_SECRET are set (the key api/_lib/x402-spec.js
// uses for settlement) the request is signed with the SDK's own getAuthHeaders.
// Read-only: it never signs a payment.
//
// CDP's probe carries no request body, so for an MCP endpoint it sees the
// endpoint-level challenge, not a per-tool one; the per-tool 402s are checked
// by scripts/verify-x402-discovery.mjs with the same SDK validators.
//
// Usage:
//   npm run x402:cdp-validate                       # the Coinbase Wallet MCP listing
//   node scripts/cdp-x402-validate.mjs --resource=https://three.ws/api/mcp-3d --method=POST
//   node scripts/cdp-x402-validate.mjs --json
//
// Exit 0 when every resource is valid, 1 when CDP says one is not, 2 when CDP
// could not be reached.

import { getAuthHeaders } from '@coinbase/cdp-sdk/auth';

import { WALLET_MCP_ENDPOINT_PATH } from '../api/_mcp3d/wallet-mcp-listing.js';

const HOST = 'api.cdp.coinbase.com';
const PATH = '/platform/v2/x402/validate';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const asJson = args.includes('--json');
const origin = (flag('origin') || 'https://three.ws').replace(/\/$/, '');

// The listing's resource, probed the way it is called: POST. A GET probe of a
// POST resource fails CDP's method-match check by design.
const targets = flag('resource')
	? [{ resource: flag('resource'), method: (flag('method') || 'POST').toUpperCase() }]
	: [{ resource: `${origin}${WALLET_MCP_ENDPOINT_PATH}`, method: 'POST' }];

async function headersFor(body) {
	const headers = { 'content-type': 'application/json', accept: 'application/json' };
	const apiKeyId = process.env.CDP_API_KEY_ID;
	const apiKeySecret = process.env.CDP_API_KEY_SECRET;
	if (!apiKeyId || !apiKeySecret) return { headers, signed: false };
	const auth = await getAuthHeaders({
		apiKeyId,
		apiKeySecret,
		requestMethod: 'POST',
		requestHost: HOST,
		requestPath: PATH,
		requestBody: body,
	});
	return { headers: { ...headers, ...auth }, signed: true };
}

async function validate({ resource, method }) {
	const body = { resource, method };
	const { headers, signed } = await headersFor(body);
	let res;
	try {
		res = await fetch(`https://${HOST}${PATH}`, { method: 'POST', headers, body: JSON.stringify(body) });
	} catch (err) {
		return { resource, method, signed, error: `CDP unreachable: ${err.message}` };
	}
	const text = await res.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		json = null;
	}
	if (!res.ok || !json) {
		return { resource, method, signed, error: `CDP answered HTTP ${res.status}: ${text.slice(0, 400)}` };
	}
	return { resource, method, signed, result: json };
}

function printResult(r) {
	console.log(`\n${r.method} ${r.resource}  (request ${r.signed ? 'signed with the CDP key' : 'unsigned, public operation'})`);
	if (r.error) {
		console.log(`  ERROR  ${r.error}`);
		return;
	}
	const v = r.result;
	console.log(`  valid: ${v.valid}   status: ${v.statusCode}   x402Version: ${v.x402Version}`);
	console.log(
		`  simulation: ${v.simulation?.outcome}${v.simulation?.rejectionReason ? ` (${v.simulation.rejectionReason})` : ''}`,
	);
	const index = v.index
		? `active=${v.index.active} lastCrawledAt=${v.index.lastCrawledAt}`
		: 'not indexed yet';
	console.log(`  bazaar index: ${index}`);
	const input = v.bazaarExtension?.info?.input;
	if (input) console.log(`  bazaar input: type=${input.type}${input.method ? ` method=${input.method}` : ''}${input.toolName ? ` tool=${input.toolName}` : ''}`);
	const accepts = v.paymentRequirements?.accepts || [];
	for (const a of accepts) console.log(`  accept: ${a.scheme} ${a.network} amount=${a.amount} asset=${a.asset}`);
	for (const c of v.preflight || []) {
		const mark = c.passed ? 'pass' : c.severity === 'advisory' ? 'ADVISORY' : 'FAIL';
		const detail = c.passed ? c.detail : `${c.detail}${c.expected ? ` (expected ${c.expected}, got ${c.actual})` : ''}`;
		console.log(`  ${mark.padEnd(8)} ${c.check}: ${detail}`);
	}
}

const results = [];
for (const t of targets) results.push(await validate(t));

if (asJson) console.log(JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2));
else {
	console.log(`CDP x402 validate, ${new Date().toISOString()}`);
	for (const r of results) printResult(r);
}

if (results.some((r) => r.error)) process.exit(2);
process.exit(results.every((r) => r.result?.valid === true) ? 0 : 1);
