/** The command line, the server and the MCP server as real processes, on a stand-in internet. */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fakeInternet = new URL('./support/fake-internet.js', import.meta.url).href;

let scratch;
let site;
let env;
let open = 0;
/** Most requests the site had open at once. */
let peak = 0;

before(async () => {
	scratch = await mkdtemp(join(tmpdir(), 'fleet-console-test-'));
	site = createServer((req, res) => {
		open += 1;
		peak = Math.max(peak, open);
		setTimeout(() => {
			open -= 1;
			res.writeHead(req.url === '/missing' ? 404 : 200).end();
		}, 50);
	});
	await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
	env = { PATH: process.env.PATH, FLEET_DATA_DIR: join(scratch, 'data'), FLEET_OWNER: 'someone', FAKE_SITE_PORT: String(site.address().port) };
});

after(async () => {
	site.close();
	await rm(scratch, { recursive: true, force: true });
});

const start = (file, args = [], extra = {}) => spawn(process.execPath, ['--import', fakeInternet, file, ...args], { env: { ...env, ...extra }, timeout: 30000 });

/** Run to the end, with `input` on stdin. */
async function run(file, args, { input = '', extra } = {}) {
	const child = start(join(root, 'src', file), args, extra);
	let stdout = '';
	let stderr = '';
	child.stdout.on('data', (chunk) => (stdout += chunk));
	child.stderr.on('data', (chunk) => (stderr += chunk));
	child.stdin.end(input);
	const [code] = await once(child, 'close');
	return { code, stdout, stderr };
}

/** Start a server, wait for its address, and stop it when `use` is done. */
async function withServer(file, extra, use) {
	const probe = createServer();
	await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
	const { port } = probe.address();
	await new Promise((resolve) => probe.close(resolve));
	const child = start(file, [], { PORT: String(port), ...extra });
	let log = '';
	try {
		await new Promise((resolve, reject) => {
			const onData = (chunk) => {
				log += chunk;
				if (log.includes('http://')) resolve();
			};
			child.stdout.on('data', onData);
			child.stderr.on('data', onData);
			child.on('close', () => reject(new Error(`server did not start: ${log}`)));
		});
		await use(`http://127.0.0.1:${port}`, () => log);
	} finally {
		child.kill();
	}
}

describe('command line', () => {
	it('finds what is broken, and exits 1', async () => {
		const { code, stdout } = await run('cli.js', ['scan', '--attention']);
		const { items } = JSON.parse(stdout);
		assert.equal(code, 1);
		assert.ok(items.some((item) => item.kind === 'deployment_down' && item.state === 'dns_failure'));
		assert.ok(items.some((item) => item.kind === 'package_unpublished' && item.target === 'never-published-widget'));
		assert.ok(items.some((item) => item.kind === 'dead_link' && item.target.endsWith('/missing')));
		assert.ok(items.every((item) => item.repo === 'bad-widget'));
	});

	it('prints a report and a full snapshot', async () => {
		const report = await run('cli.js', ['scan', '--top', '1']);
		assert.equal(report.code, 0);
		assert.match(report.stdout, /live deployments\s+1\/2/);
		assert.ok(!report.stdout.includes('good-widget'));
		const { stdout } = await run('cli.js', ['scan', '--json']);
		assert.equal(JSON.parse(stdout).repos.find((repo) => repo.name === 'good-widget').score, 100);
	});

	it('exits 2 when GitHub refused to answer and nothing was found, and says why', async () => {
		const { code, stdout, stderr } = await run('cli.js', ['scan', '--attention', '--owner', 'limited']);
		assert.partialDeepStrictEqual(JSON.parse(stdout), { count: 0, partial: true });
		assert.equal(code, 2);
		assert.match(stderr, /request budget ran out/);
		assert.match(stderr, /1 of 1 repositories could not be read in full/);
	});

	it('does not exit 0 when a scan stops half way', async () => {
		assert.deepEqual(await run('cli.js', ['scan', '--owner', 'silent']), { code: 2, stdout: '', stderr: '' });
		assert.equal((await run('cli.js', ['--help'])).code, 0);
	});

	it('keeps to FLEET_PROBE_CONCURRENCY for deployments and links together', async () => {
		peak = 0;
		await run('cli.js', ['scan'], { extra: { FLEET_PROBE_CONCURRENCY: '1' } });
		assert.equal(peak, 1);
	});

	it('exits 2 when it cannot scan, so that is not mistaken for a finding', async () => {
		for (const [args, extra] of [
			[['scan'], { FLEET_OWNER: '' }],
			[['scan', '--owner', 'nobody'], {}],
			[['scan', '--owner', '../up'], {}],
			[['scan', '--nonsense'], {}],
			[['scan', '--top', 'x'], {}],
			[['other'], {}]
		]) {
			const { code, stderr } = await run('cli.js', args, { extra });
			assert.equal(code, 2, args.join(' '));
			assert.match(stderr, /^fleet-console: /);
		}
	});
});

