// The 3D library server (/api/mcp-3d-library): the plugin's 3D and sign-language
// tools on their own, for the Claude connectors directory.
//
// That directory does not generally accept cryptocurrency software, so nothing
// here reads a wallet, a token or a market, and tests/mcp-3d-library.test.js
// keeps it that way. docs/claude-directory.md has the submission steps.

import { createServer } from '../_mcp-plugin/server.js';
import { STUDIO_TOOLS } from '../_mcp-plugin/studio-tools.js';
import { WIDGETS, widgetMeta } from './widgets.js';

export { PROTOCOL_VERSION } from '../_mcp-plugin/server.js';

export const SERVER_INFO = { name: 'three-ws-3d-library', title: 'three.ws 3D Library', version: '1.0.0' };

export const INSTRUCTIONS =
	'three.ws 3D Library finds public-domain 3D objects and shows them in the conversation, inspects 3D files, checks them for 3D printing, and describes American Sign Language signs. ' +
	'Every tool is read-only and needs no account. view_3d_model and get_3d_model_code take an id returned by search_3d_models.';

function describeTool(tool) {
	const widget = tool.widget ? WIDGETS[tool.widget] : null;
	return {
		name: tool.name,
		title: tool.title,
		description: tool.description,
		inputSchema: tool.inputSchema,
		outputSchema: tool.outputSchema,
		annotations: { title: tool.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: tool.openWorld !== false },
		...(widget ? { _meta: { ui: { resourceUri: widget.uri } } } : {}),
	};
}

export const { dispatch, toolCatalog } = createServer({
	label: 'mcp-3d-library',
	info: SERVER_INFO,
	instructions: INSTRUCTIONS,
	tools: STUDIO_TOOLS,
	widgets: WIDGETS,
	describeTool,
	widgetMeta,
});
