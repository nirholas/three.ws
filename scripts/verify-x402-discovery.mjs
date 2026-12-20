#!/usr/bin/env node
// scripts/verify-x402-discovery.mjs
//
// Verifies that our published x402 discovery document is actually indexable —
// i.e. that crawlers (Coinbase CDP Bazaar / agentic.market, x402scan, 402index)
// will accept each resource rather than silently drop it. It mirrors the checks
// those indexers run:
//
//   1. CDP strict validation — each resource's bazaar `info` MUST validate
//      against its own declared `schema` (JSON Schema draft 2020-12). A mismatch
//      is what makes CDP return `EXTENSION-RESPONSES: rejected` and skip the
//      resource. This is the single most common silent-delisting cause.
//   2. Required 402 fields — resource.url + description; every accept needs
//      scheme/network/amount/asset/payTo.
//   3. Network coverage — x402scan indexes Base + Solana only; warn on resources
//      that advertise neither (they won't appear there).
//   4. Listing-quality fields — serviceName (≤32 ASCII), tags (≤5, ≤32 ASCII
//      each), absolute https iconUrl, a non-trivial description (bare names rank
//      poorly), and an output example (agentic.market uses it for result cards).
//   5. MCP rows: an entry whose info.input.type is "mcp" must also pass the
//      @x402/extensions protocol checks (toolName, inputSchema, transport).
//   6. Coinbase Wallet MCP listing (live mode only): POSTs an unpaid
//      tools/call of every tool listed in api/_mcp3d/wallet-mcp-listing.js to
//      /api/mcp-3d and checks the 402 THAT tool gets: a bazaar MCP entry for the
//      tool that validates (body and PAYMENT-REQUIRED header), `exact` on Base
//      with Base USDC and its EIP-3009 domain, the Solana accept still first;
//      and that the listed free tools answer without any 402.
//
// Usage:
//   node scripts/verify-x402-discovery.mjs                 # checks https://three.ws
//   node scripts/verify-x402-discovery.mjs --base=http://localhost:3000
//   node scripts/verify-x402-discovery.mjs --json          # machine-readable report
//   node scripts/verify-x402-discovery.mjs --catalog-only  # skip the live Wallet MCP probe

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { validateDiscoveryExtension, validateDiscoveryExtensionSpec } from '@x402/extensions';

import {
	WALLET_MCP_ENDPOINT_PATH,
	WALLET_MCP_PAID_TOOLS,
	WALLET_MCP_FREE_TOOLS,
	STUDIO_TOOL_EXAMPLES,
} from '../api/_mcp3d/wallet-mcp-listing.js';

const args = process.argv.slice(2);
const base = (args.find((a) => a.startsWith('--base='))?.slice('--base='.length) || 'https://three.ws').replace(/\/$/, '');
// --file=<path> validates a locally-built catalog JSON instead of fetching a
// live URL, so CI can gate a catalog change BEFORE it deploys (the build:pages /
// pre-push guard) rather than discovering a regression only after we're delisted.
const filePath = args.find((a) => a.startsWith('--file='))?.slice('--file='.length) || null;
const asJson = args.includes('--json');
const catalogOnly = args.includes('--catalog-only') || Boolean(filePath);

const NETWORK_BASE = 'eip155:8453';
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const SOLANA_PREFIX = 'solana:';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

function isAbsoluteHttps(u) {
	try {
		return new URL(u).protocol === 'https:';
	} catch {
		return false;
	}
}
function isPrintableAscii(s, max) {
	return typeof s === 'string' && s.length > 0 && s.length <= max && /^[\x20-\x7e]+$/.test(s);
}

// CDP indexes on a per-(resource,tool) basis; MCP rows carry a toolName.
function label(r) {
	return r.toolName ? `${r.path || r.url} :: ${r.toolName}` : r.path || r.url;
}