describe('server', () => {
	it('starts from a folder with a space in its name, and through a symlink', async () => {
		const copy = join(scratch, 'with space');
		await cp(join(root, 'src'), join(copy, 'src'), { recursive: true });
		await cp(join(root, 'package.json'), join(copy, 'package.json'));
		await symlink(join(copy, 'src'), join(scratch, 'link'));
		for (const file of [join(copy, 'src/server.js'), join(scratch, 'link/server.js')]) {
			await withServer(file, { FLEET_SCAN_ON_BOOT: 'false' }, async (base) => {
				assert.equal((await fetch(`${base}/healthz`)).status, 200, pathToFileURL(file).href);
			});
		}
	});

	it('takes the scan token only from the header', async () => {
		const extra = { FLEET_SCAN_TOKEN: 'scan-secret', FLEET_SCAN_ON_BOOT: 'false', FLEET_SCAN_INTERVAL_MS: '0' };
		await withServer(join(root, 'src/server.js'), extra, async (base, log) => {
			const post = (path, headers) => fetch(`${base}${path}`, { method: 'POST', headers });
			assert.equal((await post('/api/scan?token=scan-secret')).status, 401);
			assert.equal((await post('/api/scan', { authorization: 'Bearer wrong' })).status, 401);
			assert.equal((await post('/api/scan', { authorization: 'Bearer scan-secret' })).status, 202);
			assert.ok(!log().includes('scan-secret'));
		});
	});

	it('answers 400 to an address it cannot decode', async () => {
		await withServer(join(root, 'src/server.js'), { FLEET_SCAN_ON_BOOT: 'false' }, async (base) => {
			for (const path of ['/r/%E0%A4%A', '/badge/%ZZ.svg', '/badge/%ZZ/deployment.svg', '/api/repo/%']) {
				assert.equal((await fetch(`${base}${path}`)).status, 400, path);
			}
		});
	});

	it('refuses a malformed GitHub token without repeating it', async () => {
		for (const name of ['GITHUB_TOKEN', 'GH_TOKEN']) {
			for (const [file, args, expected] of [['server.js', [], 1], ['cli.js', ['scan'], 2]]) {
				const { code, stdout, stderr } = await run(file, args, { extra: { [name]: 'ghp_FIRST\nghp_SECOND' } });
				assert.equal(code, expected, file);
				assert.match(stderr, /GITHUB_TOKEN or GH_TOKEN contains/);
				assert.doesNotMatch(stdout + stderr, /FIRST|SECOND/);
			}
		}
		assert.equal((await run('cli.js', ['scan'], { extra: { GITHUB_TOKEN: 'ghp_FINE\n' } })).code, 0);
	});

	it('says in one line that the port is taken', async () => {
		const { code, stderr } = await run('server.js', [], { extra: { PORT: String(site.address().port), FLEET_SCAN_ON_BOOT: 'false' } });
		assert.equal(code, 1);
		assert.match(stderr, /^\[fleet-console\] failed to start: .*EADDRINUSE.*\n$/);
	});

	it('refuses to start without an owner', async () => {
		const { code, stderr } = await run('server.js', [], { extra: { FLEET_OWNER: '' } });
		assert.equal(code, 1);
		assert.match(stderr, /FLEET_OWNER/);
	});
});

