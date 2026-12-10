// The keyless public-data tools on the hosted MCP server: GitHub, npm, PyPI,
// Hugging Face, Docker Hub, Stack Overflow, Hacker News, OSV.dev, the NVD,
// DNS, Wikipedia, PubMed, the FDA, NASA, the World Bank, the US Treasury,
// European Central Bank exchange rates and the Apple App Store.
//
// The tools themselves live in api/_lib/public-data, where agent chat reads the
// same definitions (api/_lib/agent-tools.js). This file only gives them the
// MCP shape. They are free, read public data and know nothing about the
// caller, which is why they are on the public-tool allowlist
// (api/_mcp/dispatch.js) and need no account.

import { PUBLIC_DATA_TOOLS, runPublicDataTool } from '../../_lib/public-data/index.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';

// Read-only, never destructive, and open-world: each call reads a third-party
// API whose data changes on its own. Not idempotent for the same reason: the
// same arguments can return a different answer a minute later.
const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };

function result(payload) {
	return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], structuredContent: payload };
}

function failure(code, message, extra = {}) {
	return { content: [{ type: 'text', text: message }], structuredContent: { error: code, message, ...extra }, isError: true };
}

function callerKey(auth, req) {
	if (auth?.userId) return `user:${auth.userId}`;
	if (auth?.rateKey) return String(auth.rateKey);
	try {
		return `ip:${clientIp(req)}`;
	} catch {
		return 'anon';
	}
}

export const toolDefs = PUBLIC_DATA_TOOLS.map((tool) => ({
	name: tool.name,
	title: tool.title,
	annotations: ANNOTATIONS,
	description: `FREE, no account or payment. ${tool.description}`,
	inputSchema: tool.parameters,
	async handler(args = {}, auth, req) {
		const rl = await limits.publicData(callerKey(auth, req));
		if (!rl.success) {
			const retryAfterSeconds = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
			return failure('rate_limited', `Too many public-data lookups in a minute. Try again in ${retryAfterSeconds} seconds.`, { retryAfterSeconds });
		}
		const outcome = await runPublicDataTool(tool, args);
		if (outcome.ok) return result(outcome.result);
		return failure(outcome.kind === 'input' ? 'invalid_arguments' : 'upstream_unavailable', outcome.message);
	},
}));
