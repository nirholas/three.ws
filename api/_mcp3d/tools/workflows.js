// 3D Studio MCP (/api/mcp-3d): the Forge workflow tools. list_workflows,
// run_workflow and workflow_run_status run a saved workflow from
// https://three.ws/forge/workflows headless, with the same definitions and
// handlers as the free studio (../../_lib/workflow-runner/agent-tools.js).
//
// They act on a three.ws account, so they need a signed-in principal (OAuth or
// an API key): an anonymous pay-per-call session gets a sign-in result. They
// carry no per-call price (api/_mcp3d/pricing.js FREE_TOOLS): each step a run
// makes calls the same endpoints the page does and is charged to the account's
// own allowance there, never twice.

import { WORKFLOW_TOOL_DEFS, WORKFLOW_HANDLERS } from '../../_lib/workflow-runner/agent-tools.js';

const SCOPES = { list_workflows: 'avatars:read', run_workflow: 'avatars:write', workflow_run_status: 'avatars:read' };

export const toolDefs = WORKFLOW_TOOL_DEFS.map((d) => ({ ...d, scope: SCOPES[d.name], handler: WORKFLOW_HANDLERS[d.name] }));