function checkResource(r) {
	const errors = [];
	const warnings = [];

	// (2) required 402 fields
	if (!r.url) errors.push('missing resource.url');
	if (!r.description || String(r.description).trim().length < 12)
		warnings.push('description missing or very short (<12 chars) — ranks poorly');
	const accepts = Array.isArray(r.accepts) ? r.accepts : [];
	if (!accepts.length) errors.push('no accepts[] — not payable, will not be cataloged');
	accepts.forEach((a, i) => {
		for (const f of ['scheme', 'network', 'amount', 'asset', 'payTo']) {
			if (a[f] == null || a[f] === '') errors.push(`accepts[${i}] missing ${f}`);
		}
		if (typeof a.payTo === 'string' && /\s/.test(a.payTo))
			errors.push(`accepts[${i}].payTo contains whitespace ("${a.payTo}") — clients fail to parse`);
	});

	// (3) network coverage (x402scan = Base + Solana only)
	const nets = accepts.map((a) => a.network || '');
	const hasBase = nets.includes(NETWORK_BASE);
	const hasSolana = nets.some((n) => n.startsWith(SOLANA_PREFIX));
	if (!hasBase && !hasSolana)
		warnings.push('advertises neither Base nor Solana — invisible to x402scan');

	// (4) listing-quality fields
	if (r.serviceName != null && !isPrintableAscii(r.serviceName, 32))
		warnings.push('serviceName not printable-ASCII ≤32 chars');
	if (r.tags != null) {
		if (!Array.isArray(r.tags) || r.tags.length > 5) warnings.push('tags must be an array of ≤5');
		else if (!r.tags.every((t) => isPrintableAscii(t, 32)))
			warnings.push('a tag is not printable-ASCII ≤32 chars');
	}
	if (r.iconUrl != null && !isAbsoluteHttps(r.iconUrl))
		warnings.push('iconUrl is not an absolute https URL');

	// (1) CDP strict validation — bazaar.info vs bazaar.schema
	const bazaar = r.extensions?.bazaar || r.bazaar;
	if (!bazaar) {
		errors.push('no bazaar extension — CDP/agentic.market will not catalog');
	} else {
		if (bazaar.discoverable !== true) warnings.push('bazaar.discoverable is not true');
		if (!bazaar.info) errors.push('bazaar.info missing');
		if (!bazaar.schema) {
			warnings.push('bazaar.schema missing — cannot self-validate (CDP may reject)');
		} else if (bazaar.info) {
			let validate;
			try {
				validate = ajv.compile(bazaar.schema);
			} catch (e) {
				errors.push(`bazaar.schema does not compile: ${e.message}`);
			}
			if (validate && !validate(bazaar.info)) {
				const detail = (validate.errors || [])
					.map((e) => `${e.instancePath || '/'} ${e.message}`)
					.join('; ');
				errors.push(`bazaar.info FAILS its own schema → CDP rejects: ${detail}`);
			}
		}
		if (!bazaar.info?.output?.example)
			warnings.push('no output.example — agentic.market result cards/ranking degraded');
		// (5) MCP rows also pass the SDK's protocol-level checks.
		if (bazaar.info?.input?.type === 'mcp') {
			const spec = validateDiscoveryExtensionSpec(bazaar);
			if (!spec.valid) errors.push(`MCP entry fails the x402 bazaar spec: ${(spec.errors || []).join('; ')}`);
		}
	}

	return { label: label(r), url: r.url, errors, warnings };
}

// (6) The per-tool 402s behind the Coinbase Wallet MCP listing.
function bazaarErrors(bazaar, toolName, where) {
	const errors = [];
	if (!bazaar?.info?.input) return [`${where}: no bazaar.info.input`];
	const input = bazaar.info.input;
	if (input.type !== 'mcp') errors.push(`${where}: bazaar input type is "${input.type}", expected "mcp"`);
	if (input.toolName !== toolName) errors.push(`${where}: bazaar toolName is "${input.toolName}", expected "${toolName}"`);
	if (!input.inputSchema || typeof input.inputSchema !== 'object') errors.push(`${where}: no inputSchema`);
	if (bazaar.discoverable !== true) errors.push(`${where}: bazaar.discoverable is not true`);
	const own = validateDiscoveryExtension(bazaar);
	if (!own.valid) errors.push(`${where}: info fails its own schema: ${(own.errors || []).join('; ')}`);
	const spec = validateDiscoveryExtensionSpec(bazaar);
	if (!spec.valid) errors.push(`${where}: fails the bazaar spec: ${(spec.errors || []).join('; ')}`);
	return errors;
}

