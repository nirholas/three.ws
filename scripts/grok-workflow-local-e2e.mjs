#!/usr/bin/env node
// Internal check: a real Grok model runs a saved Forge workflow end to end,
// with nothing exposed outside this machine.
//
// xAI's remote MCP tool (scripts/xai-mcp-e2e.mjs --workflow) has xAI's cloud
// call a public MCP URL, which needs the workflow tools deployed. This script
// keeps every three.ws side local instead: Grok gets list_workflows,
// run_workflow and workflow_run_status as client-side functions through the
// xAI Responses API (https://docs.x.ai/developers/tools/function-calling), and
// each call it makes is executed here through the real /api/mcp-grok
// dispatcher (api/_mcp-studio/dispatch.js, surface "grok") on a throwaway
// database (scripts/lib/isolated-db.mjs), signed in as a throwaway account.
// The run's own step calls go to the live deployment (APP_ORIGIN): the default
// workflow is Load 3D (the live sample fox), Preview and Export, which spends
// no generation and no edit call. The only paid calls are the Grok turns.
//
// It passes when Grok called run_workflow, the run reached done, and Grok's
// answer repeats an output link the server returned.
//
// The key is read from XAI_INTERNAL_KEY, XAI_API_KEY or GROK_API_KEY in this process's
// environment only. Internal use: run it on this machine, never against a
// shared host.
//
// USAGE
//   node --env-file=$HOME/.config/xai/env scripts/grok-workflow-local-e2e.mjs
//   node scripts/grok-workflow-local-e2e.mjs --dry-run      # print the first request, send nothing
//   ... --model grok-4.7 --max-turns 6 --prompt "..."
//   ... --evidence reports/my-run.json
//
// Every live run writes an evidence file (default
// reports/grok-workflow-local-e2e/<time>.json, gitignored): each xAI
// response's id, model, created_at and usage exactly as xAI returned them,
// every tool call with the server's answer, and the verdict. The response ids
// are what xAI can confirm on its side.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { GROK_DEFAULT_MODEL } from '../api/_lib/chat-models.js';

const RESPONSES_URL = 'https://api.x.ai/v1/responses';
const TIMEOUT_MS = 180_000;
const LIVE_GLB = 'https://three.ws/avatars/fox.glb';
const edge = (id, from, to) => ({ id, from: { node: from, port: 'mesh' }, to: { node: to, port: 'mesh' } });
export const DEFAULT_GRAPH = {
	kind: 'three.ws/forge-workflow',
	version: 1,
	name: 'Fox to GLB',
	nodes: [
		{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: LIVE_GLB, name: 'Fox' } },
		{ id: 'view', type: 'preview', x: 260, y: 0, params: {} },
		{ id: 'out', type: 'export', x: 260, y: 140, params: { format: 'glb', filename: 'fox' } },
	],
	edges: [edge('e1', 'load', 'view'), edge('e2', 'load', 'out')],
};
const DEFAULT_PROMPT = 'Run my saved three.ws workflow called "Fox to GLB" and give me the download link when it is done.';

export function parseArgs(argv) {
	const args = { dryRun: false, model: GROK_DEFAULT_MODEL, maxTurns: 6, prompt: DEFAULT_PROMPT, evidence: null };
	for (let i = 0; i < argv.length; i += 1) {
		const a = argv[i];
		if (a === '--dry-run') args.dryRun = true;
		else if (a === '--model') args.model = argv[++i];
		else if (a === '--prompt') args.prompt = argv[++i];
		else if (a === '--evidence') args.evidence = argv[++i];
		else if (a === '--max-turns') {
			const n = Number(argv[++i]);
			if (!Number.isInteger(n) || n < 1 || n > 12) throw new Error('--max-turns takes a whole number from 1 to 12');
			args.maxTurns = n;
		}
	}
	return args;
}

/** MCP tool definitions as xAI Responses API function tools (documented shape). */
export function toFunctionTools(defs) {
	return defs.map((d) => ({ type: 'function', name: d.name, description: d.description, parameters: d.inputSchema }));
}

/** The client-side function calls in one response's output. */
export function functionCalls(output) {
	return (output || []).filter((item) => item?.type === 'function_call');
}

/** The assistant's text in one response's output. */
export function finalText(output) {
	return (output || [])
		.filter((item) => item?.type === 'message')
		.flatMap((item) => item.content || [])
		.filter((part) => part?.type === 'output_text')
		.map((part) => part.text || '')
		.join('\n')
		.trim();
}

