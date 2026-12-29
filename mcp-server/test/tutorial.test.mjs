// Runs the server from docs/tutorials/mcp-server-for-your-agent.md against a
// fake agent endpoint. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

const guide = readFileSync(
	new URL('../../docs/tutorials/mcp-server-for-your-agent.md', import.meta.url),
	'utf8',
);
// Steps 2 to 4 build api/mcp.js, one js block after another.
const source = guide
	.slice(guide.indexOf('\n## Step 2'), guide.indexOf('\n## Step 5'))
	.matchAll(/```js\n([\s\S]*?)```/g)
	.map((m) => m[1])
	.toArray()
	.join('\n');
const { default: handler } = await import(
	`data:text/javascript,${encodeURIComponent(source)}`
);

const sse = (...events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));

async function call(t, upstream, args = { agent_id: 'a', message: 'hi' }, name = 'chat_with_agent') {
	const fetchMock = t.mock.method(globalThis, 'fetch', async () => upstream());
	const req = Readable.from([
		Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })),
	]);
	req.method = 'POST';
	req.headers = {};
	let body;
	const res = {
		setHeader() {},
		status() { return this; },
		json(value) { body = value; },
		end(text) { body = JSON.parse(text); },
	};
	await handler(req, res);
	return { body, calls: fetchMock.mock.callCount() };
}

test('returns the agent reply', async (t) => {
	const { body } = await call(t, () => sse({ type: 'done', reply: 'hello' }));
	assert.deepEqual(body.result, { content: [{ type: 'text', text: 'hello' }], isError: false });
});

const failures = {
	'an error status': [() => new Response('timeout', { status: 504 }), /agent endpoint 504: timeout/],
	'an error event': [() => sse({ type: 'error', message: 'cut off' }), /agent stream error: cut off/],
	'an empty reply': [() => sse({ type: 'done', reply: '' }), /empty response/],
	'a timeout': [() => { throw new DOMException('timed out', 'TimeoutError'); }, /timed out/],
	'a timeout while the reply streams': [
		() => new Response(new ReadableStream({
			start: (c) => c.error(new DOMException('timed out', 'TimeoutError')),
		})),
		/timed out/,
	],
};
for (const [name, [upstream, text]] of Object.entries(failures)) {
	test(`${name} from the agent is a tool result with isError`, async (t) => {
		const { body } = await call(t, upstream);
		assert.equal(body.error, undefined);
		assert.equal(body.result.isError, true);
		assert.match(body.result.content[0].text, text);
	});
}

test('bad arguments and unknown tools stay JSON-RPC errors', async (t) => {
	for (const args of [[{ message: 'hi' }], [{ agent_id: 'a' }], [undefined, 'other']]) {
		const { body, calls } = await call(t, () => sse(), ...args);
		assert.equal(body.error.code, -32602);
		assert.equal(body.result, undefined);
		assert.equal(calls, 0);
		t.mock.restoreAll();
	}
});