async function postMcp(name, args) {
	const res = await fetch(`${base}${WALLET_MCP_ENDPOINT_PATH}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
	});
	const text = await res.text();
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		body = null;
	}
	return { status: res.status, header: res.headers.get('payment-required'), body };
}

async function checkWalletMcpTool(name) {
	const errors = [];
	const warnings = [];
	const label = `${WALLET_MCP_ENDPOINT_PATH} :: ${name} (402)`;
	const { status, header, body } = await postMcp(name, STUDIO_TOOL_EXAMPLES[name] || {});
	if (status !== 402) return { label, errors: [`unpaid tools/call answered ${status}, expected 402`], warnings };
	if (!body) return { label, errors: ['402 body is not JSON'], warnings };

	errors.push(...bazaarErrors(body.extensions?.bazaar, name, 'body'));
	if (!header) errors.push('no PAYMENT-REQUIRED header (CDP and Wallet MCP read the challenge from it)');
	else {
		try {
			const mirror = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
			errors.push(...bazaarErrors(mirror.extensions?.bazaar, name, 'header'));
		} catch {
			errors.push('PAYMENT-REQUIRED header is not base64 JSON');
		}
	}

	const accepts = Array.isArray(body.accepts) ? body.accepts : [];
	const baseIdx = accepts.findIndex(
		(a) => a.scheme === 'exact' && a.network === NETWORK_BASE && String(a.asset).toLowerCase() === BASE_USDC,
	);
	if (baseIdx < 0) errors.push('no `exact` accept on Base (eip155:8453) with Base USDC');
	else {
		const a = accepts[baseIdx];
		if (a.extra?.name !== 'USD Coin' || a.extra?.version !== '2')
			errors.push(`Base accept extra is ${JSON.stringify(a.extra)}, expected EIP-3009 domain name "USD Coin", version "2"`);
		for (const f of ['amount', 'payTo', 'maxTimeoutSeconds']) if (a[f] == null) errors.push(`Base accept missing ${f}`);
	}
	const solanaIdx = accepts.findIndex((a) => String(a.network || '').startsWith(SOLANA_PREFIX));
	if (solanaIdx < 0) warnings.push('no Solana accept (the platform default rail)');
	else if (baseIdx >= 0 && solanaIdx > baseIdx) errors.push('Solana accept no longer leads the Base accept');
	return { label, errors, warnings, base: baseIdx >= 0 ? accepts[baseIdx].amount : null };
}

async function checkWalletMcpFreeTool(name) {
	const label = `${WALLET_MCP_ENDPOINT_PATH} :: ${name} (free)`;
	const args = name === 'generation_status' ? { job_id: 'verify-x402-discovery-probe' } : {};
	const { status, body } = await postMcp(name, args);
	const errors = [];
	if (status !== 200) errors.push(`free tool answered ${status} with no credentials, expected 200`);
	else if (body?.jsonrpc !== '2.0') errors.push('free tool did not answer JSON-RPC');
	return { label, errors, warnings: [] };
}

async function checkWalletMcpListing() {
	const out = [];
	for (const name of WALLET_MCP_PAID_TOOLS) out.push(await checkWalletMcpTool(name));
	for (const name of WALLET_MCP_FREE_TOOLS) out.push(await checkWalletMcpFreeTool(name));
	return out;
}

async function loadCatalog() {
	if (filePath) {
		const { readFile } = await import('node:fs/promises');
		try {
			return { source: filePath, doc: JSON.parse(await readFile(filePath, 'utf8')) };
		} catch (err) {
			console.error(`failed to read ${filePath}: ${err.message}`);
			process.exit(2);
		}
	}
	const url = `${base}/.well-known/x402.json`;
	const res = await fetch(url);
	if (!res.ok) {
		console.error(`failed to fetch ${url}: HTTP ${res.status}`);
		process.exit(2);
	}
	return { source: url, doc: await res.json() };
}

async function main() {
	const { source: url, doc } = await loadCatalog();
	const resources = doc.resources || doc.items || [];
	const report = resources.map(checkResource);
	const walletMcp = catalogOnly ? [] : await checkWalletMcpListing();
	report.push(...walletMcp);

	const failing = report.filter((r) => r.errors.length);
	const warningOnly = report.filter((r) => !r.errors.length && r.warnings.length);
	const clean = report.filter((r) => !r.errors.length && !r.warnings.length);

	if (asJson) {
		console.log(JSON.stringify({ base, total: report.length, failing, warningOnly, walletMcp, report }, null, 2));
		process.exit(failing.length ? 1 : 0);
	}

	console.log(`x402 discovery check — ${url}`);
	console.log(`service: ${doc.service?.name || '?'}   resources: ${report.length}\n`);

	for (const r of failing) {
		console.log(`✗ ${r.label}`);
		for (const e of r.errors) console.log(`    ERROR  ${e}`);
		for (const w of r.warnings) console.log(`    warn   ${w}`);
	}
	for (const r of warningOnly) {
		console.log(`▲ ${r.label}`);
		for (const w of r.warnings) console.log(`    warn   ${w}`);
	}

	if (walletMcp.length) {
		console.log(`\nCoinbase Wallet MCP listing (${base}${WALLET_MCP_ENDPOINT_PATH}):`);
		for (const r of walletMcp) {
			const price = r.base ? `  exact on Base ${r.base} atomic USDC` : '';
			console.log(`  ${r.errors.length ? '✗' : '✓'} ${r.label}${price}`);
		}
	}

	console.log(`\n--- summary ---`);
	console.log(`  ✓ clean:        ${clean.length}`);
	console.log(`  ▲ warnings:     ${warningOnly.length}`);
	console.log(`  ✗ will be DROPPED by CDP/indexers: ${failing.length}`);

	// Aggregate the most common issues so the fix is obvious.
	const tally = {};
	for (const r of report) for (const e of r.errors) {
		const key = e.replace(/\(.*?\)/g, '(…)').replace(/→.*/, '→ …').slice(0, 60);
		tally[key] = (tally[key] || 0) + 1;
	}
	const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 8);
	if (top.length) {
		console.log(`\n  top errors:`);
		for (const [k, n] of top) console.log(`    ${String(n).padStart(3)}×  ${k}`);
	}

	process.exit(failing.length ? 1 : 0);
}

main().catch((err) => {
	console.error('fatal:', err.message);
	process.exit(2);
});
