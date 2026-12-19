#!/usr/bin/env node
// Live check for headless Forge workflow runs (POST /api/workflows/<id>/run).
//
// Two modes:
//
//   Local (default): the real api/workflows.js handler, in this process, on a
//   throwaway database (scripts/lib/isolated-db.mjs), authenticated by a real
//   API key row. Every step call the run makes goes to the live deployment
//   (APP_ORIGIN, https://three.ws by default): the engine catalog the
//   preflight reads, and whatever endpoint each step calls. It saves the
//   graph given by --graph (default: Load 3D on the live sample fox, Preview,
//   Export as GLB, which spends no generation and no edit call), starts a
//   run, polls it to a final state, then HEADs every output link on the live
//   site. It also starts a run of a quad Remesh graph to show the live
//   catalog's preflight refusal in the page's words (triangle Repair and
//   simplify runs without the remesh worker; quads need it).
//
//   Remote: --base https://three.ws --workflow <id> with THREE_WS_API_KEY set
//   (a key with avatars:write for the account that saved it) drives the
//   deployed endpoints over HTTP the same way.
//
// USAGE
//   node scripts/workflow-run-live-check.mjs
//   node scripts/workflow-run-live-check.mjs --graph my-workflow.forge-workflow.json
//   THREE_WS_API_KEY=sk_live_... node scripts/workflow-run-live-check.mjs --base https://three.ws --workflow <id> [--inputs '{"p":{"text":"..."}}']

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

const arg = (name, fallback = null) => {
	const i = process.argv.indexOf(name);
	return i > -1 ? process.argv[i + 1] : fallback;
};
const POLL_LIMIT = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LIVE_GLB = 'https://three.ws/avatars/fox.glb';
const edge = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort } });
const DEFAULT_GRAPH = {
	kind: 'three.ws/forge-workflow',
	version: 1,
	name: 'Live check: fox to GLB',
	nodes: [
		{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: LIVE_GLB, name: 'Fox' } },
		{ id: 'view', type: 'preview', x: 260, y: 0, params: {} },
		{ id: 'out', type: 'export', x: 260, y: 140, params: { format: 'glb', filename: 'fox' } },
	],
	edges: [edge('e1', 'load', 'mesh', 'view', 'mesh'), edge('e2', 'load', 'mesh', 'out', 'mesh')],
};
const REMESH_GRAPH = {
	...DEFAULT_GRAPH,
	name: 'Live check: quad remesh refused',
	nodes: [DEFAULT_GRAPH.nodes[0], { id: 'rm', type: 'remesh', x: 260, y: 0, params: { mode: 'quad' } }, { ...DEFAULT_GRAPH.nodes[2], x: 520 }],
	edges: [edge('e1', 'load', 'mesh', 'rm', 'mesh'), edge('e2', 'rm', 'mesh', 'out', 'mesh')],
};

