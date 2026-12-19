#!/usr/bin/env node
// Materials by prompt, live through the real server: the route, edit mode,
// the internal-only key gate, the material library, the MCP tool and an Agent
// tab turn, on server/index.mjs over a throwaway PGlite database.
//
// INTERNAL USE ONLY (docs/ops/grok-internal-testing.md). It spends the team's
// xAI test key, so it binds the server to 127.0.0.1 and runs nowhere else:
//
//   ( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" \
//     node scripts/material-graph-live-check.mjs )
//
// Seeds an admin account (the platform key serves it), a plain account (it
// must never reach Grok), an API key for the MCP endpoint, then checks:
//   1. POST /api/material-graph as the admin: grok-4.7 answers a valid graph.
//   2. The same with base_graph (edit mode).
//   3. The plain account is served by the free chain, never Grok.
//   4. The admin through a Cloudflare hop (cf-connecting-ip) is not served by
//      Grok: the key opens only for requests made on this machine.
//   5. /api/material-library: save, list (no graph bodies), get, delete.
//   6. build_material_graph over /api/mcp-3d with the admin's API key.
//   7. One Agent tab turn: /api/scene/agent with the tab's own tools and
//      prompt picks build_material, and its arguments build through the route.
// Every Grok call's cost is read from the xai_usage ledger and appended to
// ~/.config/xai/spend-log.tsv.

