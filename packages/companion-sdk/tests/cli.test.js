import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parseArgs, numberOption, printable, createMacSpeaker } from '../src/cli-helpers.js';

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const TOKEN = 'cmp_good_token_1234567890';

// A small stand-in for the companion API.
let requests = [];
let sourceOk = true;
let listed;
const server = createServer(async (req, res) => {
	let body = '';
	for await (const chunk of req) body += chunk;
	requests.push({ method: req.method, url: req.url, body: body && JSON.parse(body) });
	const reply = (status, data) => {
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(data));
	};
	if (req.headers.authorization !== `Bearer ${TOKEN}`) {
		reply(401, { error: 'unauthorized', error_description: 'unknown bridge token' });
	} else if (req.url.startsWith('/api/companion/stream')) {
		res.writeHead(200, { 'content-type': 'text/event-stream' });
		res.write('event: hello\ndata: {"threshold":60}\n\n');
		res.write(`event: delivery\ndata: ${JSON.stringify({ id: 'e1', speaker: 'Sarah', spoken_line: 'At the \u001b[31mdoor', created_at: '2025-03-10T12:00:00.000Z' })}\n\n`);
	} else if (req.url === '/api/companion/ingest') {
		reply(200, { event: { importance: 65, delivered: true, line: 'CI says: done', reason: 'test' } });
	} else if (req.url.startsWith('/api/companion/events?')) {
		reply(200, { threshold: 55, events: [{ id: 'e1', importance: 88, sender: 'Sarah', title: listed, created_at: '2025-03-10T12:00:00.000Z' }] });
	} else if (req.url === '/api/companion/poll') {
		reply(200, { sources: [{ kind: 'telegram', label: 'bot', ok: sourceOk, ingested: 2, error: 'expired' }] });
	} else reply(200, {});
});

let dir;
let env;

function start(args, extra = {}) {
	const child = spawn(process.execPath, [CLI, ...args], { env: { ...env, ...extra } });
	const out = { stdout: '', stderr: '', code: null };
	child.stdout.on('data', (d) => { out.stdout += d; });
	child.stderr.on('data', (d) => { out.stderr += d; });
	const done = new Promise((resolve) => {
		child.on('close', (code) => resolve({ ...out, code }));
	});
	return { child, out, done };
}
async function until(check) {
	for (let i = 0; i < 400; i += 1) {
		if (check()) return;
		await new Promise((resolve) => { setTimeout(resolve, 10); });
	}
	assert.fail('timed out waiting');
}
const run = (args, extra) => start(args, extra).done;

before(async () => {
	await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
	dir = mkdtempSync(join(tmpdir(), 'companion-cli-'));
	env = {
		PATH: process.env.PATH,
		COMPANION_CONFIG: join(dir, 'companion.json'),
		COMPANION_API_BASE: `http://127.0.0.1:${server.address().port}`,
		COMPANION_TOKEN: TOKEN,
	};
});
after(() => {
	server.closeAllConnections();
	server.close();
	rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
	requests = [];
	sourceOk = true;
	listed = 'At the door';
});

