// The skill sandbox worker, run from its real source in a worker thread with a
// stubbed network: a handler can call `fetch` itself as well as `ctx.fetch`,
// both go out without cookies, and neither passes through the host. A handler
// the worker cannot find or load comes back as an error, not as silence.

import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';

const workerSrc = await readFile(new URL('../src/skills/sandbox-worker.js', import.meta.url), 'utf8');

// Browser worker globals on top of worker_threads. Node cannot import a blob:
// URL, so handler source is handed over as a data: URL.
const prelude = `
const { parentPort } = require('node:worker_threads');
globalThis.self = globalThis;
self.postMessage = (m) => parentPort.postMessage(m);
parentPort.on('message', (data) => self.onmessage({ data }));
self.Blob = class { constructor(parts) { this.text = parts.join(''); } };
URL.createObjectURL = (b) => 'data:text/javascript,' + encodeURIComponent(b.text);
URL.revokeObjectURL = () => {};
Object.defineProperty(self, 'fetch', {
	configurable: true,
	writable: true,
	value: async (url, init) => ({ url, credentials: init.credentials }),
});
`;

async function run(handlersSrc) {
	const worker = new Worker(`${prelude}\n${workerSrc}`, { eval: true });
	const messages = [];
	try {
		return await new Promise((resolve, reject) => {
			worker.on('error', reject);
			worker.on('message', (m) => {
				messages.push(m.type);
				if (m.type === 'invoke-result' || m.ok === false) resolve({ ...m, messages });
			});
			const skillURI = 'https://skills.example.com/demo/';
			worker.postMessage({ type: 'install', skillURI, handlersSrc });
			worker.postMessage({ type: 'invoke', invocationId: 1, skillURI, toolName: 'go', args: {}, skillBaseURI: skillURI });
		});
	} finally {
		await worker.terminate();
	}
}

describe('skill sandbox network access', () => {
	for (const call of ['fetch', 'ctx.fetch']) {
		it(`${call} reaches the network without cookies and without a host request`, async () => {
			const out = await run(
				`export async function go(_, ctx) { return ${call}('https://api.example.com/', { credentials: 'include' }); }`,
			);
			expect(out.error).toBeUndefined();
			expect(out.result).toEqual({ url: 'https://api.example.com/', credentials: 'omit' });
			expect(out.messages).toEqual(['install-ack', 'invoke-result']);
		});
	}
});

describe('skill sandbox handler errors', () => {
	it('answers a call for a function the module does not export', async () => {
		const out = await run('export async function goo() { return 1; }');
		expect(out.error).toMatch(/^No handler "go" in skill/);
	});

	it('reports a relative import as a failed install', async () => {
		const out = await run("import './util.js'; export async function go() { return 1; }");
		expect(out).toMatchObject({ type: 'install-ack', ok: false });
		expect(out.error).toBeTruthy();
	});
});
