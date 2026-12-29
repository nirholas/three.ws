// scripts/live-bot-run.mjs against stand-ins for the xAI API and the studio (no network, no keys, nothing spent):
// signed links the bot uses must not reach the transcripts it writes.
//   node --test tests/live-bot-run.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const SCRIPT = fileURLToPath(new URL('../scripts/live-bot-run.mjs', import.meta.url));
const signed = (path, secret) =>
	`https://files.example/${path}?X-Amz-Credential=${secret}cred%2F20261219&X-Amz-Security-Token=${secret}session&X-Amz-Signature=${secret}signature`;

// Replaces fetch() in the script's process: the model calls create_model with a link of its own making,
// then replies with the studio's signed link, a viewer link that carries it, and another made-up one.
const STANDINS = `
const real = ${JSON.stringify(signed('real.glb', 'SECRET'))};
const madeUpArg = ${JSON.stringify(signed('arg.png', 'SECRET'))};
const madeUpReply = ${JSON.stringify(signed('reply.glb', 'SECRET'))};
const viewer = 'https://three.ws/viewer?src=' + encodeURIComponent(real) + '&name=bottle';
const reply = 'Done: "' + real + '"\\nViewer: ' + viewer + '\\nAlso ' + madeUpReply + '\\nThe end.';
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
let turn = 0;
globalThis.fetch = async (url, init) => {
	const body = JSON.parse(init.body);
	if (String(url).startsWith('https://api.x.ai/')) {
		const output = turn++ === 0
			? [{ type: 'function_call', name: 'create_model', call_id: 'c1', arguments: JSON.stringify({ prompt: 'say "' + madeUpArg + '"', style: madeUpArg }) }]
			: [{ type: 'message', content: [{ type: 'output_text', text: reply }] }];
		return json({ id: 'r' + turn, output, usage: { cost_in_usd_ticks: 1 } });
	}
	if (body.method === 'tools/list') return json({ result: { tools: [{ name: 'create_model', description: 'd', inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, style: { enum: ['clay'] } } } }] } });
	return json({ result: { content: [{ type: 'text', text: 'GLB: ' + real + '\\nViewer: ' + viewer }], structuredContent: { status: 'done', glb_url: real } } });
};
`;

test('signed links are redacted everywhere in the transcripts, and still checked', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'live-bot-run-'));
	try {
		const standins = join(dir, 'standins.mjs');
		await writeFile(standins, STANDINS);
		const out = join(dir, 'out');
		await promisify(execFile)(process.execPath, ['--import', pathToFileURL(standins).href, SCRIPT, '--only', '3d-studio:1', '--out', out], {
			env: { ...process.env, XAI_API_KEY: 'test', THREEWS_API_KEY: 'test', STUDIO_URL: 'https://studio.example/mcp' },
		});
		const files = await readdir(out);
		assert.deepEqual(files.sort(), ['3d-studio-1.json', 'summary.json', 'summary.md']);
		for (const f of files) {
			const text = await readFile(join(out, f), 'utf8');
			const at = text.indexOf('SECRET');
			assert.equal(at, -1, `${f}: ${text.slice(Math.max(0, at - 200), at + 40)}`);
		}
		const log = JSON.parse(await readFile(join(out, '3d-studio-1.json'), 'utf8'));
		// The rest of the text is kept.
		assert.match(log.replies[0], /^Done: "https:\/\/files\.example\/real\.glb\?X-Amz-Credential=<redacted>&.*"\nViewer: .*&name=bottle\nAlso .*\nThe end\.$/);
		assert.equal(log.turns[1].text, log.replies[0]);
		assert.match(log.tool_calls[0].args.prompt, /^say "https:.*"$/);
		// The checks compare the links as they were, before anything is redacted.
		assert.equal(log.checks.invented_urls.length, 1);
		assert.match(log.checks.invented_urls[0], /reply\.glb/);
		assert.ok(log.checks.invented_arg_urls.length > 0);
		for (const u of log.checks.invented_arg_urls) assert.match(u, /arg\.png/);
		assert.equal(log.checks.pass, false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
