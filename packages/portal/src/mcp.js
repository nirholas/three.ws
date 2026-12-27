#!/usr/bin/env node
// Portal MCP: let an agent walk a website.
//
// An agent that fetches a page gets a wall of text. This server gives it the
// page's SHAPE instead: how many districts it has, which sections are the tall
// ones, where the doors lead, and a link a human can walk. That turns "read
// this site" into something an agent can summarize spatially and hand back as a
// place, which is the whole point of three.ws.
//
// Tools
//   walk_site    build the world for a URL and return its structure + links
//   site_shape   the layout only (no links, no images): a cheap structural read
//
// Run it standalone:
//   npx -y @three-ws/portal-mcp        (or: node packages/portal/src/mcp.js)
//
// Wire it into Claude Code:
//   claude mcp add portal -- npx -y @three-ws/portal portal-mcp
//
// No key, no account. It reads the public three.ws Portal API; point it
// somewhere else with PORTAL_API=https://your-host/api/portal.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PORTAL_API, PORTAL_PAGE } from './index.js';
import { PORTAL_TOOLS } from './tools.js';

export { PORTAL_TOOLS };

const endpoint = process.env.PORTAL_API || PORTAL_API;
const page = process.env.PORTAL_PAGE || PORTAL_PAGE;

export function createServer() {
	const server = new McpServer({ name: 'three-ws-portal', version: '0.1.1' });
	for (const tool of PORTAL_TOOLS) {
		server.registerTool(
			tool.name,
			{ title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations },
			(args) => tool.run(args, { endpoint, page }),
		);
	}
	return server;
}

async function main() {
	const server = createServer();
	await server.connect(new StdioServerTransport());
}

// Only run when executed directly, so importing this module in a test or in a
// host that mounts the server itself does not open stdio.
const invokedDirectly = (() => {
	try {
		return import.meta.url === pathToFileURL(realpathSync(process.argv[1] || '')).href;
	} catch {
		return false;
	}
})();
if (invokedDirectly) {
	main().catch((err) => {
		process.stderr.write(`portal-mcp failed to start: ${err?.message || err}\n`);
		process.exit(1);
	});
}