/**
 * Drive the conversation: send, run every function call Grok asks for, send
 * the results back with the previous output (the documented follow-up shape),
 * until Grok answers without a call or the turn budget runs out.
 * @param {{ send: (body: object) => Promise<object>, execute: (name: string, args: object) => Promise<{ text: string, structured: object|null }>, model: string, prompt: string, tools: object[], maxTurns: number }} opts
 */
export async function converse({ send, execute, model, prompt, tools, maxTurns }) {
	let input = [{ role: 'user', content: prompt }];
	const calls = [];
	const usages = [];
	const responses = [];
	for (let turn = 1; turn <= maxTurns; turn++) {
		const response = await send({ model, input, tools });
		usages.push(response.usage || null);
		responses.push({ id: response.id ?? null, model: response.model ?? null, created_at: response.created_at ?? null, status: response.status ?? null, usage: response.usage ?? null, output: response.output ?? [] });
		const asked = functionCalls(response.output);
		if (!asked.length) return { text: finalText(response.output), calls, usages, responses, turns: turn, finished: true };
		const results = [];
		for (const call of asked) {
			let args;
			try {
				args = JSON.parse(call.arguments || '{}');
			} catch {
				args = null;
			}
			const out = args ? await execute(call.name, args) : { text: 'Those arguments were not valid JSON. Send the call again with a JSON object.', structured: null };
			calls.push({ name: call.name, args, text: out.text, structured: out.structured });
			results.push({ type: 'function_call_output', call_id: call.call_id, output: out.text });
		}
		input = [...input, ...response.output, ...results];
	}
	return { text: '', calls, usages, responses, turns: maxTurns, finished: false };
}

/** What the run reached, from the server's own answers (never Grok's prose). */
export function runReport(calls) {
	const workflowCalls = calls.filter((c) => c.name === 'run_workflow' || c.name === 'workflow_run_status');
	const last = workflowCalls.at(-1)?.structured || null;
	const links = [...new Set(workflowCalls.flatMap((c) => (c.structured?.outputs || []).map((o) => o.url)).filter(Boolean))];
	return {
		runCalls: calls.filter((c) => c.name === 'run_workflow').length,
		statusCalls: calls.filter((c) => c.name === 'workflow_run_status').length,
		listCalls: calls.filter((c) => c.name === 'list_workflows').length,
		runId: workflowCalls.map((c) => c.structured?.run_id).find(Boolean) || null,
		status: last?.status || null,
		links,
	};
}

/**
 * The first key variable that holds a key. ~/.config/xai/env sets
 * XAI_INTERNAL_KEY=$XAI_API_KEY, which a shell expands but node --env-file
 * passes through as the literal text, so an unexpanded reference is skipped.
 */
export function pickKey(env) {
	for (const name of ['XAI_INTERNAL_KEY', 'XAI_API_KEY', 'GROK_API_KEY']) {
		const v = (env[name] || '').trim();
		if (v && !v.startsWith('$')) return v;
	}
	return '';
}

async function sendResponses(body, key) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(RESPONSES_URL, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
			body: JSON.stringify(body),
			signal: controller.signal,
		});
		const json = await res.json().catch(() => null);
		if (!res.ok) throw new Error(`xAI answered HTTP ${res.status}: ${JSON.stringify(json)}`);
		return json;
	} finally {
		clearTimeout(timer);
	}
}

