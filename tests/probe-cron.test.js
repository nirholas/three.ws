// deploy/oracle/probe-cron.sh schedules the MCP connector probe on the Oracle
// server. It must match the declared schedule, must not leak the cron secret,
// and must not log a switched-off or failed probe as healthy.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cronProfileGate } from '../api/_lib/cron-profile.js';

const SCRIPT = 'deploy/oracle/probe-cron.sh';
const SECRET = 'test-secret-value-123';
const schedule = JSON.parse(readFileSync('vercel.json', 'utf8')).crons.find((c) => c.path === '/api/cron/mcp-probe').schedule;

let root;
let env;
const run = (...args) =>
	new Promise((done) => {
		execFile('bash', [SCRIPT, ...args], { env, encoding: 'utf8' }, (err, stdout, stderr) => done({ code: err?.code ?? 0, out: stdout + stderr }));
	});

// What the app really sends when the profile holds a job off (a build from before
// mcp-probe was essential), taken from a job that is still held.
function gateBody() {
	let body;
	const res = { status: () => res, set: () => res, json: (b) => ((body = JSON.stringify(b)), res) };
	cronProfileGate({ isCronPath: () => true, env: {} })({ url: '/api/cron/forge-seed-cron' }, res, () => {});
	return body.replace('forge-seed-cron', 'mcp-probe');
}

async function runAgainst(status, body) {
	const seen = [];
	const server = createServer((req, res) => {
		seen.push({ url: req.url, auth: req.headers.authorization });
		res.statusCode = status;
		res.end(body);
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	env.ORIGIN = `http://127.0.0.1:${server.address().port}`;
	try {
		return { ...(await run('--run')), seen };
	} finally {
		server.close();
	}
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'probe-cron-'));
	writeFileSync(join(root, 'app.env'), `OTHER=1\nCRON_SECRET=${SECRET}\n`);
	env = { PATH: process.env.PATH, ROOT: root, CRON_FILE: join(root, 'cron-file'), ALLOW_NON_ROOT: '1' };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('installing it', () => {
	it('changes nothing without --install', async () => {
		const { code, out } = await run();
		expect(code).toBe(0);
		expect(out).toMatch(/nothing changed/);
		expect(existsSync(env.CRON_FILE)).toBe(false);
	});

	it('installs the declared schedule with no secret in it, and removes it again', async () => {
		expect((await run('--install')).code).toBe(0);
		const file = readFileSync(env.CRON_FILE, 'utf8');
		expect(file).toContain(`${schedule} root bash ${root}/probe-cron.sh --run `);
		expect(file).not.toContain(SECRET);
		await run('--remove');
		expect(existsSync(env.CRON_FILE)).toBe(false);
	});

	it('refuses to install without a secret', async () => {
		writeFileSync(join(root, 'app.env'), 'CRON_SECRET=\n');
		const { code, out } = await run('--install');
		expect(code).toBe(1);
		expect(out).toMatch(/CRON_SECRET has no value/);
		expect(existsSync(env.CRON_FILE)).toBe(false);
	});

	it('refuses to install beside the full tick, which would run the probe twice', async () => {
		writeFileSync(join(root, 'other-cron'), '* * * * * root curl http://127.0.0.1/api/cron/scheduler-tick\n');
		const { code, out } = await run('--install');
		expect(code).toBe(1);
		expect(out).toMatch(/already installed/);
	});
});

describe('running it', () => {
	it('calls the probe with the secret and logs a healthy run in one word', async () => {
		const r = await runAgainst(200, '{"ok":true,"pruned":0,"results":[]}');
		expect(r.code).toBe(0);
		expect(r.out).toMatch(/mcp-probe ok\n$/);
		expect(r.out).not.toContain(SECRET);
		expect(r.seen).toEqual([{ url: '/api/cron/mcp-probe', auth: `Bearer ${SECRET}` }]);
	});

	it('says the job is switched off instead of ok when the cron profile skips it', async () => {
		const r = await runAgainst(200, gateBody());
		expect(r.code).toBe(1);
		expect(r.out).toMatch(/NOT RUN: the app's cron profile holds it off/);
	});

	it('logs a failed probe and an app error as failures', async () => {
		const probe = await runAgainst(200, '{"ok":false,"results":[{"failedStep":"initialize"}]}');
		expect(probe.code).toBe(1);
		expect(probe.out).toMatch(/FAILED 200: .*initialize/);
		const app = await runAgainst(500, '{"error":"boom"}');
		expect(app.code).toBe(1);
		expect(app.out).toMatch(/FAILED 500/);
	});
});
