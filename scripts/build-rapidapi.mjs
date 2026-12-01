#!/usr/bin/env node
/**
 * Build the RapidAPI Hub import files for the two free three.ws APIs into
 * distributions/rapidapi/.
 *
 *   node scripts/build-rapidapi.mjs            write the OpenAPI files
 *   node scripts/build-rapidapi.mjs --check    fail when the committed files are stale
 *   node scripts/build-rapidapi.mjs --probe    write, then call every keyless operation
 *                                              against production with its example
 *                                              values and fail on any non-2xx
 *
 * The documents are projected from the same catalogs that serve
 * /api/3d/openapi.json and /api/crypto/openapi.json, so the Hub listing cannot
 * drift from the live API. RapidAPI Studio's importer documents OpenAPI 3.0.x,
 * so the 3.1 catalog output is converted (type arrays to `nullable`, numeric
 * exclusive bounds to the boolean form, `const` to `enum`, schema `examples`
 * to `example`). RapidAPI's own listing fields ride in `info.x-*`
 * (docs.rapidapi.com/docs/adding-and-updating-openapi-documents).
 *
 * Example values in a Hub listing become the playground's prefilled inputs, so
 * every on-chain address example is rewritten to the $THREE mint unless it is
 * clearly synthetic. The probe proves each prefilled call answers 200.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog as load3d } from '../api/_lib/3d-catalog/index.js';
import { buildOpenApiDoc as build3d } from '../api/_lib/3d-catalog/openapi.js';
import { loadCatalog as loadCrypto } from '../api/_lib/crypto-catalog/index.js';
import { buildOpenApiDoc as buildCrypto } from '../api/_lib/crypto-catalog/openapi.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'distributions/rapidapi');
const ORIGIN = 'https://three.ws';
const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const LOGO = `${ORIGIN}/brand/three-ws-app-icon-512.png`;
const TERMS = `${ORIGIN}/legal/tos`;
const KEY_PAGE = `${ORIGIN}/dashboard/api`;

const check = process.argv.includes('--check');
const probe = process.argv.includes('--probe');

// ---------------------------------------------------------------------------
// OpenAPI 3.1 -> 3.0.3
// ---------------------------------------------------------------------------

/** Convert one schema-bearing tree in place. `inProps` marks a `properties`
 * map, whose keys are field names, never JSON Schema keywords. */
function toOas30(node, inProps = false) {
	if (Array.isArray(node)) {
		for (const item of node) toOas30(item);
		return node;
	}
	if (!node || typeof node !== 'object') return node;
	if (inProps) {
		for (const v of Object.values(node)) toOas30(v);
		return node;
	}

	delete node.$schema;

	if (Array.isArray(node.type)) {
		const nonNull = node.type.filter((t) => t !== 'null');
		const nullable = nonNull.length !== node.type.length;
		delete node.type;
		if (nonNull.length === 1) node.type = nonNull[0];
		else if (nonNull.length > 1) node.oneOf = nonNull.map((t) => ({ type: t }));
		if (nullable) node.nullable = true;
	} else if (node.type === 'null') {
		delete node.type;
		node.nullable = true;
	}
	for (const [bound, plain] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) {
		if (typeof node[bound] === 'number') {
			node[plain] = node[bound];
			node[bound] = true;
		}
	}
	if ('const' in node && !Array.isArray(node.enum)) {
		node.enum = [node.const];
		delete node.const;
	}
	if (Array.isArray(node.examples)) {
		if (node.example === undefined && node.examples.length) node.example = node.examples[0];
		delete node.examples;
	}

	for (const [k, v] of Object.entries(node)) toOas30(v, k === 'properties');
	return node;
}

// ---------------------------------------------------------------------------
// Example hygiene
// ---------------------------------------------------------------------------

const BASE58_ADDR = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
function isAllowedAddress(a) {
	return a === THREE_MINT || /^1{32}$/.test(a) || /synthetic|example|^Abc/i.test(a);
}
/** Rewrite every non-synthetic Solana address in string values to $THREE. */
function scrubAddresses(node) {
	if (typeof node === 'string') {
		return node.replace(BASE58_ADDR, (a) => (isAllowedAddress(a) ? a : THREE_MINT));
	}
	if (Array.isArray(node)) return node.map(scrubAddresses);
	if (node && typeof node === 'object') {
		for (const k of Object.keys(node)) node[k] = scrubAddresses(node[k]);
	}
	return node;
}