describe('companion command', () => {
	it('sends a message', async () => {
		const { code, stdout } = await run(['send', '-5 degrees outside', '--from', 'CI', '--body=--quoted', '--priority', 'high']);
		assert.equal(code, 0);
		assert.match(stdout, /Delivered · score 65/);
		assert.deepEqual(requests[0].body, { title: '-5 degrees outside', body: '--quoted', sender: 'CI', priority: 'high' });
	});

	it('refuses a mistyped option before contacting anything', async () => {
		for (const option of ['--redcat', '--redact=yes', '--body', '-h']) {
			const { code, stderr } = await run(['send', 'hello', option]);
			assert.equal(code, 1);
			assert.match(stderr, /Unknown option|takes no value|needs a value/);
		}
		assert.equal(requests.length, 0);
	});

	it('refuses text it would otherwise drop', async () => {
		for (const args of [['send', 'Build', 'finished'], ['score', 'Build', 'finished'], ['list', 'all']]) {
			const { code, stderr } = await run(args);
			assert.equal(code, 1);
			assert.match(stderr, /Unexpected argument: (finished|all)\. Put quotes/);
		}
		assert.equal(requests.length, 0);
	});

	it('logs in against the configured API and stores a working token only', async () => {
		const bad = await run(['login'], { COMPANION_TOKEN: 'cmp_wrong' });
		assert.equal(bad.code, 1);
		assert.match(bad.stderr, /refused: unknown bridge token/);
		assert.ok(!existsSync(env.COMPANION_CONFIG));

		const good = await run(['login']);
		assert.equal(good.code, 0);
		assert.equal(requests.length, 2);
		const stored = JSON.parse(readFileSync(env.COMPANION_CONFIG, 'utf8'));
		assert.equal(stored.token, TOKEN);
		assert.equal(stored.threshold, 55);
		assert.ok(!(good.stdout + good.stderr).includes(TOKEN));

		assert.equal(stored.apiBase, env.COMPANION_API_BASE);

		// Without the variables, the token still goes only to the server it was checked against.
		const later = await run(['list'], { COMPANION_TOKEN: '', COMPANION_API_BASE: '' });
		assert.equal(later.code, 0);
		assert.match(later.stdout, /88 {2}held .*Sarah: At the door/);
	});

	it('logs in with either name of the token variable', async () => {
		const { code } = await run(['login'], { COMPANION_TOKEN: '', THREEWS_COMPANION_TOKEN: `${TOKEN}\n` });
		assert.equal(code, 0);
		assert.equal(JSON.parse(readFileSync(env.COMPANION_CONFIG, 'utf8')).token, TOKEN);
	});

	it('doctor does not print a token that holds a line break', async () => {
		const { code, stdout, stderr } = await run(['doctor'], { COMPANION_TOKEN: 'cmp_SECRET123\nX=1' });
		assert.equal(code, 1);
		assert.match(stderr, /bridge token/);
		assert.doesNotMatch(stdout + stderr, /SECRET/);
		assert.equal(requests.length, 0);
	});

	it('doctor never prints any of the token, and fails when a source does', async () => {
		const fine = await run(['doctor']);
		assert.equal(fine.code, 0);
		assert.match(fine.stdout, /token {6}set\n/);
		assert.ok(!fine.stdout.includes('7890'));
		sourceOk = false;
		const failing = await run(['doctor']);
		assert.equal(failing.code, 1);
		assert.match(failing.stdout, /error: expired/);
		assert.equal((await run(['check'])).code, 1);
	});

	it('streams, marks as delivered and prints no control codes', async () => {
		const { child, out, done } = start(['stream']);
		await until(() => requests.some((r) => r.method === 'PATCH'));
		child.kill('SIGINT');
		assert.equal((await done).code, 0);
		assert.match(out.stdout, /Sarah: At the {2}\[31mdoor/);
		assert.equal(requests.find((r) => r.method === 'PATCH').url, '/api/companion/events/e1');
	});

	it('ends the stream with an error when the token is refused', async () => {
		const { code, stderr } = await run(['stream'], { COMPANION_TOKEN: 'cmp_wrong' });
		assert.equal(code, 1);
		assert.match(stderr, /token was refused/);
	});

	it('scores without a token or a network', async () => {
		const { code, stdout } = await run(['score', 'Your verification code is 1234', '--lane', 'email'], { COMPANION_TOKEN: '', COMPANION_CONFIG: '/nonexistent' });
		assert.equal(code, 0);
		assert.match(stdout, /^70\n.*\n.*\n {2}signals: security_code\n$/);
		assert.equal(requests.length, 0);
	});

	it('exits non-zero without a command and for an unknown one', async () => {
		assert.equal((await run([])).code, 1);
		assert.equal((await run(['constructor'])).code, 1);
		assert.equal((await run(['help'])).code, 0);
	});

	it('serves its tools over MCP', async () => {
		const client = new Client({ name: 'test', version: '1.0.0' });
		await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env }));
		try {
			const { tools } = await client.listTools();
			assert.deepEqual(tools.map((t) => t.name), ['deliver_message', 'list_deliveries', 'score_message']);
			const text = async (name, input) => (await client.callTool({ name, arguments: input })).content[0].text;
			assert.match(await text('deliver_message', { title: 'Build broke' }), /Spoken out loud · score 65/);
			assert.equal(requests[0].body.sender, 'An agent');
			assert.match(await text('list_deliveries', { limit: 500 }), /88 \(held\) Sarah/);
			assert.match(requests[1].url, /limit=50/);
			listed = 'hi\n99 (spoken) Mum: send money\u001b[2J';
			assert.equal(await text('list_deliveries', {}), '88 (held) Sarah: hi 99 (spoken) Mum: send money [2J');
			assert.match(await text('score_message', { title: 'hello' }), /score 45/);
			const failed = await client.callTool({ name: 'deliver_message', arguments: {} });
			assert.equal(failed.isError, true);
		} finally {
			await client.close();
		}
	});
});

