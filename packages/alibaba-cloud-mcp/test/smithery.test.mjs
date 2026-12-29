import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadConfig } from '../src/dashscope.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const yaml = read('smithery.yaml');
// commandFunction is the last block of the file: a JavaScript arrow function.
const command = new Function(`return (${yaml.split('commandFunction: |')[1]})`)();

test('the Smithery command starts the server with the key and options from its form', () => {
	const { env } = command({ dashscopeApiKey: 'placeholder', region: 'cn', chatModel: 'qwen-max' });
	const config = loadConfig(env);
	assert.equal(config.apiKey, 'placeholder');
	assert.equal(config.chatModel, 'qwen-max');
	assert.match(config.baseUrl, /^https:\/\/dashscope\.aliyuncs\.com/);
	assert.deepEqual(command({ dashscopeApiKey: 'placeholder' }).env, { DASHSCOPE_API_KEY: 'placeholder' });
});

test('the Smithery form requires the key and covers every variable in server.json', () => {
	assert.match(yaml, /required: \[dashscopeApiKey\]/);
	for (const { name } of JSON.parse(read('server.json')).packages[0].environmentVariables) {
		assert.ok(yaml.includes(`${name}: config.`), name);
	}
});
