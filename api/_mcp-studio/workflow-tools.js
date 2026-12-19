// three.ws 3D Studio (free): the Forge workflow tools (list_workflows,
// run_workflow, workflow_run_status), so an agent runs a whole saved pipeline
// in one call and collects the result. Definitions and handlers are shared
// with the paid catalog (../_lib/workflow-runner/agent-tools.js).
//
// Listed on the full and Grok surfaces, not on the ChatGPT listing (its eight
// tools are a published, reviewed set). They act on the caller's own account,
// so ./dispatch.js gates them like the other creator tools: an anonymous call
// gets a sign-in result, and a read-only grant can list and read runs but
// cannot start one or move one forward.

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { WORKFLOW_TOOL_DEFS, WORKFLOW_HANDLERS } from '../_lib/workflow-runner/agent-tools.js';

export const WORKFLOW_TOOL_CATALOG = WORKFLOW_TOOL_DEFS.map((d) => ({ ...d }));

const ajv = new Ajv({ allErrors: true, useDefaults: true, coerceTypes: true, strict: false });
addFormats(ajv);

export const WORKFLOW_TOOLS = Object.fromEntries(
	WORKFLOW_TOOL_DEFS.map(({ name, inputSchema }) => [name, { handler: WORKFLOW_HANDLERS[name], validate: ajv.compile(inputSchema) }]),
);
