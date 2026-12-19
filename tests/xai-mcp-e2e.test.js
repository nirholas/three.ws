// The xAI Responses API remote-MCP proof (order 039): request shape, response
// parsing and key resolution, pinned so a field rename in the script cannot
// quietly stop matching xAI's documented request or our server's response.
import { describe, it, expect, afterEach } from 'vitest';
import { parseArgs, buildRequest, mcpCalls, finalText, matchesToolName, resolveKey, redactRequest, withoutCredentials, isDocumentedNoKey401, workflowRunReport, signInCallReport } from '../scripts/xai-mcp-e2e.mjs';

describe('parseArgs', () => {
	it('defaults to the Grok connector server and the catalog-chair prompt', () => {
		const args = parseArgs([]);
		expect(args.server).toBe('mcp-grok');
		expect(args.base).toBe('https://three.ws');
		expect(args.dryRun).toBe(false);
		expect(args.prompt).toMatch(/chair/i);
	});

	it('reads every flag', () => {
		const args = parseArgs(['--dry-run', '--server', 'mcp-studio', '--base', 'http://localhost:3107', '--model', 'grok-4.3', '--prompt', 'hi', '--allow-tools', 'search_catalog, get_job']);
		expect(args).toMatchObject({ dryRun: true, server: 'mcp-studio', base: 'http://localhost:3107', model: 'grok-4.3', prompt: 'hi' });
		expect(args.allowTools).toEqual(['search_catalog', 'get_job']);
	});

	it('rejects an unknown server', () => {
		expect(() => parseArgs(['--server', 'mcp-nope'])).toThrow(/unknown --server/);
	});
});

describe('buildRequest', () => {
	it('matches xAI\'s documented remote MCP tool shape field for field', () => {
		const req = buildRequest(parseArgs(['--base', 'https://three.ws']));
		expect(req.tools).toHaveLength(1);
		const tool = req.tools[0];
		expect(tool.type).toBe('mcp');
		expect(tool.server_url).toBe('https://three.ws/api/mcp-grok');
		expect(tool.server_label).toBe('three-ws');
		expect(tool.allowed_tools).toBeUndefined();
		expect(req.input).toEqual([{ role: 'user', content: expect.stringContaining('chair') }]);
	});

	it('points mcp-studio at the free studio server, not the grok one', () => {
		const req = buildRequest(parseArgs(['--server', 'mcp-studio']));
		expect(req.tools[0].server_url).toBe('https://three.ws/api/mcp-studio');
	});

	it('strips a trailing slash from --base', () => {
		const req = buildRequest(parseArgs(['--base', 'http://localhost:3107/']));
		expect(req.tools[0].server_url).toBe('http://localhost:3107/api/mcp-grok');
	});

	it('only sets allowed_tools when given one', () => {
		const req = buildRequest(parseArgs(['--allow-tools', 'search_catalog']));
		expect(req.tools[0].allowed_tools).toEqual(['search_catalog']);
	});
});

describe('mcpCalls / matchesToolName', () => {
	it('picks out mcp_call output items and matches a bare or server-prefixed name', () => {
		const output = [
			{ type: 'reasoning' },
			{ type: 'mcp_call', name: 'search_catalog', server_label: 'three-ws' },
			{ type: 'mcp_call', name: 'three-ws.get_job', server_label: 'three-ws' },
		];
		const calls = mcpCalls(output);
		expect(calls).toHaveLength(2);
		expect(matchesToolName(calls[0], 'search_catalog')).toBe(true);
		expect(matchesToolName(calls[1], 'get_job')).toBe(true);
		expect(matchesToolName(calls[0], 'get_job')).toBe(false);
	});

	it('returns no calls when the output has none', () => {
		expect(mcpCalls([{ type: 'message' }])).toEqual([]);
		expect(mcpCalls(null)).toEqual([]);
	});
});

