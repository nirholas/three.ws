#!/usr/bin/env node
// Prove a real Grok model drives three.ws end to end over the xAI Responses
// API's remote MCP tool, the same connector mechanics Grok Bot uses.
//
// We cannot script Grok Bot itself (it is a hosted, browser-driven agent with
// no API), but the Responses API lets any Grok model call a remote MCP server
// directly: same model family, same "type": "mcp" tool, same tool discovery
// and invocation path. A passing run here is evidence that a Grok model can
// find our tools, call one correctly, and return a working three.ws link.
//
// Request shape is xAI's documented one, field for field
// (https://docs.x.ai/developers/tools/remote-mcp): a "mcp" tool with
// server_url and server_label. Response shape is the OpenAI-compatible
// Responses API: output items of type "mcp_call" carry the tool name and
// server_label; a final "message" item carries the assistant's answer as
// "output_text" content parts.
//
// USAGE
//   npm run e2e:xai-mcp                 # send the real request, assert, exit non-zero on failure
//   npm run e2e:xai-mcp -- --dry-run    # print the exact request, send nothing, needs no key
//   node scripts/xai-mcp-e2e.mjs --server mcp-studio --base http://localhost:3107
//   node scripts/xai-mcp-e2e.mjs --prompt "..." --model grok-4.3
//   npm run e2e:xai-mcp -- --workflow <workflow_id> [--inputs '{"p":{"text":"a brass lantern"}}']
//
// --workflow has Grok run one saved Forge workflow through run_workflow and
// workflow_run_status and return its output links. Saved workflows belong to
// an account, so this mode also needs a three.ws API key with avatars:write
// (THREE_WS_API_KEY, created under Account, API keys). It reaches the MCP
// server through the tool's documented `headers` field as
// "Authorization: Bearer <key>", and is printed redacted. Without an xAI key
// this mode still sends the exact request to xAI, with no credentials and
// without the three.ws key, and stops at xAI's documented 401
// (unauthenticated:no-credentials): that proves the endpoint and body shape.
//
// The key (GROK_API_KEY or XAI_API_KEY) is read from this process's env, then
// from .env/.env.local (via --env-file in the npm script), then from the
// three-ws-api Cloud Run service. It is only ever sent to api.x.ai and is
// never printed.

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { GROK_DEFAULT_MODEL } from '../api/_lib/chat-models.js';
import { serviceEnvValue } from './lib/service-env.mjs';

