// The keyless public-data tool family: one definition per tool, registered on
// both tool surfaces.
//
//   - Agent chat and autonomous runs read it through AGENT_TOOLS
//     (api/_lib/agent-tools.js), so an agent's brain can call these directly.
//   - The hosted MCP server reads it through api/_mcp/tools/public-data.js, so
//     any MCP client can call them without an account.
//
// Every tool is read-only, needs no API key and costs the caller nothing. Each
// one names the organisation whose public API it reads (`vendor`) and the hosts
// it contacts (`hosts`), which is what the partner audit and the docs table are
// generated from.
//
// A tool's `run(args)` returns a plain JSON result. It throws
// PublicDataInputError for arguments the caller can correct, and any other
// error when the upstream is down. "Nothing matched" is a result, never an
// error: lookups return { found: false } and searches return an empty list.

import { PublicDataInputError } from './http.js';
import { developerTools } from './developer.js';
import { securityTools } from './security.js';
import { knowledgeTools } from './knowledge.js';
import { economyTools } from './economy.js';

export { PublicDataInputError };

export const PUBLIC_DATA_TOOLS = Object.freeze([...developerTools, ...securityTools, ...knowledgeTools, ...economyTools]);

export const PUBLIC_DATA_TOOL_NAMES = Object.freeze(PUBLIC_DATA_TOOLS.map((t) => t.name));

/**
 * Run one tool and sort the outcome into the three cases both surfaces need to
 * tell apart: an answer, a caller mistake, and an upstream outage.
 *
 * @param {(typeof PUBLIC_DATA_TOOLS)[number]} tool
 * @param {Record<string, unknown>} args
 * @returns {Promise<{ ok: true, result: any } | { ok: false, kind: 'input' | 'upstream', message: string }>}
 */
export async function runPublicDataTool(tool, args) {
	try {
		return { ok: true, result: await tool.run(args || {}) };
	} catch (err) {
		if (err instanceof PublicDataInputError) return { ok: false, kind: 'input', message: err.message };
		return {
			ok: false,
			kind: 'upstream',
			message: `${tool.vendor} did not answer just now (${err?.status ? `HTTP ${err.status}` : err?.name === 'TimeoutError' ? 'timed out' : 'unreachable'}). This is a public API with shared rate limits; try again in a minute.`,
		};
	}
}

/**
 * The family in the AGENT_TOOLS shape: { [name]: { description, parameters, handler } }.
 *
 * A handler never throws. In the agent loop a thrown tool error is still fed
 * back to the model, but a structured result tells it which of the two things
 * happened, so it can fix its arguments or tell the user the source is down
 * instead of guessing.
 */
export function publicDataAgentTools() {
	return Object.fromEntries(
		PUBLIC_DATA_TOOLS.map((tool) => [
			tool.name,
			{
				description: tool.description,
				parameters: tool.parameters,
				async handler(args) {
					const outcome = await runPublicDataTool(tool, args);
					if (outcome.ok) return outcome.result;
					return outcome.kind === 'input' ? { error: outcome.message } : { unavailable: outcome.message };
				},
			},
		]),
	);
}