describe('finalText', () => {
	it('joins output_text parts of the final assistant message', () => {
		const output = [
			{ type: 'mcp_call', name: 'search_catalog' },
			{
				type: 'message',
				role: 'assistant',
				content: [{ type: 'output_text', text: 'Here is a chair: https://three.ws/object/adjustable-chair' }],
			},
		];
		expect(finalText(output)).toContain('three.ws/object/adjustable-chair');
	});

	it('ignores non-assistant messages and non-text content', () => {
		const output = [
			{ type: 'message', role: 'user', content: [{ type: 'output_text', text: 'ignored' }] },
			{ type: 'message', role: 'assistant', content: [{ type: 'reasoning_text', text: 'ignored too' }] },
		];
		expect(finalText(output)).toBe('');
	});
});

describe('resolveKey', () => {
	const KEYS = ['GROK_API_KEY', 'XAI_API_KEY'];
	const saved = {};
	afterEach(() => {
		for (const k of KEYS) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
			delete saved[k];
		}
	});

	it('prefers GROK_API_KEY from the environment over XAI_API_KEY', () => {
		for (const k of KEYS) saved[k] = process.env[k];
		process.env.GROK_API_KEY = 'grok-key';
		process.env.XAI_API_KEY = 'xai-key';
		expect(resolveKey()).toEqual({ key: 'grok-key', source: 'process.env' });
	});

	it('falls back to XAI_API_KEY', () => {
		for (const k of KEYS) saved[k] = process.env[k];
		delete process.env.GROK_API_KEY;
		process.env.XAI_API_KEY = 'xai-key';
		expect(resolveKey()).toEqual({ key: 'xai-key', source: 'process.env' });
	});
});

// --workflow mode (order 006): Grok runs one saved Forge workflow end to end.
describe('--workflow', () => {
	const ID = '4f6c2b1e-8d3a-4c5b-9e7f-0a1b2c3d4e5f';

	it('asks for run_workflow on the Grok server, limited to the three workflow tools', () => {
		const args = parseArgs(['--workflow', ID, '--inputs', '{"p":{"text":"a brass lantern"}}']);
		const req = buildRequest(args, { threeKey: 'sk_live_abc' });
		expect(req.tools[0].server_url).toBe('https://three.ws/api/mcp-grok');
		expect(req.tools[0].allowed_tools).toEqual(['list_workflows', 'run_workflow', 'workflow_run_status']);
		expect(req.input[0].content).toContain(`workflow ${ID} with inputs {"p":{"text":"a brass lantern"}} using run_workflow`);
		expect(req.tools[0].headers).toEqual({ Authorization: 'Bearer sk_live_abc' });
	});

	it('keeps an explicit --prompt and --allow-tools', () => {
		const args = parseArgs(['--workflow', ID, '--prompt', 'run it', '--allow-tools', 'run_workflow']);
		expect(args.prompt).toBe('run it');
		expect(args.allowTools).toEqual(['run_workflow']);
	});

	it('refuses an id that is not a workflow_id, and inputs that are not an object', () => {
		expect(() => parseArgs(['--workflow', 'lamp'])).toThrow(/UUID/);
		expect(() => parseArgs(['--workflow', ID, '--inputs', '[1]'])).toThrow(/JSON object/);
		expect(() => parseArgs(['--workflow', ID, '--inputs', '{nope'])).toThrow(/must be JSON/);
		expect(() => parseArgs(['--inputs', '{}'])).toThrow(/only applies with --workflow/);
	});

	it('never prints the three.ws key, and never sends it on the keyless probe', () => {
		const req = buildRequest(parseArgs(['--workflow', ID]), { threeKey: 'sk_live_secret' });
		expect(JSON.stringify(redactRequest(req))).not.toContain('sk_live_secret');
		expect(redactRequest(req).tools[0].headers.Authorization).toBe('Bearer <THREE_WS_API_KEY>');
		const bare = withoutCredentials(req);
		expect(JSON.stringify(bare)).not.toContain('sk_live_secret');
		expect(bare.tools[0]).not.toHaveProperty('headers');
		expect(bare.tools[0].allowed_tools).toEqual(req.tools[0].allowed_tools);
	});

	it('recognizes xAI\'s documented no-credentials 401 (recorded 2026-12-19) and nothing else', () => {
		expect(isDocumentedNoKey401(401, { code: 'unauthenticated:no-credentials', error: 'No credentials presented.' })).toBe(true);
		expect(isDocumentedNoKey401(400, { code: 'unauthenticated:no-credentials' })).toBe(false);
		expect(isDocumentedNoKey401(401, { error: 'bad gateway' })).toBe(false);
	});

	it('reads the run id, last status and links from the server\'s own mcp_call output strings', () => {
		const glb = 'https://three.ws/cdn/forged/lantern.glb';
		const output = [
			{ type: 'mcp_call', name: 'run_workflow', server_label: 'three-ws', arguments: `{"workflow_id":"${ID}"}`, output: `Workflow run 11111111-2222-4333-8444-555555555555 (Prompt to GLB): running.\n- Text prompt: done\n- Generate 3D: running. Queued for a GPU\nStill running. Call workflow_run_status with run_id "11111111-2222-4333-8444-555555555555" in about 5 seconds.` },
			{ type: 'mcp_call', name: 'three-ws.workflow_run_status', server_label: 'three-ws', arguments: '{}', output: `Workflow run 11111111-2222-4333-8444-555555555555 (Prompt to GLB): done.\nOutputs:\n- Export: lantern.glb ${glb}\nDone. Give the user the output links above.` },
			{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `Your lantern is ready: ${glb}` }] },
		];
		expect(workflowRunReport(output)).toEqual({ runId: '11111111-2222-4333-8444-555555555555', status: 'done', links: [glb], runCalls: 1, statusCalls: 1 });
	});

	it('reports no run when Grok never called run_workflow', () => {
		expect(workflowRunReport([{ type: 'message', role: 'assistant', content: [] }])).toEqual({ runId: null, status: null, links: [], runCalls: 0, statusCalls: 0 });
	});
});