export async function localStudio() {
	const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
	const { sql } = await useIsolatedDb();
	const { randomToken, sha256 } = await import('../api/_lib/crypto.js');
	const store = await import('../api/_lib/forge-workflows-store.js');
	const studio = await import('../api/_mcp-studio/dispatch.js');
	const { WORKFLOW_TOOL_DEFS } = await import('../api/_lib/workflow-runner/agent-tools.js');
	const [user] = await sql`insert into users (email, display_name) values ('grok-workflow-check@three.ws.invalid', 'Grok workflow check') returning id`;
	const key = `sk_live_${randomToken(32)}`;
	await sql`insert into api_keys (user_id, name, prefix, token_hash, scope) values (${user.id}, 'grok workflow check', ${key.slice(0, 14)}, ${await sha256(key)}, 'avatars:read avatars:write')`;
	const saved = await store.saveWorkflow({ ownerId: user.id, graph: DEFAULT_GRAPH });
	const account = { userId: user.id, source: 'apikey', scope: 'avatars:read avatars:write' };
	const req = { headers: { host: 'three.ws', 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1', authorization: `Bearer ${key}` } };
	const execute = async (name, args) => {
		const reply = await studio.dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { userId: null, rateKey: '127.0.0.1', scope: '' }, req, { surface: 'grok', account });
		const result = reply?.result || {};
		const text = (result.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n') || JSON.stringify(reply?.error || result);
		return { text, structured: result.structuredContent || null };
	};
	return { execute, tools: toFunctionTools(WORKFLOW_TOOL_DEFS), workflowId: saved.id };
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const key = pickKey(process.env);
	if (!args.dryRun && !key) {
		console.error('Set XAI_INTERNAL_KEY, XAI_API_KEY or GROK_API_KEY in this process (node --env-file=$HOME/.config/xai/env ...), or pass --dry-run.');
		return 1;
	}
	const local = await localStudio();
	console.log(`saved "${DEFAULT_GRAPH.name}" as workflow ${local.workflowId} on a throwaway database; step calls go to ${process.env.APP_ORIGIN || 'https://three.ws'}`);
	if (args.dryRun) {
		console.log(`POST ${RESPONSES_URL}`);
		console.log('authorization: Bearer <XAI_API_KEY>');
		console.log(JSON.stringify({ model: args.model, input: [{ role: 'user', content: args.prompt }], tools: local.tools }, null, '\t'));
		return 0;
	}

	const { priceTableCostMicro } = await import('../api/_lib/xai-pricing.js');
	const { normalizeXaiUsage } = await import('../api/_lib/xai-usage.js');
	const result = await converse({ send: (body) => sendResponses(body, key), execute: local.execute, model: args.model, prompt: args.prompt, tools: local.tools, maxTurns: args.maxTurns });

	for (const c of result.calls) console.log(`grok called ${c.name}(${JSON.stringify(c.args)})\n  -> ${c.text.split('\n')[0]}`);
	const report = runReport(result.calls);
	console.log(`turns ${result.turns}${result.finished ? '' : ' (turn budget ran out)'}; run_workflow ${report.runCalls}, workflow_run_status ${report.statusCalls}, list_workflows ${report.listCalls}`);
	console.log(`run_id ${report.runId || '(none)'}, status ${report.status || '(none)'}, links ${report.links.join(' ') || '(none)'}`);
	console.log(`grok said:\n${result.text || '(nothing)'}`);

	let costMicro = 0;
	let tokensIn = 0;
	let tokensOut = 0;
	for (const u of result.usages) {
		const n = normalizeXaiUsage(u);
		tokensIn += n.inputTokens || 0;
		tokensOut += (n.outputTokens || 0) + (n.reasoningTokens || 0);
		costMicro += n.costMicro ?? priceTableCostMicro(args.model, n) ?? 0;
	}
	console.log(`spend: ${tokensIn} input and ${tokensOut} output tokens, about $${(costMicro / 1_000_000).toFixed(4)} (${args.model})`);

	const problems = [];
	if (!report.runCalls) problems.push('Grok never called run_workflow');
	if (report.status !== 'done') problems.push(`the run did not reach done (last status ${report.status || 'unknown'})`);
	if (!report.links.some((l) => result.text.includes(l))) problems.push('Grok\'s answer repeats none of the output links the server returned');
	const evidencePath = args.evidence || `reports/grok-workflow-local-e2e/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
	mkdirSync(dirname(evidencePath), { recursive: true });
	writeFileSync(
		evidencePath,
		JSON.stringify(
			{
				ran_at: new Date().toISOString(),
				endpoint: RESPONSES_URL,
				model: args.model,
				prompt: args.prompt,
				workflow_id: local.workflowId,
				xai_responses: result.responses,
				tool_calls: result.calls,
				run: report,
				final_text: result.text,
				spend: { input_tokens: tokensIn, output_tokens: tokensOut, usd: costMicro / 1_000_000 },
				passed: problems.length === 0,
				problems,
			},
			null,
			'\t',
		),
	);
	console.log(`evidence: ${evidencePath} (xAI response ids ${result.responses.map((r) => r.id).join(', ')})`);
	if (problems.length) {
		console.error('FAILED:');
		for (const p of problems) console.error(`  - ${p}`);
		return 1;
	}
	console.log(`PASSED: Grok ran workflow run ${report.runId} to done and shared ${report.links.filter((l) => result.text.includes(l)).join(' ')}`);
	return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main()
		.then((code) => process.exit(code))
		.catch((err) => {
			console.error(err?.stack || String(err));
			process.exit(1);
		});
}
