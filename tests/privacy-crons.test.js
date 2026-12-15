// deploy/oracle/privacy-crons.sh schedules the data clean-up jobs on the Oracle
// server. It must never pick up a job that spends or posts, must match the
// declared schedule, and must not leak the cron secret.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ESSENTIAL_CRONS } from '../api/_lib/cron-profile.js';

const SCRIPT = 'deploy/oracle/privacy-crons.sh';
const src = readFileSync(SCRIPT, 'utf8');
const jobs = [...src.match(/JOBS='([\s\S]*?)'/)[1].matchAll(/^([a-z-]+)\|(.+)$/gm)].map((m) => ({ name: m[1], when: m[2] }));
const SECRET = 'test-secret-value-123';

let root;
let env;
const run = (...args) =>
	new Promise((done) => {
		execFile('bash', [SCRIPT, ...args], { env, encoding: 'utf8' }, (err, stdout, stderr) => done({ code: err?.code ?? 0, out: stdout + stderr }));
	});

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'privacy-crons-'));
	writeFileSync(join(root, 'app.env'), `OTHER=1\nCRON_SECRET=${SECRET}\n`);
	env = { PATH: process.env.PATH, ROOT: root, CRON_FILE: join(root, 'cron-file'), ALLOW_NON_ROOT: '1' };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the job list', () => {
	it('holds only essential jobs, on their declared schedule', () => {
		const declared = JSON.parse(readFileSync('vercel.json', 'utf8')).crons;
		expect(jobs.length).toBeGreaterThan(5);
		for (const { name, when } of jobs) {
			expect(ESSENTIAL_CRONS.has(name), name).toBe(true);
			expect(declared.find((c) => c.path === `/api/cron/${name}`)?.schedule, name).toBe(when);
		}
	});

	it('leaves out everything that moves money', () => {
		for (const { name } of jobs) expect(name).not.toMatch(/pay|settle|withdraw|escrow|refund|royalt|subscri|buyback|treasury|club|market/);
	});
});

describe('running it', () => {
	it('changes nothing without --install', async () => {
		const { code, out } = await run();
		expect(code).toBe(0);
		expect(out).toMatch(/nothing changed/);
		expect(existsSync(env.CRON_FILE)).toBe(false);
	});

	it('installs one line per job with no secret in it, and removes it again', async () => {
		expect((await run('--install')).code).toBe(0);
		const file = readFileSync(env.CRON_FILE, 'utf8');
		for (const { name, when } of jobs) expect(file).toContain(`${when} root bash ${root}/privacy-crons.sh --run ${name} `);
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

	it('calls the job with the secret, reports a failure, and refuses an unlisted job', async () => {
		const seen = [];
		const server = createServer((req, res) => {
			seen.push({ url: req.url, auth: req.headers.authorization });
			res.statusCode = req.url.endsWith('siwx-gc') ? 500 : 200;
			res.end('{"ok":true}');
		});
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		env.ORIGIN = `http://127.0.0.1:${server.address().port}`;
		try {
			const good = await run('--run', 'cleanup-csrf-tokens');
			expect(good.out).toMatch(/cleanup-csrf-tokens ok/);
			expect(good.out).not.toContain(SECRET);
			expect(seen[0]).toEqual({ url: '/api/cron/cleanup-csrf-tokens', auth: `Bearer ${SECRET}` });
			const bad = await run('--run', 'siwx-gc');
			expect(bad.code).toBe(1);
			expect(bad.out).toMatch(/siwx-gc FAILED 500/);
			const other = await run('--run', 'process-withdrawals');
			expect(other.code).toBe(1);
			expect(seen).toHaveLength(2);
		} finally {
			server.close();
		}
	});
});