// The teams server needs an account for every tool (order 454 recheck,
// 2026-12-19). A keyless Grok call proves its schemas load at xAI and that the
// tool answers with this server's own sign-in, as the connector probe expects.
describe('the teams server', () => {
	const signIn = 'https://three.ws/api/mcp-studio/teams?auth=oauth';
	const call = (name, output) => ({ type: 'mcp_call', name, output });

	it('takes --server mcp-studio-teams with a prompt that asks for list_my_models', () => {
		const args = parseArgs(['--server', 'mcp-studio-teams']);
		expect(args.server).toBe('mcp-studio-teams');
		expect(args.prompt).toMatch(/list_my_models/);
		expect(buildRequest(args).tools[0].server_url).toBe('https://three.ws/api/mcp-studio/teams');
	});

	it('keeps a prompt the caller gives', () => {
		expect(parseArgs(['--server', 'mcp-studio-teams', '--prompt', 'hi']).prompt).toBe('hi');
	});

	it('passes when list_my_models answered with the sign-in URL of this server', () => {
		const r = signInCallReport([call('list_my_models', `Sign in to use three.ws 3D Studio. OAuth sign-in at ${signIn}, or create an API key.`)], signIn);
		expect(r.problems).toEqual([]);
		expect(r.call.name).toBe('list_my_models');
	});

	it('accepts the label-prefixed tool name xAI may report', () => {
		expect(signInCallReport([call('three-ws.list_my_models', `sign-in at ${signIn}`)], signIn).problems).toEqual([]);
	});

	it('fails when the tool was never called', () => {
		expect(signInCallReport([], signIn).problems).toEqual(['no mcp_call to list_my_models in response.output']);
	});

	it('fails when the answer is not this server\'s sign-in', () => {
		const r = signInCallReport([call('list_my_models', 'Here are your models: none yet.')], signIn);
		expect(r.problems).toEqual([`list_my_models did not answer with the sign-in URL ${signIn}`]);
	});
});