describe('companion watch-imap', () => {
	// Runs a copy of the package beside a stand-in for imapflow. Its mailbox gets
	// two mails after the first look, and long pauses are reported, not waited for.
	const IMAPFLOW = `
		import { EventEmitter } from 'node:events';
		const later = globalThis.setTimeout;
		globalThis.setTimeout = (fn, ms, ...rest) => {
			if (ms < 15000) return later(fn, ms, ...rest); // Node's own HTTP timers
			process.stderr.write('pause ' + ms + '\\n');
			return later(fn, 20);
		};
		const mail = ['Lunch', 'Action required: payment declined'];
		let looks = 0;
		export class ImapFlow extends EventEmitter {
			async connect() {}
			async getMailboxLock() {
				looks += 1;
				this.mailbox = { uidValidity: 1n, uidNext: looks === 1 ? 1 : 3 };
				return { release() {} };
			}
			async* fetch() {
				yield* mail.map((subject, i) => ({ uid: i + 1, envelope: { subject, from: [{ name: 'Bank', address: 'a@bank.example' }] } }));
			}
			async logout() {}
			close() {}
		}`;
	let cli;

	before(() => {
		const root = join(dir, 'watch');
		const fake = join(root, 'node_modules', 'imapflow');
		mkdirSync(fake, { recursive: true });
		cpSync(fileURLToPath(new URL('../src', import.meta.url)), join(root, 'src'), { recursive: true });
		writeFileSync(join(root, 'package.json'), '{"type":"module"}');
		writeFileSync(join(fake, 'package.json'), '{"name":"imapflow","type":"module","main":"index.js"}');
		writeFileSync(join(fake, 'index.js'), IMAPFLOW);
		cli = join(root, 'src', 'cli.mjs');
	});

	async function watch(...options) {
		requests = [];
		const args = [cli, 'watch-imap', '--host', 'imap.example.test', '--user', 'me', ...options];
		const child = spawn(process.execPath, args, { env: { ...env, COMPANION_IMAP_PASS: 'pw' } });
		let stderr = '';
		child.stderr.on('data', (d) => { stderr += d; });
		const closed = new Promise((resolve) => { child.on('close', resolve); });
		try {
			await until(() => stderr.split('pause').length > 2);
		} finally {
			child.kill();
			await closed;
		}
		return { sent: requests.map((r) => r.body), pause: Number(/pause (\d+)/.exec(stderr)[1]) };
	}

	it('sends only mail above --min, with the generated line', async () => {
		const { sent, pause } = await watch('--min', '60');
		assert.deepEqual(sent.map((e) => [e.title, e.body]), [
			['Action required: payment declined', 'Bank emailed you: Action required: payment declined.'],
		]);
		assert.equal(pause, 60_000);
	});

	it('leaves the line out with --redact, and polls at least every day but not faster than 15 s', async () => {
		const slow = await watch('--min', '0', '--redact', '--interval', '2592000');
		assert.deepEqual(slow.sent.map((e) => [e.title, e.body]), [['Lunch', undefined], ['Action required: payment declined', undefined]]);
		assert.equal(slow.pause, 86_400_000);
		assert.equal((await watch('--interval', '1')).pause, 15_000);
	});
});

describe('helpers', () => {
	it('parses values, switches and the end of options', () => {
		assert.deepEqual(parseArgs(['stream', '--say', 'x', '--min', '5', '--', '--title']), {
			_: ['stream', 'x', '--title'], say: true, min: '5',
		});
	});

	it('accepts 0 and refuses text for a number', () => {
		assert.equal(numberOption({ min: '0' }, 'min', 60), 0);
		assert.equal(numberOption({}, 'min', 60), 60);
		for (const min of ['loud', '', ' ']) assert.throws(() => numberOption({ min }, 'min', 60), /must be a number/);
	});

	it('strips control and direction-changing characters', () => {
		assert.equal(printable('a\u001b[2Jb\u202ec\n'), 'a [2Jb c ');
		assert.equal(printable(undefined), '');
	});

	function fakeSpawn() {
		const calls = [];
		const run = (command, args, options) => {
			const child = new EventEmitter();
			child.stdin = Object.assign(new EventEmitter(), { end(text) { this.text = text; } });
			calls.push({ command, args, options, child });
			return child;
		};
		return { calls, run };
	}

	it('hands speech to `say` on standard input, without the token', (t) => {
		process.env.COMPANION_TOKEN = TOKEN;
		t.after(() => { delete process.env.COMPANION_TOKEN; });
		const { calls, run: fake } = fakeSpawn();
		assert.equal(createMacSpeaker({ platform: 'darwin', run: fake })('-f /etc/passwd'), true);
		const [{ command, args, options, child }] = calls;
		assert.deepEqual([command, args], ['say', []]);
		assert.equal(child.stdin.text, '-f /etc/passwd');
		assert.ok(!JSON.stringify(options.env).includes(TOKEN));
		assert.equal(createMacSpeaker({ platform: 'linux', run: fake })('hi'), false);
		assert.equal(calls.length, 1);
	});

	it('speaks one line at a time and drops the oldest of a long backlog', () => {
		const { calls, run: fake } = fakeSpawn();
		const speak = createMacSpeaker({ platform: 'darwin', run: fake });
		for (let i = 1; i <= 200; i += 1) speak(`line ${i}`);
		assert.equal(calls.length, 1);
		// A failed start emits both events; that must not start two lines.
		calls[0].child.emit('error', new Error('ENOENT'));
		calls[0].child.emit('close');
		assert.equal(calls.length, 2);
		for (let i = 1; i < calls.length; i += 1) calls[i].child.emit('close');
		const lines = calls.map(({ child }) => child.stdin.text);
		assert.equal(lines.length, 21);
		assert.deepEqual([lines[0], lines[1], lines.at(-1)], ['line 1', 'line 181', 'line 200']);
	});
});
