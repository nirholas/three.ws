// Connects a real MCP client to the server in memory. No network, no wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildServer } from '../src/index.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json'));
const readme = read('../README.md');

const client = new Client({ name: 'test', version: '1.0.0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([client.connect(a), (await buildServer()).connect(b)]);
const { tools } = await client.listTools();
test.after(() => client.close());

test('reports the package version', () => {
	assert.equal(client.getServerVersion().version, pkg.version);
});

test('every tool has a unique name, a title, a description and explicit hints', () => {
	assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
	for (const t of tools) {
		assert.ok(t.title && t.description, t.name);
		assert.equal(t.inputSchema.type, 'object', t.name);
		for (const hint of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
			assert.equal(typeof t.annotations[hint], 'boolean', `${t.name} ${hint}`);
		}
	}
});

test('the README lists exactly these tools, each with a price', () => {
	const rows = [...readme.matchAll(/^\|\s*`([a-z0-9_]+)`\s*\|([^|]*)\|/gm)].filter(([, , price]) => /\$|free/i.test(price));
	assert.deepEqual(rows.map((r) => r[1]).sort(), tools.map((t) => t.name).sort());
});

test('docs/mcp-tools.md lists only tools this server has', () => {
	const guide = read('../../docs/mcp-tools.md');
	const start = guide.indexOf('\n## Agent & commerce tools');
	const section = guide.slice(start, guide.indexOf('\n## ', start + 1));
	const listed = [...section.matchAll(/^\|([^|]*)\|/gm)].flatMap(([, cell]) => [...cell.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1]));
	assert.ok(listed.length > 0);
	const names = new Set(tools.map((t) => t.name));
	assert.deepEqual(listed.filter((name) => !names.has(name)), []);
});

test('the hire receipt is served', async () => {
	const { contents } = await client.readResource({ uri: 'ui://three-ws-commerce/hire-receipt.html' });
	assert.ok(contents[0].text.startsWith('<!doctype html>'));
});
