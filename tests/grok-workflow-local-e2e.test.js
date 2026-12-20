// The local Grok workflow harness (scripts/grok-workflow-local-e2e.mjs): the
// conversation loop on the xAI Responses API function-calling shapes
// (https://docs.x.ai/developers/tools/function-calling), and the pass rule
// that reads the run's state from the server's answers, never Grok's prose.
import { describe, expect, it } from 'vitest';
import { converse, finalText, functionCalls, parseArgs, pickKey, runReport, toFunctionTools } from '../scripts/grok-workflow-local-e2e.mjs';
import { WORKFLOW_TOOL_DEFS } from '../api/_lib/workflow-runner/agent-tools.js';

const call = (name, args, id) => ({ type: 'function_call', name, arguments: JSON.stringify(args), call_id: id, id: `fc_${id}`, status: 'completed' });
const message = (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });

describe('toFunctionTools', () => {
	it('turns the three workflow tools into documented function tools', () => {
		const tools = toFunctionTools(WORKFLOW_TOOL_DEFS);
		expect(tools.map((t) => t.name)).toEqual(['list_workflows', 'run_workflow', 'workflow_run_status']);
		for (const t of tools) {
			expect(t.type).toBe('function');
			expect(t.parameters.type).toBe('object');
			expect(t.description.length).toBeGreaterThan(20);
		}
	});
});

describe('reading a response', () => {
	it('picks out function calls and the final text', () => {
		const output = [{ type: 'reasoning', summary: [] }, call('list_workflows', {}, 'a'), message('Done: https://x/fox.glb')];
		expect(functionCalls(output).map((c) => c.name)).toEqual(['list_workflows']);
		expect(finalText(output)).toBe('Done: https://x/fox.glb');
		expect(finalText(undefined)).toBe('');
	});
});

describe('converse', () => {
	it('runs each call, sends results back with the previous output, and stops on a plain answer', async () => {
		const bodies = [];
		const replies = [
			{ id: 'resp_1', model: 'grok-4.7', created_at: 1766181444, output: [call('list_workflows', {}, 'a')], usage: { input_tokens: 10, output_tokens: 2 } },
			{ output: [call('run_workflow', { workflow_id: 'w1' }, 'b')], usage: { input_tokens: 20, output_tokens: 3 } },
			{ output: [message('Your fox is at https://three.ws/fox.glb')], usage: { input_tokens: 30, output_tokens: 4 } },
		];
		const send = async (body) => {
			bodies.push(structuredClone(body));
			return replies[bodies.length - 1];
		};
		const execute = async (name) =>
			name === 'run_workflow'
				? { text: 'Run r1 finished.', structured: { run_id: 'r1', status: 'done', outputs: [{ url: 'https://three.ws/fox.glb' }] } }
				: { text: '1 workflow: Fox to GLB (w1)', structured: { workflows: [{ id: 'w1' }] } };
		const r = await converse({ send, execute, model: 'grok-4.7', prompt: 'run it', tools: [], maxTurns: 6 });

		expect(r.finished).toBe(true);
		expect(r.turns).toBe(3);
		expect(r.text).toBe('Your fox is at https://three.ws/fox.glb');
		expect(bodies[1].input.at(-1)).toEqual({ type: 'function_call_output', call_id: 'a', output: '1 workflow: Fox to GLB (w1)' });
		expect(bodies[2].input.filter((i) => i.type === 'function_call').map((i) => i.call_id)).toEqual(['a', 'b']);
		expect(r.usages).toHaveLength(3);
		expect(r.responses).toHaveLength(3);
		expect(r.responses[2].output[0].content[0].text).toBe('Your fox is at https://three.ws/fox.glb');
		expect(runReport(r.calls)).toEqual({ runCalls: 1, statusCalls: 0, listCalls: 1, runId: 'r1', status: 'done', links: ['https://three.ws/fox.glb'] });
	});

	it('answers unparseable arguments without executing, and reports an exhausted turn budget', async () => {
		let executed = 0;
		const send = async () => ({ output: [{ type: 'function_call', name: 'run_workflow', arguments: '{oops', call_id: 'x' }] });
		const r = await converse({ send, execute: async () => (executed++, { text: '', structured: null }), model: 'm', prompt: 'p', tools: [], maxTurns: 2 });
		expect(executed).toBe(0);
		expect(r.finished).toBe(false);
		expect(r.calls[0].text).toMatch(/not valid JSON/);
	});
});

describe('runReport', () => {
	it('takes the last status from the server and no link Grok invented', () => {
		const calls = [
			{ name: 'run_workflow', structured: { run_id: 'r2', status: 'running', outputs: [] } },
			{ name: 'workflow_run_status', structured: { run_id: 'r2', status: 'done', outputs: [{ url: 'https://three.ws/a.glb' }] } },
		];
		expect(runReport(calls)).toMatchObject({ runId: 'r2', status: 'done', statusCalls: 1, links: ['https://three.ws/a.glb'] });
		expect(runReport([])).toMatchObject({ runId: null, status: null, links: [] });
	});
});

describe('parseArgs', () => {
	it('defaults to the house Grok model and bounds the turn budget', () => {
		expect(parseArgs([])).toMatchObject({ dryRun: false, model: 'grok-4.7', maxTurns: 6 });
		expect(parseArgs(['--dry-run', '--max-turns', '3'])).toMatchObject({ dryRun: true, maxTurns: 3 });
		expect(() => parseArgs(['--max-turns', '40'])).toThrow(/1 to 12/);
	});
});

describe('pickKey', () => {
	it('skips an unexpanded $REFERENCE that node --env-file leaves in place', () => {
		expect(pickKey({ XAI_INTERNAL_KEY: '$XAI_API_KEY', XAI_API_KEY: 'xai-real' })).toBe('xai-real');
		expect(pickKey({ XAI_INTERNAL_KEY: 'xai-internal', XAI_API_KEY: 'xai-other' })).toBe('xai-internal');
		expect(pickKey({ GROK_API_KEY: 'xai-grok' })).toBe('xai-grok');
		expect(pickKey({})).toBe('');
	});
});

it('keeps each xAI response id for the evidence file', async () => {
	const send = async () => ({ id: 'resp_abc', model: 'grok-4.7', created_at: 1766181444, status: 'completed', usage: { input_tokens: 5 }, output: [message('hi')] });
	const r = await converse({ send, execute: async () => ({ text: '', structured: null }), model: 'grok-4.7', prompt: 'p', tools: [], maxTurns: 1 });
	expect(r.responses).toEqual([{ id: 'resp_abc', model: 'grok-4.7', created_at: 1766181444, status: 'completed', usage: { input_tokens: 5 }, output: [message('hi')] }]);
});