describe('MCP server', () => {
	const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
	const lines = (messages) => messages.map((message) => `${JSON.stringify(message)}\n`).join('');
	const answers = async (messages, extra) => {
		const { code, stdout } = await run('mcp.js', [], { input: lines(messages), extra });
		assert.equal(code, 0);
		return stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
	};
	const value = (answer) => JSON.parse(answer.result.content[0].text);

	before(() => run('cli.js', ['scan']));

	it('answers every call even when input closes at once', async () => {
		const replies = await answers([call(1, 'fleet_summary'), call(2, 'fleet_attention', { limit: 1 }), call(3, 'fleet_repo', { name: 'bad-widget' }), call(4, 'fleet_search', { query: 'good' })]);
		const byId = new Map(replies.map((reply) => [reply.id, reply]));
		assert.equal(byId.size, 4);
		assert.equal(value(byId.get(1)).repos, 2);
		assert.equal(value(byId.get(2)).items.length, 1);
		assert.equal(value(byId.get(3)).name, 'bad-widget');
		assert.equal(value(byId.get(4)).repos[0].name, 'good-widget');
	});

	it('says when a list of problems comes from a partial scan', async () => {
		await run('cli.js', ['scan', '--owner', 'limited']);
		const [reply] = await answers([call(1, 'fleet_attention')], { FLEET_OWNER: 'limited' });
		assert.partialDeepStrictEqual(value(reply), { partial: true, total: 0 });
		assert.ok(value(reply).partialDetail.length > 0);
	});

	it('refuses a console address with a password without repeating it', async () => {
		for (const url of ['http://user:hunter2@127.0.0.1:1', 'http://user:hunter2@:bad']) {
			const [reply] = await answers([call(1, 'fleet_summary')], { FLEET_CONSOLE_URL: url });
			assert.equal(reply.result.isError, true);
			assert.match(reply.result.content[0].text, /FLEET_CONSOLE_URL/);
			assert.doesNotMatch(reply.result.content[0].text, /hunter2/);
		}
	});

	it('waits for a slow console after input closes', async () => {
		const snapshot = { owner: 'slow', repos: [], summary: { repos: 0 } };
		const slow = createServer((req, res) => setTimeout(() => res.end(JSON.stringify(snapshot)), 300));
		await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
		// Without the stand-in internet, because this one uses the real fetch.
		const child = spawn(process.execPath, [join(root, 'src/mcp.js')], { env: { PATH: process.env.PATH, FLEET_CONSOLE_URL: `http://127.0.0.1:${slow.address().port}` } });
		let stdout = '';
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stdin.end(lines([call(1, 'fleet_summary')]));
		await once(child, 'close');
		slow.close();
		assert.equal(value(JSON.parse(stdout)).owner, 'slow');
	});

	it('agrees to the protocol version the client asks for, when it knows it', async () => {
		const asked = ['2024-11-05', '2025-06-18', '2025-11-25', '1999-01-01'];
		const replies = await answers(asked.map((protocolVersion, id) => ({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion } })));
		assert.deepEqual(replies.sort((a, b) => a.id - b.id).map((reply) => reply.result.protocolVersion), ['2024-11-05', '2025-06-18', '2025-11-25', '2025-11-25']);
	});

	it('handles notifications, batches, bad input and bad limits', async () => {
		const limits = [-5, 0, 'x', 1e9];
		const replies = await answers([
			{ jsonrpc: '2.0', method: 'notifications/initialized' },
			[{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'nope' }],
			null,
			call('unknown', 'nope'),
			...limits.map((limit) => call(`limit ${limit}`, 'fleet_attention', { limit }))
		]);
		assert.equal(replies.length, 3 + limits.length);
		assert.deepEqual(replies.find(Array.isArray).map((reply) => reply.error?.code ?? 'ok'), ['ok', -32601]);
		assert.equal(replies.find((reply) => reply.id === null).error.code, -32600);
		assert.equal(replies.find((reply) => reply.id === 'unknown').result.isError, true);
		for (const limit of limits) assert.ok(value(replies.find((reply) => reply.id === `limit ${limit}`)).items.length >= 1, String(limit));
	});
});