// ---------------------------------------------------------------------------
// Playground examples
// ---------------------------------------------------------------------------

/** The example call a catalog entry documents, as a parsed URL, or null.
 * Entries spell it as a bare URL string or as `{ request: "GET /path?..." }`. */
function exampleUrl(entry) {
	const ex = entry.example;
	const raw = typeof ex === 'string' ? ex : typeof ex?.request === 'string' ? ex.request : null;
	if (!raw) return null;
	const m = raw.match(/(?:^|\s)(\/[^\s{]*)/);
	return m ? new URL(m[1], ORIGIN) : null;
}

/** Fill every parameter and JSON body the Hub playground would otherwise show
 * empty, from the example the catalog entry already documents. */
function applyExamples(doc, entries) {
	for (const entry of entries) {
		const item = doc.paths[entry.path];
		if (!item) continue;
		const url = exampleUrl(entry);
		const exampleObj = entry.example && typeof entry.example === 'object' ? entry.example : {};
		for (const op of Object.values(item)) {
			for (const p of op.parameters || []) {
				if (p.in !== 'query' || exampleOf(p) !== undefined) continue;
				const fromUrl = url?.searchParams.get(p.name);
				const fromObj = typeof exampleObj[p.name] === 'string' ? exampleObj[p.name] : undefined;
				if (fromUrl ?? fromObj) p.example = fromUrl ?? fromObj;
			}
			const body = exampleObj.request?.body;
			const media = op.requestBody?.content?.['application/json'];
			if (body && media && media.example === undefined) media.example = body;
		}
	}
}

// ---------------------------------------------------------------------------
// Listing copy
// ---------------------------------------------------------------------------

const LONG_3D = `Generate real, textured 3D models (GLB) from a text prompt, and inspect, diff or print-prepare any glTF/GLB file. Built for AI agents and developers who need 3D assets in code.

## What you can do

- **Text to 3D**: \`POST /api/3d/generate\` with a prompt returns a GLB URL, a browser viewer link and an AR link. Long jobs return a job token; poll \`GET /api/3d/generate?job=<token>\` every \`retryAfter\` seconds.
- **Inspect and validate**: \`/api/3d/inspect\` runs the Khronos glTF validator and reports meshes, materials, textures, triangle counts and file size.
- **Diff**: \`/api/3d/diff\` compares two models and reports what changed.
- **Print prep**: \`/api/print/quote\` checks printability; \`/api/print/prepare\` repairs a mesh and exports STL, 3MF or GLB.

## Quick start

1. Subscribe to the free BASIC plan.
2. Inspecting, diffing and print prep need nothing else.
3. Generating a model needs a free three.ws API key. Make one at ${KEY_PAGE} and send it as \`Authorization: Bearer <your key>\`.

Through RapidAPI, copy a ready snippet from the Code Snippets panel and add the \`Authorization\` header. The same API also answers directly at ${ORIGIN} with no RapidAPI account:

\`\`\`bash
curl -X POST "${ORIGIN}/api/3d/generate" \\
  -H "Authorization: Bearer <your three.ws key>" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"a small ceramic robot figurine"}'
\`\`\`

Full docs: ${ORIGIN}/docs/3d-api`;

const LONG_CRYPTO = `Free, keyless Solana crypto data for AI agents and trading tools: token snapshots, holder concentration, rug and security signals, bonding-curve status, whale buys, wallet portfolios, funding graphs, trending tokens and live pump.fun launches, all from one origin.

## What you can do

- **Token research**: \`/api/crypto/token\`, \`/api/crypto/holders\`, \`/api/crypto/security\`, \`/api/crypto/due-diligence\`.
- **Launch tracking**: \`/api/crypto/launches\` (live pump.fun launches), \`/api/crypto/bonding\` (graduation status), \`/api/crypto/whales\` (large buys).
- **Wallet intelligence**: \`/api/crypto/wallet\`, \`/api/crypto/portfolio\`, \`/api/crypto/funding-graph\`, \`/api/crypto/linkage\`, \`/api/crypto/airdrops\`.
- **Discovery**: \`/api/crypto/trending\`, \`/api/crypto/symbol\` (ticker availability).

## Quick start

Subscribe to the free BASIC plan and call any endpoint. No three.ws account or key is needed.

Through RapidAPI, copy a ready snippet from the Code Snippets panel. The same API also answers directly at ${ORIGIN} with no RapidAPI account:

\`\`\`bash
curl "${ORIGIN}/api/crypto/token?address=${THREE_MINT}"
\`\`\`

Full docs: ${ORIGIN}/docs/crypto-api`;

function listingInfo(info, { category, description, long, docs }) {
	return {
		title: info.title,
		version: info.version,
		description,
		termsOfService: TERMS,
		contact: { name: 'three.ws', url: ORIGIN, email: 'support@three.ws' },
		license: { name: 'Free to use', url: docs },
		'x-category': category,
		'x-long-description': long,
		'x-website': ORIGIN,
		'x-thumbnail': LOGO,
		'x-public': false,
	};
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

const AUTH_HEADER = {
	name: 'Authorization',
	in: 'header',
	required: true,
	description: `Your free three.ws API key as a Bearer token. Make one at ${KEY_PAGE}.`,
	schema: { type: 'string' },
	example: 'Bearer sk_live_your_three_ws_key',
};

async function build3dDoc() {
	const entries = await load3d();
	const doc = build3d(entries, { origin: ORIGIN, version: '1.0.0' });
	applyExamples(doc, entries);
	const gen = doc.paths['/api/3d/generate'];
	if (!gen?.post) throw new Error('3d catalog no longer has POST /api/3d/generate');

	gen.post.parameters = [...(gen.post.parameters || []), AUTH_HEADER];
	// The poll half of submit-then-poll lives on the same route but is not a
	// catalog entry. Without it a Hub consumer gets a job token and no way to
	// redeem it inside RapidAPI.
	gen.get = {
		operationId: 'generate_poll',
		summary: 'Text → 3D: poll a generation job',
		description:
			'Poll a job token returned by POST /api/3d/generate. Answers status "pending" with a retryAfter hint (seconds) until the model is ready, then status "done" with glbUrl, viewerUrl and arUrl. Polling needs no key.',
		tags: ['3d'],
		parameters: [
			{ name: 'job', in: 'query', required: true, description: 'The `job` token from the POST response.', schema: { type: 'string' } },
			{ name: 'title', in: 'query', required: false, description: 'Optional label for the viewer and AR pages, usually the prompt.', schema: { type: 'string' } },
		],
		responses: {
			200: gen.post.responses[200],
			400: { description: 'Missing or malformed job token.' },
			429: { description: 'Polling too fast. Wait for the `Retry-After` header.' },
			502: { description: 'The generation backend failed.' },
			503: { description: 'No 3D lane is configured on this deployment.' },
		},
	};

	doc.info = listingInfo(doc.info, {
		category: 'Artificial Intelligence/Machine Learning',
		description:
			'Text to 3D model (GLB) generation plus glTF/GLB inspection, validation, diffing and 3D-print prep. Free.',
		long: LONG_3D,
		docs: `${ORIGIN}/docs/3d-api`,
	});
	doc.servers = [{ url: ORIGIN }];
	return finish(doc);
}

async function buildCryptoDoc() {
	const entries = await loadCrypto();
	const doc = buildCrypto(entries, { origin: ORIGIN, version: '1.0.0' });
	applyExamples(doc, entries);
	doc.info = listingInfo(doc.info, {
		category: 'Finance',
		description:
			'Free, keyless Solana token and wallet data: holders, rug signals, whale buys, portfolios, trending and live launches.',
		long: LONG_CRYPTO,
		docs: `${ORIGIN}/docs/crypto-api`,
	});
	doc.servers = [{ url: ORIGIN }];
	return finish(doc);
}

/**
 * The catalog copy uses em-dashes and en-dashes, which this repo bans in
 * committed files. A spaced em-dash becomes a colon ("Rate limited: retry
 * after..."); an en-dash range becomes a hyphen ("0-100").
 */
function plainDashes(node) {
	if (typeof node === 'string') {
		return node.replace(/\s*\u2014\s*/g, ': ').replace(/\u2013/g, '-');
	}
	if (Array.isArray(node)) return node.map(plainDashes);
	if (node && typeof node === 'object') {
		for (const k of Object.keys(node)) node[k] = plainDashes(node[k]);
	}
	return node;
}

function finish(doc) {
	doc.openapi = '3.0.3';
	toOas30(doc.paths);
	if (doc.components) toOas30(doc.components);
	scrubAddresses(doc.paths);
	plainDashes(doc);
	return doc;
}

// ---------------------------------------------------------------------------
// Probe: every keyless operation, called with its example values
// ---------------------------------------------------------------------------

function exampleOf(p) {
	return p.example ?? p.schema?.example ?? p.schema?.default ?? p.schema?.enum?.[0];
}

async function probeDoc(name, doc) {
	const failures = [];
	for (const [path, item] of Object.entries(doc.paths)) {
		for (const [verb, op] of Object.entries(item)) {
			if (verb !== 'get') continue;
			const params = op.parameters || [];
			if (params.some((p) => p.in === 'header' && p.required)) continue;
			const required = params.filter((p) => p.required && p.in === 'query');
			if (required.some((p) => exampleOf(p) === undefined)) {
				// A required input with no example cannot be prefilled in the Hub
				// playground; the poll endpoint needs a live job token by design.
				if (op.operationId !== 'generate_poll') failures.push(`${name} GET ${path}: required param without example`);
				continue;
			}
			const qs = new URLSearchParams();
			for (const p of params) {
				const v = exampleOf(p);
				if (p.in === 'query' && v !== undefined) qs.set(p.name, Array.isArray(v) ? v.join(',') : String(v));
			}
			const url = `${ORIGIN}${path}${qs.size ? `?${qs}` : ''}`;
			// RapidAPI's gateway answers 504 after 180 s, so that is the real budget.
			const res = await fetch(url, { signal: AbortSignal.timeout(170_000) }).catch((e) => ({ status: 0, statusText: e.message }));
			const ok = res.status >= 200 && res.status < 300;
			console.log(`${ok ? 'ok  ' : 'FAIL'} ${res.status} GET ${url}`);
			if (!ok) failures.push(`${name} GET ${path}: ${res.status} ${res.statusText}`);
		}
	}
	return failures;
}

// ---------------------------------------------------------------------------

const docs = {
	'three-ws-3d.openapi.json': await build3dDoc(),
	'three-ws-crypto.openapi.json': await buildCryptoDoc(),
};

let stale = 0;
for (const [file, doc] of Object.entries(docs)) {
	const body = `${JSON.stringify(doc, null, '\t')}\n`;
	const dest = join(outDir, file);
	if (check) {
		const current = existsSync(dest) ? readFileSync(dest, 'utf8') : '';
		if (current !== body) {
			console.error(`stale: distributions/rapidapi/${file} (run npm run build:rapidapi)`);
			stale++;
		}
		continue;
	}
	mkdirSync(outDir, { recursive: true });
	writeFileSync(dest, body);
	const ops = Object.values(doc.paths).reduce((n, item) => n + Object.keys(item).length, 0);
	console.log(`wrote distributions/rapidapi/${file} (${ops} operations, OpenAPI ${doc.openapi})`);
}
if (stale) process.exit(1);
if (check) console.log('distributions/rapidapi is up to date');

if (probe) {
	const failures = [
		...(await probeDoc('3d', docs['three-ws-3d.openapi.json'])),
		...(await probeDoc('crypto', docs['three-ws-crypto.openapi.json'])),
	];
	if (failures.length) {
		console.error(`\n${failures.length} probe failure(s):\n${failures.join('\n')}`);
		process.exit(1);
	}
	console.log('\nevery prefilled keyless GET answered 2xx');
}