const RESPONSES_URL = 'https://api.x.ai/v1/responses';
const TIMEOUT_MS = 240_000;
const DEFAULT_PROMPT = 'Find a ready-made chair in the three.ws catalog and give me its viewer link.';
const SERVER_LABEL = 'three-ws';
const WORKFLOW_TOOLS = ['list_workflows', 'run_workflow', 'workflow_run_status'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REDACTED_THREE_KEY = 'Bearer <THREE_WS_API_KEY>';
const SERVERS = {
	'mcp-grok': '/api/mcp-grok',
	'mcp-studio': '/api/mcp-studio',
	'mcp-studio-teams': '/api/mcp-studio/teams',
};
// The teams server needs an account for every tool, so a keyless run proves
// that xAI loads its schemas and that the tool answers with the sign-in for
// this server, the same answer the connector probe expects.
const SIGN_IN_SERVERS = { 'mcp-studio-teams': { tool: 'list_my_models', prompt: 'Call the list_my_models tool once and tell me exactly what it answered.' } };

export function parseArgs(argv) {
	const args = { dryRun: false, server: 'mcp-grok', base: 'https://three.ws', model: GROK_DEFAULT_MODEL, prompt: DEFAULT_PROMPT };
	for (let i = 0; i < argv.length; i += 1) {
		const a = argv[i];
		if (a === '--dry-run') args.dryRun = true;
		else if (a === '--server') args.server = argv[++i];
		else if (a === '--base') args.base = argv[++i];
		else if (a === '--model') args.model = argv[++i];
		else if (a === '--prompt') args.prompt = argv[++i];
		else if (a === '--allow-tools') args.allowTools = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
		else if (a === '--workflow') args.workflow = argv[++i];
		else if (a === '--inputs') args.inputs = argv[++i];
	}
	if (!SERVERS[args.server]) {
		throw new Error(`unknown --server "${args.server}", expected one of: ${Object.keys(SERVERS).join(', ')}`);
	}
	if (args.workflow !== undefined && !UUID_RE.test(args.workflow || '')) {
		throw new Error(`--workflow takes a workflow_id (a UUID from list_workflows or the Run by API panel), got "${args.workflow}"`);
	}
	if (args.inputs !== undefined) {
		if (!args.workflow) throw new Error('--inputs only applies with --workflow');
		let parsed;
		try {
			parsed = JSON.parse(args.inputs);
		} catch {
			throw new Error('--inputs must be JSON, for example {"p":{"text":"a brass lantern"}}');
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('--inputs must be a JSON object keyed by input node id');
		args.inputs = parsed;
	}
	if (SIGN_IN_SERVERS[args.server] && !argv.includes('--prompt')) args.prompt = SIGN_IN_SERVERS[args.server].prompt;
	if (args.workflow) {
		if (!argv.includes('--prompt')) args.prompt = workflowPrompt(args.workflow, args.inputs);
		if (!args.allowTools) args.allowTools = [...WORKFLOW_TOOLS];
	}
	return args;
}

export function workflowPrompt(workflowId, inputs) {
	const withInputs = inputs && Object.keys(inputs).length ? ` with inputs ${JSON.stringify(inputs)}` : '';
	return (
		`Run my saved three.ws Forge workflow ${workflowId}${withInputs} using run_workflow. ` +
		'If it is still running, call workflow_run_status with its run_id until the status is done or failed, then give me every output link.'
	);
}

export function buildRequest(args, { threeKey } = {}) {
	const serverUrl = `${args.base.replace(/\/$/, '')}${SERVERS[args.server]}`;
	const tool = {
		type: 'mcp',
		server_url: serverUrl,
		server_label: SERVER_LABEL,
		server_description: 'three.ws: ready-made 3D/avatar catalog, generation, agents and personas.',
	};
	if (args.allowTools?.length) tool.allowed_tools = args.allowTools;
	if (threeKey) tool.headers = { Authorization: `Bearer ${threeKey}` };
	return {
		model: args.model,
		input: [{ role: 'user', content: args.prompt }],
		tools: [tool],
	};
}

// The request as printed: the three.ws key never reaches a log.
export function redactRequest(request) {
	return {
		...request,
		tools: request.tools.map((t) => (t.headers?.Authorization ? { ...t, headers: { ...t.headers, Authorization: REDACTED_THREE_KEY } } : t)),
	};
}

// The keyless probe sends the documented body without any credential at all,
// so the three.ws key is stripped too: it has no business going to xAI on a
// request xAI will refuse.
export function withoutCredentials(request) {
	return { ...request, tools: request.tools.map(({ headers, ...t }) => t) };
}

// xAI's answer to a request with no key, recorded 2026-12-19 from both
// api.x.ai and api.grok.com: HTTP 401 {"code":"unauthenticated:no-credentials"}.
export function isDocumentedNoKey401(status, json) {
	return status === 401 && /^unauthenticated/.test(json?.code || '');
}

// The run id and every output link a workflow run reported, read from the
// mcp_call items' own outputs (the server's text), never from the model's prose.
export function workflowRunReport(output) {
	const calls = mcpCalls(output).filter((c) => matchesToolName(c, 'run_workflow') || matchesToolName(c, 'workflow_run_status'));
	const texts = calls.map((c) => (typeof c.output === 'string' ? c.output : JSON.stringify(c.output ?? '')));
	const runId = texts.map((t) => t.match(/Workflow run ([0-9a-f-]{36})/i)?.[1]).find(Boolean) || null;
	const last = texts.at(-1) || '';
	const status = last.match(/Workflow run [0-9a-f-]{36} \([^)]*\): (\w+)\./)?.[1] || null;
	const links = [...new Set(texts.flatMap((t) => t.match(/https:\/\/[^\s"')\]]+/g) || []))];
	return { runId, status, links, runCalls: calls.filter((c) => matchesToolName(c, 'run_workflow')).length, statusCalls: calls.filter((c) => matchesToolName(c, 'workflow_run_status')).length };
}

export function resolveKey() {
	const fromEnv = process.env.GROK_API_KEY || process.env.XAI_API_KEY;
	if (fromEnv) return { key: fromEnv, source: 'process.env' };
	const fromService = serviceEnvValue('GROK_API_KEY') || serviceEnvValue('XAI_API_KEY');
	if (fromService) return { key: fromService, source: 'cloud-run:three-ws-api' };
	return { key: null, source: null };
}

export function mcpCalls(output) {
	return (output || []).filter((item) => item?.type === 'mcp_call');
}

export function finalText(output) {
	return (output || [])
		.filter((item) => item?.type === 'message' && item?.role === 'assistant')
		.flatMap((item) => item.content || [])
		.filter((part) => part?.type === 'output_text')
		.map((part) => part.text || '')
		.join('\n')
		.trim();
}

/** Did the sign-in tool run, and did it answer with this server's sign-in URL? */
export function signInCallReport(output, signInUrl, tool = 'list_my_models') {
	const call = mcpCalls(output).find((c) => matchesToolName(c, tool)) || null;
	const problems = [];
	if (!call) problems.push(`no mcp_call to ${tool} in response.output`);
	else if (!String(call.output ?? call.error ?? '').includes(signInUrl)) problems.push(`${tool} did not answer with the sign-in URL ${signInUrl}`);
	return { call, problems };
}

export function matchesToolName(call, name) {
	return call.name === name || call.name === `${SERVER_LABEL}.${name}`;
}

async function sendRequest(body, key) {
	const headers = { 'content-type': 'application/json' };
	if (key) headers.authorization = `Bearer ${key}`;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(RESPONSES_URL, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		const text = await res.text();
		let json;
		try {
			json = JSON.parse(text);
		} catch {
			throw new Error(`xAI returned non-JSON (HTTP ${res.status}): ${text.slice(0, 500)}`);
		}
		return { status: res.status, json };
	} finally {
		clearTimeout(timer);
	}
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const threeKey = args.workflow ? process.env.THREE_WS_API_KEY || null : null;
	const request = buildRequest(args, { threeKey: args.workflow ? threeKey || '<THREE_WS_API_KEY>' : null });
	const printable = redactRequest(request);

	if (args.dryRun) {
		console.log('POST https://api.x.ai/v1/responses');
		console.log('content-type: application/json');
		console.log('authorization: Bearer <XAI_API_KEY>');
		console.log(JSON.stringify(printable, null, '\t'));
		return 0;
	}

	const { key, source } = resolveKey();
	if (!key && args.workflow) {
		console.log('No xAI key here, so this sends the exact request with no credentials and expects xAI\'s documented 401.');
		console.log('Request (with a key, Authorization: Bearer <XAI_API_KEY> is added and the three.ws key rides in tools[0].headers):');
		console.log(`POST ${RESPONSES_URL}`);
		console.log('content-type: application/json');
		console.log(JSON.stringify(printable, null, '\t'));
		const { status, json } = await sendRequest(withoutCredentials(request), null);
		console.log(`xAI answered HTTP ${status}: ${JSON.stringify(json)}`);
		if (isDocumentedNoKey401(status, json)) {
			console.log('PASSED (no key): the endpoint, the auth header slot and the body shape reach xAI and stop at its documented 401.');
			return 0;
		}
		console.error('FAILED: expected the documented 401 unauthenticated:no-credentials.');
		return 1;
	}
	if (args.workflow && !threeKey) {
		console.error('--workflow needs THREE_WS_API_KEY: a three.ws API key with avatars:write (Account, API keys) for the account that saved the workflow.');
		return 1;
	}
	if (!key) {
		console.error('No GROK_API_KEY or XAI_API_KEY in process.env, .env/.env.local, or the three-ws-api Cloud Run service.');
		console.error('Create one at console.x.ai and run npm run setup:xai-key (prompts/finish/_context/grok-OWNER-ACTIONS.md, step 2).');
		console.error('Printing the dry-run request instead:');
		console.error(JSON.stringify(printable, null, '\t'));
		return 1;
	}

	console.log(`sending request (key from ${source}, model ${request.model}, server ${args.server})`);
	const { status, json } = await sendRequest(request, key);

	if (status !== 200) {
		console.error(`xAI answered HTTP ${status}:`);
		console.error(JSON.stringify(json, null, '\t'));
		return 1;
	}

	const output = json.output || [];
	if (args.workflow) return reportWorkflowRun(output);
	if (SIGN_IN_SERVERS[args.server]) return reportSignInCall(output, args);
	const calls = mcpCalls(output);
	const searchCall = calls.find((c) => matchesToolName(c, 'search_catalog'));
	const text = finalText(output);
	const urlMatch = text.match(/https?:\/\/[^\s)]*three\.ws[^\s)]*/i);

	console.log(`mcp_call items: ${calls.length} (${calls.map((c) => c.name).join(', ') || 'none'})`);
	console.log(`final text:\n${text || '(empty)'}`);

	const problems = [];
	if (!searchCall) problems.push('no mcp_call to search_catalog in response.output');
	if (!urlMatch) problems.push('final text has no three.ws viewer URL');

	if (problems.length) {
		console.error('FAILED:');
		for (const p of problems) console.error(`  - ${p}`);
		const types = output.map((item) => (item?.name ? `${item.type}:${item.name}` : item?.type));
		console.error(`response.output item types: ${types.join(', ') || '(none)'}`);
		console.error('If the model never called the tool, tighten the tool description (a real defect for every agent client), not the prompt.');
		return 1;
	}

	console.log(`PASSED: search_catalog called (name "${searchCall.name}"), viewer link ${urlMatch[0]}`);
	return 0;
}

function reportSignInCall(output, args) {
	const { tool } = SIGN_IN_SERVERS[args.server];
	const signInUrl = `${args.base.replace(/\/$/, '')}${SERVERS[args.server]}?auth=oauth`;
	const { call, problems } = signInCallReport(output, signInUrl, tool);
	console.log(`mcp_call items: ${mcpCalls(output).length} (${mcpCalls(output).map((c) => c.name).join(', ') || 'none'})`);
	if (call) console.log(`${tool} answered: ${String(call.output ?? call.error ?? '').slice(0, 300)}`);
	if (problems.length) {
		console.error('FAILED:');
		for (const p of problems) console.error(`  - ${p}`);
		return 1;
	}
	console.log(`PASSED: xAI loaded every tool on ${SERVERS[args.server]} and ${tool} answered with the sign-in at ${signInUrl}`);
	return 0;
}

function reportWorkflowRun(output) {
	const report = workflowRunReport(output);
	const text = finalText(output);
	console.log(`run_workflow calls: ${report.runCalls}, workflow_run_status calls: ${report.statusCalls}`);
	console.log(`run_id: ${report.runId || '(none)'}, last status: ${report.status || '(none)'}`);
	console.log(`output links from the server: ${report.links.join(' ') || '(none)'}`);
	console.log(`final text:\n${text || '(empty)'}`);
	const problems = [];
	if (!report.runCalls) problems.push('no mcp_call to run_workflow in response.output');
	if (report.status !== 'done') problems.push(`the run did not reach done (last status ${report.status || 'unknown'})`);
	const shared = report.links.filter((l) => text.includes(l));
	if (!shared.length) problems.push('the final text repeats none of the output links the server returned');
	if (problems.length) {
		console.error('FAILED:');
		for (const p of problems) console.error(`  - ${p}`);
		return 1;
	}
	console.log(`PASSED: Grok ran workflow run ${report.runId} to done and shared ${shared.join(' ')}`);
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main()
		.then((code) => process.exit(code))
		.catch((err) => {
			console.error(err?.stack || String(err));
			process.exit(1);
		});
}
