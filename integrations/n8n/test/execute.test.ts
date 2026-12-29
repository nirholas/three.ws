import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { ThreeWs } from '../nodes/ThreeWs/ThreeWs.node';

interface Run {
	nodeId?: string;
	runIndex?: number;
	prompts?: string[];
	operation?: string;
	resource?: string;
	/** The node was invoked directly by an agent, not run as a workflow step. */
	asTool?: boolean;
	/** n8n 1.x and early 2.x: the context has no isToolExecution. */
	olderN8n?: boolean;
}

/** Runs the node the way n8n does and returns the Idempotency-Key of every request. */
async function keysFor({
	nodeId = 'node-a',
	runIndex = 0,
	prompts = ['a clay teapot'],
	operation = 'generate',
	resource = 'model',
	asTool = false,
	olderN8n = false,
}: Run = {}) {
	const keys: string[] = [];
	const finished = { job_id: 'job-1', status: 'done', glb_url: 'https://x.test/made.glb' };
	const parameters = (i: number): Record<string, unknown> => ({
		resource,
		operation,
		prompt: prompts[i],
		imageUrl: 'https://x.test/teapot.png',
		glbUrl: 'https://x.test/teapot.glb',
		tier: 'draft',
		wait: false,
	});
	const context = {
		getInputData: () => prompts.map(() => ({ json: {} })),
		getNodeParameter: (name: string, i: number, fallback?: unknown) =>
			parameters(i)[name] ?? fallback,
		getNode: () => ({ id: nodeId, name: 'three.ws' }),
		getWorkflow: () => ({ id: 'wf1' }),
		getExecutionId: () => '42',
		getWorkflowDataProxy: () => ({ $runIndex: runIndex }),
		...(olderN8n ? {} : { isToolExecution: () => asTool }),
		// Every n8n version gives this to a workflow step and not to a tool call.
		...(asTool ? {} : { sendResponse: async () => {} }),
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async (_type: string, request: IHttpRequestOptions) => {
				keys.push((request.headers as Record<string, string>)['idempotency-key']);
				return { statusCode: 200, body: finished, headers: {} };
			},
		},
	};
	await new ThreeWs().execute.call(context as unknown as IExecuteFunctions);
	return keys;
}

describe.each([
	{ n8n: 'current n8n', olderN8n: false },
	{ n8n: 'n8n without isToolExecution', olderN8n: true },
])('idempotency key on $n8n', ({ olderN8n }) => {
	const keysOf = (run: Run = {}) => keysFor({ ...run, olderN8n });

	it.each(['generate', 'generateFromImage', 'rig'])(
		'repeats when n8n retries the same run of the node (%s)',
		async (operation) => {
			const first = await keysOf({ operation });
			expect(first[0]).toBeTruthy();
			expect(await keysOf({ operation })).toEqual(first);
		},
	);

	it('differs between two nodes in one execution', async () => {
		const [a] = await keysOf({ nodeId: 'node-a' });
		const [b] = await keysOf({ nodeId: 'node-b' });
		expect(a).not.toBe(b);
	});

	it('differs between the passes of a loop', async () => {
		const [first] = await keysOf({ runIndex: 0 });
		const [second] = await keysOf({ runIndex: 1 });
		expect(first).not.toBe(second);
	});

	it('differs between the items of one run', async () => {
		const keys = await keysOf({ prompts: ['a clay teapot', 'a brass lamp'] });
		expect(new Set(keys).size).toBe(2);
	});

	it.each(['generate', 'generateFromImage', 'rig'])(
		'repeats when n8n retries a tool call, which moves the run index on (%s)',
		async (operation) => {
			const first = await keysOf({ operation, asTool: true, runIndex: 0 });
			expect(first[0]).toBeTruthy();
			expect(await keysOf({ operation, asTool: true, runIndex: 1 })).toEqual(first);
		},
	);

	it('repeats for both the mesh and the rig when n8n retries an avatar tool call', async () => {
		const avatar = { resource: 'avatar', asTool: true };
		const first = await keysOf({ ...avatar, runIndex: 0 });
		expect(new Set(first).size).toBe(2);
		expect(await keysOf({ ...avatar, runIndex: 1 })).toEqual(first);
	});

	it('differs between tool calls that share a run index but ask for different models', async () => {
		const [teapot] = await keysOf({ asTool: true, prompts: ['a clay teapot'] });
		const [lamp] = await keysOf({ asTool: true, prompts: ['a brass lamp'] });
		expect(teapot).not.toBe(lamp);
	});

	it('differs between two tool nodes asked for the same model', async () => {
		const [a] = await keysOf({ asTool: true, nodeId: 'node-a' });
		const [b] = await keysOf({ asTool: true, nodeId: 'node-b' });
		expect(a).not.toBe(b);
	});
});
