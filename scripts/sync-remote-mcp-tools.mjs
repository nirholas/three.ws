#!/usr/bin/env node
// Refreshes (or checks) the committed catalogs of the hosted MCP servers the
// unified registry proxies (api/_mcpall/sources-3d.js REMOTE_MCP:
// motion.three.ws and 3d-toolkit.three.ws).
//
// /mcp and /mcp/3d list a proxied server's tools from its committed catalog
// (api/_mcpall/remote-catalogs/<id>.json), never from the live server, so an
// upstream that is slow or down cannot break tools/list. The cost is that the
// catalog can fall behind the upstream; this script is how it is kept level:
//
//   npm run sync:remote-mcp     fetch each live tools/list and rewrite the catalogs
//   npm run check:remote-mcp    exit 1 when a live server lists tools that differ
//                               from its catalog (needs network; not part of the
//                               offline release gate)
//
// After a sync, run `npm run build:plugin-tools` and `npm run build:mcp-catalog`
// so the plugin tables and public/tools.json pick up the change.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createRemoteMcp } from '../api/_mcpall/remote-mcp.js';
import { REMOTE_MCP } from '../api/_mcpall/sources-3d.js';

const COMMENT =
	'The upstream catalog this server proxies, committed so tools/list never waits on another origin. Written by npm run sync:remote-mcp; npm run check:remote-mcp compares it with the live server. Do not edit by hand.';

const fileFor = (id) => fileURLToPath(new URL(`../api/_mcpall/remote-catalogs/${id}.json`, import.meta.url));

/** A tool descriptor reduced to the fields the proxy publishes. */
export function catalogTool(t) {
	return {
		name: t.name,
		...(t.title ? { title: t.title } : {}),
		description: t.description || '',
		inputSchema: t.inputSchema,
		...(t.annotations ? { annotations: t.annotations } : {}),
	};
}

/** The catalog document for one remote, from its live tools/list. */
export function catalogDoc(remote, url, { tools, serverInfo }) {
	return {
		$comment: COMMENT,
		id: remote.id,
		endpoint: url,
		server: serverInfo ? { name: serverInfo.name, title: serverInfo.title, version: serverInfo.version } : null,
		tools: tools.map(catalogTool).sort((a, b) => a.name.localeCompare(b.name)),
	};
}

const toolsKey = (doc) => JSON.stringify([...doc.tools].map(catalogTool).sort((a, b) => a.name.localeCompare(b.name)));

async function main() {
	const check = process.argv.includes('--check');
	const drift = [];
	for (const remote of REMOTE_MCP) {
		const url = process.env[remote.urlEnv] || remote.defaultUrl;
		const client = createRemoteMcp({ label: remote.label, url: () => url, apiKey: () => process.env[remote.keyEnv] || '', timeoutMs: 30_000 });
		const live = catalogDoc(remote, url, await client.listTools());
		const file = fileFor(remote.id);
		const have = JSON.parse(readFileSync(file, 'utf8'));
		if (toolsKey(have) === toolsKey(live)) {
			console.log(`[remote-mcp] ${remote.id}: ${live.tools.length} tools, catalog up to date`);
			continue;
		}
		const was = new Set(have.tools.map((t) => t.name));
		const now = new Set(live.tools.map((t) => t.name));
		const added = [...now].filter((n) => !was.has(n));
		const removed = [...was].filter((n) => !now.has(n));
		const changed = live.tools.filter((t) => was.has(t.name) && JSON.stringify(catalogTool(t)) !== JSON.stringify(catalogTool(have.tools.find((h) => h.name === t.name)))).map((t) => t.name);
		const summary = `${remote.id}: added [${added.join(', ')}] removed [${removed.join(', ')}] changed [${changed.join(', ')}]`;
		if (check) {
			drift.push(summary);
			continue;
		}
		writeFileSync(file, `${JSON.stringify(live, null, '\t')}\n`);
		console.log(`[remote-mcp] wrote ${remote.id}: ${summary}`);
	}
	if (drift.length) {
		console.error(`[remote-mcp] the live servers differ from the committed catalogs:\n  ${drift.join('\n  ')}\nRun npm run sync:remote-mcp, then npm run build:plugin-tools and npm run build:mcp-catalog.`);
		process.exit(1);
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	main().then(
		() => process.exit(process.exitCode ?? 0),
		(err) => {
			console.error(`[remote-mcp] ${err?.message || err}`);
			process.exit(1);
		},
	);
}