/** One call shape for both modes: (method, path, body) -> { status, json }. */
function remoteCaller(base, key) {
	return async (method, path, body) => {
		const res = await fetch(`${base.replace(/\/$/, '')}${path}`, {
			method,
			headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, json: await res.json().catch(() => null) };
	};
}

async function localCaller() {
	const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
	const { sql } = await useIsolatedDb();
	const { randomToken, sha256 } = await import('../api/_lib/crypto.js');
	const handler = (await import('../api/workflows.js')).default;
	const [user] = await sql`insert into users (email, display_name) values ('workflow-live-check@three.ws.invalid', 'Workflow live check') returning id`;
	const key = `sk_live_${randomToken(32)}`;
	await sql`insert into api_keys (user_id, name, prefix, token_hash, scope) values (${user.id}, 'workflow live check', ${key.slice(0, 14)}, ${await sha256(key)}, 'avatars:read avatars:write')`;

	// The vercel.json rows for the run routes, so local paths match production.
	const route = (path) => {
		let m = path.match(/^\/api\/workflows\/runs\/([^/?]+)\/cancel$/);
		if (m) return `/api/workflows?run=${m[1]}&action=cancel`;
		m = path.match(/^\/api\/workflows\/runs\/([^/?]+)$/);
		if (m) return `/api/workflows?run=${m[1]}`;
		m = path.match(/^\/api\/workflows\/([^/?]+)\/run$/);
		if (m) return `/api/workflows?id=${m[1]}&action=run`;
		return path;
	};
	const call = (method, path, body) =>
		new Promise((done, fail) => {
			const raw = body ? Buffer.from(JSON.stringify(body)) : null;
			const req = Readable.from(raw ? [raw] : []);
			const url = route(path);
			Object.assign(req, {
				method,
				url,
				query: Object.fromEntries(new URL(url, 'https://three.ws').searchParams),
				headers: { host: 'three.ws', 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1', authorization: `Bearer ${key}`, ...(raw ? { 'content-type': 'application/json', 'content-length': String(raw.length) } : {}) },
				socket: { remoteAddress: '127.0.0.1' },
				connection: { remoteAddress: '127.0.0.1' },
			});
			const headers = {};
			let text = '';
			const res = {
				statusCode: 200,
				headersSent: false,
				setHeader: (k, v) => void (headers[k.toLowerCase()] = v),
				getHeader: (k) => headers[k.toLowerCase()],
				removeHeader: (k) => void delete headers[k.toLowerCase()],
				writeHead(s) {
					this.statusCode = s;
					return this;
				},
				write: (c) => void (text += c),
				end(c) {
					if (c) text += c;
					let json = null;
					try {
						json = JSON.parse(text);
					} catch {
						json = null;
					}
					done({ status: this.statusCode, json });
				},
			};
			Promise.resolve(handler(req, res)).catch(fail);
		});
	return { call, userId: user.id };
}

async function runToEnd(call, workflowId, inputs) {
	const started = await call('POST', `/api/workflows/${workflowId}/run`, { inputs });
	console.log(`POST /api/workflows/${workflowId}/run -> ${started.status}`);
	if (started.status !== 202) {
		console.log(JSON.stringify(started.json, null, 2));
		return { view: null, started };
	}
	let view = started.json;
	console.log(`run_id ${view.run_id}: ${view.status}`);
	for (let i = 0; i < POLL_LIMIT && !['done', 'failed', 'cancelled'].includes(view.status); i++) {
		await sleep(Math.max(2, view.next_poll_seconds || 5) * 1000);
		const polled = await call('GET', `/api/workflows/runs/${view.run_id}`);
		if (polled.status !== 200) throw new Error(`poll answered ${polled.status}: ${JSON.stringify(polled.json)}`);
		view = polled.json;
		console.log(`  ${view.status}: ${view.steps.map((s) => `${s.label} ${s.state}`).join(', ')}`);
	}
	return { view, started };
}

async function headOk(url) {
	const res = await fetch(url, { method: 'HEAD', redirect: 'follow' }).catch(() => null);
	return { status: res?.status ?? 'network error', type: res?.headers.get('content-type') || '', bytes: res?.headers.get('content-length') || '' };
}

async function main() {
	const base = arg('--base');
	const inputs = arg('--inputs') ? JSON.parse(arg('--inputs')) : {};
	let call;
	let workflowId = arg('--workflow');
	const problems = [];

	if (base) {
		const key = process.env.THREE_WS_API_KEY;
		if (!key || !workflowId) {
			console.error('Remote mode needs --workflow <id> and THREE_WS_API_KEY (avatars:write) for the account that saved it.');
			return 1;
		}
		call = remoteCaller(base, key);
		console.log(`remote: ${base}`);
	} else {
		({ call } = await localCaller());
		const graph = arg('--graph') ? JSON.parse(readFileSync(arg('--graph'), 'utf8')) : DEFAULT_GRAPH;
		const saved = await call('POST', '/api/workflows', { graph, name: graph.name });
		if (saved.status !== 201) throw new Error(`save answered ${saved.status}: ${JSON.stringify(saved.json)}`);
		workflowId = saved.json.workflow.id;
		console.log(`local handler, throwaway database; step calls go to ${process.env.APP_ORIGIN || 'https://three.ws'}`);
		console.log(`saved "${graph.name}" as workflow ${workflowId}`);
	}

	const { view } = await runToEnd(call, workflowId, inputs);
	if (!view) problems.push('the run did not start');
	else {
		console.log(`final: ${view.status}`);
		if (view.status !== 'done') problems.push(`run ended ${view.status}: ${view.steps.filter((s) => s.error).map((s) => `${s.label}: ${s.error.message}`).join('; ')}`);
		for (const o of view.outputs || []) {
			const head = await headOk(o.url);
			console.log(`output ${o.label} (${o.kind}): ${o.url} -> HEAD ${head.status} ${head.type} ${head.bytes}`);
			if (head.status !== 200) problems.push(`output ${o.url} answered ${head.status}`);
		}
		if (!view.outputs?.length) problems.push('the run produced no output link');
	}

	if (!base) {
		const refusedSave = await call('POST', '/api/workflows', { graph: REMESH_GRAPH, name: REMESH_GRAPH.name });
		const refused = await call('POST', `/api/workflows/${refusedSave.json.workflow.id}/run`, {});
		console.log(`Quad Remesh graph against the live catalog: ${refused.status} ${refused.json?.error}`);
		for (const i of refused.json?.issues || []) console.log(`  - ${i.message}`);
		const remeshLive = await fetch(`${process.env.APP_ORIGIN || 'https://three.ws'}/api/forge?catalog=1`).then((r) => r.json()).then((c) => c.tools?.remesh?.available).catch(() => null);
		if (remeshLive === false && refused.status !== 422) problems.push(`expected a 422 preflight refusal while remesh is unavailable, got ${refused.status}`);
	}

	if (problems.length) {
		console.error('FAILED:');
		for (const p of problems) console.error(`  - ${p}`);
		return 1;
	}
	console.log('PASSED');
	return 0;
}

main()
	.then((code) => process.exit(code))
	.catch((err) => {
		console.error(err?.stack || String(err));
		process.exit(1);
	});
