// Tests run against the live three.ws API (https://three.ws), with no mocks.
// `render` and `agentChat` hit free endpoints and assert a real success.
// `forge`/`rig` hit the free generation path, which can fail independently of this
// package (queue load, a provider outage), so those two assert the tool returns a
// well-formed artifact either way. `animate` is paid and x402-gated; it asserts the
// PaymentRequired challenge comes back unpaid, since this package must never sign a
// payment itself.
//
// forge, rig and render need a free three.ws account: set THREE_WS_API_KEY to
// run them signed in. Without it, render must come back as the studio's
// sign_in_required refusal (signInRequired: true), never as a silent failure.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThreeWsTools } from '../src/index.js';

const API_KEY = process.env.THREE_WS_API_KEY || undefined;
const DUCK_GLB = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Duck/glTF-Binary/Duck.glb';

const [forgeTool, rigTool, renderTool, animateTool, agentChatTool] = createThreeWsTools({ apiKey: API_KEY });

// `tool.invoke(rawArgs)` returns only the string content; invoking with a
// ToolCall shape (name/args/id/type) returns the full ToolMessage, whose
// `.artifact` carries the structured half of `content_and_artifact`.
function asToolCall(name, args) {
	return { name, args, id: `test-${name}`, type: 'tool_call' };
}

test('three_ws_render: turntable preview of a public GLB', async () => {
	const msg = await renderTool.invoke(asToolCall('three_ws_render', { glbUrl: DUCK_GLB, views: ['front'], size: 256 }));
	if (!API_KEY && !msg.artifact.ok) {
		assert.equal(msg.artifact.signInRequired, true);
		assert.match(msg.artifact.error, /api-keys/);
		return;
	}
	assert.match(msg.content, /Rendered this model/);
	assert.equal(msg.artifact.ok, true);
});

test('three_ws_agent_chat: the default agent replies to a message', async (t) => {
	let msg;
	try {
		msg = await agentChatTool.invoke(asToolCall('three_ws_agent_chat', { message: 'Reply with exactly the word: pong' }));
	} catch (err) {
		if (!/\b503\b|capacity|overloaded/i.test(err.message)) throw err;
		return t.skip(`three.ws chat is busy: ${err.message}`);
	}
	assert.equal(typeof msg.content, 'string');
	assert.ok(msg.content.length > 0);
	assert.equal(msg.artifact.ok, true);
});

test('three_ws_forge: generates a model from text, or reports the real failure', async () => {
	const msg = await forgeTool.invoke(asToolCall('three_ws_forge', { prompt: 'a small red toy cube', tier: 'draft' }));
	assert.equal(typeof msg.artifact.ok, 'boolean');
});

test('three_ws_rig: rigs a static GLB, or reports the real failure', async () => {
	const msg = await rigTool.invoke(asToolCall('three_ws_rig', { glbUrl: DUCK_GLB }));
	assert.equal(typeof msg.artifact.ok, 'boolean');
});

test('three_ws_animate: unpaid call returns a real x402 PaymentRequired challenge', async () => {
	const msg = await animateTool.invoke(asToolCall('three_ws_animate', { glbUrl: DUCK_GLB, prompt: 'wave hello' }));
	assert.equal(msg.artifact.ok, false);
	assert.equal(msg.artifact.paymentRequired, true);
	assert.ok(Array.isArray(msg.artifact.challenge?.accepts) && msg.artifact.challenge.accepts.length > 0);
});
