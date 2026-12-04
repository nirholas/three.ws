// POST /api/forge answers a prompt it has already made from its cache, in the
// same response: `status: "done"` with a `glb_url` and `job_id: null`. There is
// no job to poll. The bridge must take that result as finished instead of
// failing with "returned no job id", and must not poll for a job that does not
// exist. The response body below is the shape production returned on
// 2026-12-04 for a repeated prompt.
//
// A local HTTP server stands in for three.ws; nothing reaches the network.
// Each case runs in a child process because config.js reads env at import.
//
// Run: node --test packages/blender-mcp/test/forge-cached-result.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

const seen = [];
let server;
let base;

before(async () => {
	server = http.createServer((req, res) => {
		req.resume();
		req.on('end', () => {
			seen.push(`${req.method} ${req.url}`);
			if (req.url.startsWith('/api/forge') && req.method === 'POST') {
				res.writeHead(200, { 'content-type': 'application/json' });
				return res.end(
					JSON.stringify({
						job_id: null,
						creation_id: null,
						status: 'done',
						glb_url: `${base}/cdn/forge/0a9f1991a508/helmet.glb`,
						durable: true,
						cached: true,
						mode: 'text_to_3d',
						path: 'image',
						tier: 'standard',
						backend: 'nvidia',
						prompt: 'a weathered brass diving helmet',
					}),
				);
			}
			if (req.url.startsWith('/api/forge')) {
				res.writeHead(404, { 'content-type': 'application/json' });
				return res.end(JSON.stringify({ error: 'not_found', message: 'No such job.' }));
			}
			res.writeHead(404);
			res.end();
		});
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
	await new Promise((r) => server.close(r));
});

const FORGE_IMPORT = new URL('../src/tools/forge-import.js', import.meta.url).href;

function run(script) {
	const env = { ...process.env, THREE_WS_BASE: base, THREE_WS_API_KEY: 'sk_good' };
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env });
		let out = '';
		child.stdout.on('data', (c) => (out += c));
		child.stderr.on('data', (c) => (out += c));
		child.on('error', reject);
		child.on('close', () => {
			const line = out.trim().split('\n').pop();
			try {
				resolve(JSON.parse(line));
			} catch {
				reject(new Error(`child printed no JSON: ${out}`));
			}
		});
	});
}

test('a cached Forge result is taken as finished, with no poll for a missing job', async () => {
	seen.length = 0;
	const result = await run(`
		const { generateModel } = await import(${JSON.stringify(FORGE_IMPORT)});
		try {
			const r = await generateModel({ prompt: 'a weathered brass diving helmet' });
			console.log(JSON.stringify({ ok: true, glb_url: r.finished.glb_url, cached: r.finished.cached, job_id: r.submitted.job_id }));
		} catch (err) {
			console.log(JSON.stringify({ ok: false, code: err.code, message: err.message }));
		}`);
	assert.equal(result.ok, true, `generation failed: ${result.code} ${result.message}`);
	assert.equal(result.glb_url, `${base}/cdn/forge/0a9f1991a508/helmet.glb`);
	assert.equal(result.cached, true);
	assert.deepEqual(seen, ['POST /api/forge'], 'only the submit is sent; there is no job to poll');
});
