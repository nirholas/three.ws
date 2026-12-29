// The dry run is meant to be read and shared, so it must never carry a key.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./index.mjs', import.meta.url));
const dryRun = (env) => execFileSync(process.execPath, [script, '--dry-run', 'a red cube'], { env, encoding: 'utf8' });

test('the dry run shows where the three.ws key goes, not the key', () => {
	const out = dryRun({ THREE_WS_API_KEY: 'placeholder-not-a-key', XAI_API_KEY: 'another-placeholder' });
	assert.doesNotMatch(out, /placeholder/);
	const body = JSON.parse(out.slice(out.indexOf('{')));
	assert.equal(body.tools[0].authorization, '<THREE_WS_API_KEY>');
	assert.match(body.input[0].content, /a red cube/);
});

test('without a key the dry run shows a request without authorization', () => {
	assert.doesNotMatch(dryRun({}), /authorization/);
});
