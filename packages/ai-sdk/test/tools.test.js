// Tests run against the LIVE three.ws API (https://three.ws), with no mocks.
// `render` and `agentChat` hit free, stable endpoints and assert a real success.
// `forge`/`rig` hit the free generation path, which can fail independently of
// this package (queue load, an outage), so those two assert a well-formed result
// shape either way. `animate` is paid and x402-gated; it asserts the real
// PaymentRequired challenge comes back unpaid, since this package must never sign
// a payment itself.
//
// forge, rig and render need a free three.ws account: set THREE_WS_API_KEY to
// run them signed in. Without it, render must come back as the studio's
// sign_in_required refusal (signInRequired: true), never as a silent failure.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThreeWsTools } from '../src/index.js';

const DUCK_GLB = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Duck/glTF-Binary/Duck.glb';

const API_KEY = process.env.THREE_WS_API_KEY || undefined;
const tools = createThreeWsTools({ apiKey: API_KEY });

test('render: turntable preview of a public GLB', async () => {
	const result = await tools.render.execute({ glbUrl: DUCK_GLB, views: ['front'], size: 256 });
	if (!API_KEY && !result.ok) {
		assert.equal(result.signInRequired, true);
		assert.match(result.error, /api-keys/);
		return;
	}
	assert.equal(result.ok, true);
	assert.match(result.text, /Rendered this model/);
});

test('agentChat: the default agent replies to a message', async (t) => {
	let result;
	try {
		result = await tools.agentChat.execute({ message: 'Reply with exactly the word: pong' });
	} catch (err) {
		if (!/\b503\b|capacity|overloaded/i.test(err.message)) throw err;
		return t.skip(`three.ws chat is busy: ${err.message}`);
	}
	assert.equal(result.ok, true);
	assert.equal(typeof result.reply, 'string');
	assert.ok(result.reply.length > 0);
});

test('forge: generates a model from text, or reports the real failure', async () => {
	const result = await tools.forge.execute({ prompt: 'a small red toy cube', tier: 'draft' });
	assert.equal(typeof result.ok, 'boolean');
	if (result.ok) assert.equal(typeof result.text, 'string');
	else assert.equal(typeof result.error, 'string');
});

test('rig: rigs a static GLB, or reports the real failure', async () => {
	const result = await tools.rig.execute({ glbUrl: DUCK_GLB });
	assert.equal(typeof result.ok, 'boolean');
	if (result.ok) assert.equal(typeof result.text, 'string');
	else assert.equal(typeof result.error, 'string');
});

test('animate: unpaid call returns a real x402 PaymentRequired challenge', async () => {
	const result = await tools.animate.execute({ glbUrl: DUCK_GLB, prompt: 'wave hello' });
	assert.equal(result.ok, false);
	assert.equal(result.paymentRequired, true);
	assert.ok(Array.isArray(result.challenge?.accepts) && result.challenge.accepts.length > 0);
});