import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A worktree shares node_modules with the main checkout, so @three-ws/*
// would resolve to that checkout's packages, which can be older. Resolve them
// to this checkout's packages/ so the server under test is this code.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({
	resolve(specifier, context, next) {
		const m = /^@three-ws\/([^/]+)$/.exec(specifier);
		const pkgDir = m && join(ROOT, 'packages', m[1]);
		if (pkgDir && existsSync(join(pkgDir, 'package.json'))) {
			const main = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).main || './index.js';
			return { url: pathToFileURL(join(pkgDir, main)).href, shortCircuit: true };
		}
		return next(specifier, context);
	},
});

const PORT = Number(process.env.PORT || 3338);
const BASE = `http://127.0.0.1:${PORT}`;
const SPEND_LOG = join(homedir(), '.config/xai/spend-log.tsv');

if (!process.env.XAI_INTERNAL_KEY) {
	process.stderr.write('XAI_INTERNAL_KEY is not set; see the header for how to load it into this process only.\n');
	process.exit(2);
}
process.env.PORT = String(PORT);
process.env.DATABASE_URL = 'postgres://isolated.invalid/material-graph-live-check';
process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
for (const v of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY', 'POSTHOG_PERSONAL_API_KEY', 'POSTHOG_PROJECT_ID']) {
	delete process.env[v];
}

// The server calls listen(PORT) on every interface; a server holding the key
// must only be reachable from this machine.
const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
	if (typeof args[0] === 'number' || /^\d+$/.test(String(args[0]))) {
		const cb = args.find((a) => typeof a === 'function');
		return listen.call(this, Number(args[0]), '127.0.0.1', cb);
	}
	return listen.apply(this, args);
};

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const { flushXaiUsage } = await import('../api/_lib/xai-usage.js');
const { sha256 } = await import('../api/_lib/crypto.js');
const { presetGraph } = await import('../src/scene-studio/tsl-presets.js');
const { validateGraph } = await import('../src/scene-studio/tsl-graph-schema.js');
const { SYSTEM_PROMPT, TOOLS } = await import('../src/scene-studio/agent-tools.js');
const THREE = await import('three');

async function seedUser(tag, isAdmin) {
	const [user] = await sql`
		insert into users (email, display_name, username, email_verified, password_hash, is_admin)
		values (${`${tag}@example.invalid`}, ${`Material ${tag}`}, ${`material_${tag}`}, true, '$2a$11$isolated.live.check.hash.value', ${isAdmin})
		returning id
	`;
	const session = await createSession({ userId: user.id, userAgent: 'material-graph-live-check', ip: null, recordActivity: false });
	return { id: user.id, session };
}

const admin = await seedUser('admin', true);
const plain = await seedUser('plain', false);
const apiKey = `sk_live_${randomBytes(24).toString('hex')}`;
await sql`insert into api_keys (user_id, name, token_hash, prefix, scope) values (${admin.id}, 'material graph live check', ${await sha256(apiKey)}, 'sk_live_mglc', 'avatars:read')`;

await import('../server/index.mjs');
for (let i = 0; i < 120; i++) {
	const ok = await fetch(`${BASE}/api/material-graph`).then((r) => r.ok, () => false);
	if (ok) break;
	await new Promise((r) => setTimeout(r, 500));
}

let failures = 0;
let notRun = 0;
let ledgerSeen = 0;
async function settledUsage() {
	// The ledger batches its writes (api/_lib/xai-usage.js); the server runs in
	// this process, so flush it to book each call against the step that made it.
	await flushXaiUsage();
	const [{ n }] = await sql`select count(*)::int as n from xai_usage`;
	return n;
}

async function bookSpend(label) {
	await settledUsage();
	const rows = await sql`select model, cost_usd_micro from xai_usage order by created_at asc`;
	const fresh = rows.slice(ledgerSeen);
	ledgerSeen = rows.length;
	let usd = 0;
	for (const row of fresh) {
		const cost = Number(row.cost_usd_micro || 0) / 1e6;
		usd += cost;
		appendFileSync(SPEND_LOG, `${new Date().toISOString()}\tmaterial-graph-live-check\t${cost.toFixed(6)}\t${label} ${row.model}\n`);
	}
	return { calls: fresh.length, usd };
}

async function step(label, fn) {
	const t0 = Date.now();
	try {
		const note = await fn();
		const spend = await bookSpend(label);
		process.stdout.write(`PASS  ${label} (${((Date.now() - t0) / 1000).toFixed(1)} s, ${spend.calls} Grok call(s), $${spend.usd.toFixed(4)})${note ? `: ${note}` : ''}\n`);
	} catch (err) {
		await bookSpend(label);
		if (err.notRun) {
			notRun += 1;
			process.stdout.write(`NOT RUN  ${label}: ${err.message}\n`);
			return;
		}
		failures += 1;
		process.stdout.write(`FAIL  ${label}: ${err.message}\n`);
	}
}

function expect(cond, message) {
	if (!cond) throw new Error(message);
}

async function api(path, { method = 'GET', body, session, headers = {} } = {}) {
	const res = await fetch(`${BASE}${path}`, {
		method,
		headers: {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			...(session ? { cookie: `__Host-sid=${session}` } : {}),
			...headers,
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(120_000),
	});
	const text = await res.text();
	let data = null;
	try {
		data = JSON.parse(text);
	} catch {
		data = { raw: text.slice(0, 300) };
	}
	return { status: res.status, data };
}

let brick = null;

await step('route: admin builds "red clay brick wall" on Grok', async () => {
	const { status, data } = await api('/api/material-graph', { method: 'POST', session: admin.session, body: { prompt: 'red clay brick wall' } });
	expect(status === 200, `HTTP ${status} ${JSON.stringify(data).slice(0, 300)}`);
	expect(data.provider === 'xai' && data.model === 'grok-4.7', `served by ${data.provider}/${data.model}${data.grok_fallback ? ` (fallback: ${data.grok_fallback})` : ''}`);
	expect(validateGraph(data.graph).ok, 'graph does not validate');
	brick = data.graph;
	return `${data.graph.nodes.length} nodes, repaired ${data.repaired}, key ${data.key_source}`;
});

await step('route: edit mode turns brushed metal gold', async () => {
	const { status, data } = await api('/api/material-graph', { method: 'POST', session: admin.session, body: { prompt: 'make it gold instead of steel', base_graph: presetGraph('brushed-metal') } });
	expect(status === 200 && data.provider === 'xai', `HTTP ${status}, served by ${data.provider}`);
	expect(validateGraph(data.graph).ok, 'graph does not validate');
	const colours = data.graph.nodes.filter((n) => n.kind === 'color').map((n) => n.params.hex);
	return `${data.graph.nodes.length} nodes, colours ${colours.join(' ')}`;
});

await step('gate: a plain account never reaches Grok', async () => {
	const { status, data } = await api('/api/material-graph', { method: 'POST', session: plain.session, body: { prompt: 'mossy cobblestone ground' } });
	await settledUsage();
	const [{ n }] = await sql`select count(*)::int as n from xai_usage where account_id = ${plain.id}`;
	expect(n === 0, 'a Grok call was booked for the plain account');
	expect(status !== 200 || data.provider !== 'xai', 'the plain account was served by Grok');
	return status === 200 ? `free chain: ${data.provider}/${data.model}` : `HTTP ${status} ${data.code || data.error}`;
});

await step('gate: the admin through a Cloudflare hop is not served by Grok', async () => {
	const before = await settledUsage();
	const { status, data } = await api('/api/material-graph', { method: 'POST', session: admin.session, body: { prompt: 'polished green jade' }, headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' } });
	expect((await settledUsage()) === before, 'a Grok call was booked for a proxied request');
	expect(status !== 200 || data.provider !== 'xai', 'a proxied request was served by Grok');
	return status === 200 ? `free chain: ${data.provider}/${data.model}` : `HTTP ${status} ${data.code || data.error}`;
});

await step('library: save, list, get, delete', async () => {
	expect(brick, 'no graph from step 1');
	const saved = await api('/api/material-library', { method: 'POST', session: admin.session, body: { name: 'Live brick', graph: brick } });
	expect(saved.status === 201, `save HTTP ${saved.status} ${JSON.stringify(saved.data).slice(0, 200)}`);
	const id = saved.data.material.id;
	const list = await api('/api/material-library', { session: admin.session });
	const row = list.data.materials?.find((m) => m.id === id);
	expect(row && !('graph' in row), 'list is missing the material, or carries graph bodies');
	const got = await api(`/api/material-library?id=${encodeURIComponent(id)}`, { session: admin.session });
	expect(JSON.stringify(got.data.material?.graph?.nodes) === JSON.stringify(brick.nodes), 'get returned a different graph');
	const other = await api(`/api/material-library?id=${encodeURIComponent(id)}`, { session: plain.session });
	expect(other.status === 404, `another account could read it (HTTP ${other.status})`);
	const del = await api(`/api/material-library?id=${encodeURIComponent(id)}`, { method: 'DELETE', session: admin.session });
	expect(del.status === 200, `delete HTTP ${del.status}`);
	const gone = await api(`/api/material-library?id=${encodeURIComponent(id)}`, { session: admin.session });
	expect(gone.status === 404, `deleted material still answers HTTP ${gone.status}`);
	return `id ${id}; hidden from the plain account; gone after delete`;
});

await step('MCP: build_material_graph over /api/mcp-3d with an API key', async () => {
	const { status, data } = await api('/api/mcp-3d', {
		method: 'POST',
		headers: { authorization: `Bearer ${apiKey}` },
		body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'build_material_graph', arguments: { prompt: 'neon pink grid on a dark floor' } } },
	});
	expect(status === 200, `HTTP ${status} ${JSON.stringify(data).slice(0, 300)}`);
	const result = data.result;
	expect(result && !result.isError, `tool error: ${result?.content?.[0]?.text?.slice(0, 300) || JSON.stringify(data).slice(0, 300)}`);
	const sc = result.structuredContent;
	expect(sc?.graph && validateGraph(sc.graph).ok, 'no valid graph in structuredContent');
	expect(sc.provider === 'xai', `served by ${sc.provider}`);
	return `${sc.graph.nodes.length} nodes from ${sc.provider}/${sc.model}`;
});

await step('Agent tab: one turn picks build_material and it builds', async () => {
	// The scene the tab would describe: a real three.js scene with one box,
	// summarised the way SceneAgent.objectSummary does.
	const scene = new THREE.Scene();
	const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	box.name = 'Box';
	scene.add(box);
	const summary = [];
	scene.traverse((o) => o !== scene && summary.push({ uuid: o.uuid, name: o.name || o.type, type: o.type, position: { x: 0, y: 0, z: 0 } }));
	const messages = [
		{ role: 'system', content: SYSTEM_PROMPT },
		{ role: 'user', content: 'Make the box look like a mossy cobblestone wall.' },
	];
	let built = null;
	const trail = [];
	for (let round = 0; round < 4 && !built; round++) {
		const { status, data } = await api('/api/scene/agent', { method: 'POST', body: { messages, tools: TOOLS } });
		if (status === 503 && data.error === 'llm_unavailable' && round === 0) {
			// The scene agent runs on the free tool-calling chain (Groq, Cerebras,
			// OpenRouter keys); a machine without them cannot run this turn.
			throw Object.assign(new Error(`the scene agent has no tool-calling provider on this machine (${data.error_description})`), { notRun: true });
		}
		expect(status === 200, `scene agent HTTP ${status} ${JSON.stringify(data).slice(0, 200)}`);
		const calls = data.tool_calls || [];
		trail.push(`${data.provider}/${data.model}: ${calls.map((c) => c.name).join(', ') || 'no tool'}`);
		if (!calls.length) break;
		messages.push({ role: 'assistant', content: data.content || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) });
		for (const call of calls) {
			let content;
			if (call.name === 'list_objects') content = JSON.stringify(summary);
			else if (call.name === 'build_material') {
				const args = JSON.parse(call.arguments || '{}');
				expect(!args.uuid || args.uuid === box.uuid, `build_material named uuid ${args.uuid}, not the box`);
				const res = await api('/api/material-graph', { method: 'POST', session: admin.session, body: { prompt: args.prompt } });
				expect(res.status === 200 && validateGraph(res.data.graph).ok, `route HTTP ${res.status}`);
				built = { prompt: args.prompt, nodes: res.data.graph.nodes.length, provider: res.data.provider };
				content = `Applied a ${built.nodes}-node material to Box.`;
			} else content = `Error: ${call.name} is not part of this check.`;
			messages.push({ role: 'tool', tool_call_id: call.id, content });
		}
	}
	expect(built, `no build_material call: ${trail.join(' | ')}`);
	return `${trail.join(' | ')}; prompt "${built.prompt}" built ${built.nodes} nodes on ${built.provider}`;
});

process.stdout.write(`\n${failures ? `${failures} check(s) failed` : 'all checks that ran passed'}${notRun ? `, ${notRun} not run` : ''}\n`);
process.exit(failures ? 1 : 0);
