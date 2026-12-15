// The distribution checklist decides from live responses, never from a ticked box, and
// deploy/oracle/set-env.sh changes one variable without leaking it or losing the rest.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ITEMS, runItems } from '../scripts/lib/distribution-items.mjs';

const healthz = (storage, rail) => ({
	subsystems: {
		subsystems: [
			{ name: 'object_storage', status: storage, detail: `storage ${storage}` },
			{ name: 'three_token_rail', status: rail, detail: `rail ${rail}` },
			{ name: 'okx_chat_bot', status: 'ok', detail: 'online' },
		],
	},
});
const up = {
	'/api/forge?health': { backends: { trellis: { status: 'ok' } } },
	'/api/healthz': healthz('ok', 'ok'),
	'/api/three/access': { features: [{ label: 'High', enforced: true }, { label: 'Later', enforced: false }] },
	'/api/three-token/liquidity': { three_amount: 5, locked_share: 1 },
	'/api/three/stats': { payment_count: 2 },
	'/api/okx/3d/health': { ok: true, subsystems: [] },
	'/api/native-launch/config': { available: true, config_key: 'k' },
	'/api/labor/feed': { data: { escrow_configured: true, totals: { settled_jobs: 1 } } },
};
const reader = (over = {}) => async (url) => {
	const body = { ...up, ...over }[url] ?? (url.startsWith('https://lite-api.jup.ag/') ? { outAmount: '1000000' } : undefined);
	if (body instanceof Error) throw body;
	return body;
};
const byId = (results) => Object.fromEntries(results.map((r) => [r.id, r]));

describe('distribution checklist', () => {
	it('is all done when production says so', async () => {
		const results = await runItems(reader());
		expect(results.filter((r) => !r.done)).toEqual([]);
		expect(byId(results)['hold-to-access'].detail).toBe('1 live: High');
	});

	it('names what has to be fixed first', async () => {
		const r = byId(await runItems(reader({ '/api/healthz': healthz('down', 'down') })));
		expect(r['pay-in-three']).toMatchObject({ done: false, detail: 'rail down', waiting_on: ['storage'] });
	});

	it('does not count the free engines as able to make High models', async () => {
		const health = { backends: { nvidia: { status: 'ok' }, huggingface: { status: 'ok' }, trellis: { status: 'unconfigured' } } };
		const r = byId(await runItems(reader({ '/api/forge?health': health })));
		expect(r['forge-engines'].done).toBe(false);
	});

	it('counts storage as done while the fallback bucket is saving models', async () => {
		const health = healthz('degraded', 'down');
		expect(byId(await runItems(reader({ '/api/healthz': health }))).storage.done).toBe(false);
		health.subsystems.subsystems[0].metrics = { fallback: 'ok' };
		const r = byId(await runItems(reader({ '/api/healthz': health })));
		expect(r.storage.done).toBe(true);
		expect(r['pay-in-three'].waiting_on).toEqual([]);
	});

	it('keeps the OKX listing open, with the reasons, while its health check fails', async () => {
		const r = byId(await runItems(reader({ '/api/okx/3d/health': { ok: false, subsystems: [{ name: 'payment-rail', ok: false, error: 'out of gas' }] } })));
		expect(r['okx-ready']).toMatchObject({ done: false, detail: 'payment-rail: out of gas' });
	});

	it('counts an unreachable endpoint as open, not done', async () => {
		const r = byId(await runItems(reader({ '/api/three/stats': new Error('timeout') })));
		expect(r['first-spend']).toMatchObject({ done: false });
		expect(r['first-spend'].detail).toContain('timeout');
	});

	it('explains every item in the doc, in the same order', () => {
		const doc = readFileSync('docs/distribution-checklist.md', 'utf8');
		expect([...doc.matchAll(/^### .+ \(`([a-z-]+)`\)$/gm)].map((m) => m[1])).toEqual(ITEMS.map((i) => i.id));
	});
});

describe('deploy/oracle/up.sh', () => {
	it.each([['missing', {}], ['empty', { THREE_WS_COMMIT: '' }]])('refuses a %s commit instead of deploying an old one', (_name, extra) => {
		const { THREE_WS_COMMIT, ...env } = process.env;
		const r = spawnSync('bash', ['deploy/oracle/up.sh'], { encoding: 'utf8', env: { ...env, ...extra, ROOT: join(tmpdir(), 'no-such-root') } });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('THREE_WS_COMMIT');
	});
});

describe('deploy/oracle/set-env.sh', () => {
	const COMMIT = 'a'.repeat(40);
	const script = join(process.cwd(), 'deploy/oracle/set-env.sh');
	let root;
	const env = () => readFileSync(join(root, 'app.env'), 'utf8');
	const run = (args, input = '') => spawnSync('bash', [script, ...args], { input, encoding: 'utf8', env: { ...process.env, ROOT: root } });

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'set-env-'));
		writeFileSync(join(root, 'app.env'), 'A=1\nSECRET=old\nB=x=y');
		mkdirSync(join(root, 'releases', COMMIT), { recursive: true });
		symlinkSync(join(root, 'releases', COMMIT), join(root, 'current'));
		writeFileSync(join(root, 'up.sh'), 'echo "$THREE_WS_COMMIT $SKIP_TUNNEL" > "$ROOT/restarted"\n');
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it('adds a trimmed value, keeps the rest, never prints it, and restarts the live release', () => {
		const r = run(['NEW_KEY'], '  s3cr3t-value \r\n');
		expect(r.status).toBe(0);
		expect(env()).toBe('A=1\nSECRET=old\nB=x=y\nNEW_KEY=s3cr3t-value\n');
		expect(r.stdout + r.stderr).not.toContain('s3cr3t-value');
		expect(readFileSync(join(root, 'restarted'), 'utf8')).toBe(`${COMMIT} 1\n`);
		expect(statSync(join(root, 'app.env')).mode & 0o777).toBe(0o600);
		expect(readdirSync(root).filter((f) => f.startsWith('app.env.bak-'))).toHaveLength(1);
	});

	it('overwrites an existing value only with --replace', () => {
		expect(run(['SECRET'], 'new').status).toBe(1);
		expect(env()).toContain('SECRET=old');
		expect(run(['SECRET', '--replace', '--no-restart'], 'new').status).toBe(0);
		expect(env()).toBe('A=1\nB=x=y\nSECRET=new\n');
		expect(() => statSync(join(root, 'restarted'))).toThrow();
	});

	it('generates a long random value', () => {
		expect(run(['QUOTE', '--generate', '--no-restart']).status).toBe(0);
		expect(env()).toMatch(/^QUOTE=[A-Za-z0-9_-]{64}$/m);
	});

	it('makes a new EVM wallet and prints its address, never its key', () => {
		const key = `0x${'ab'.repeat(32)}`;
		const address = `0x${'Cd'.repeat(20)}`;
		const bin = join(root, 'bin');
		mkdirSync(bin);
		writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" > "${root}/docker-args"\necho ${key} ${address}\n`, { mode: 0o755 });
		const r = spawnSync('bash', [script, 'RELAYER', '--generate-evm-key', '--no-restart'], {
			encoding: 'utf8',
			env: { ...process.env, ROOT: root, PATH: `${bin}:${process.env.PATH}` },
		});
		expect(r.status).toBe(0);
		expect(env()).toContain(`RELAYER=${key}\n`);
		expect(r.stdout).toContain(address);
		expect(r.stdout + r.stderr).not.toContain(key);
		expect(readFileSync(join(root, 'docker-args'), 'utf8')).toContain('--network none');

		writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
		const failed = spawnSync('bash', [script, 'OTHER', '--generate-evm-key', '--no-restart'], {
			encoding: 'utf8',
			env: { ...process.env, ROOT: root, PATH: `${bin}:${process.env.PATH}` },
		});
		expect(failed.status).toBe(1);
		expect(env()).not.toContain('OTHER=');
	});

	it('changes nothing for an empty value or a value on the command line', () => {
		expect(run(['NEW_KEY'], '\n').status).toBe(1);
		expect(run(['NEW_KEY', 'VALUE']).status).toBe(1);
		expect(env()).toBe('A=1\nSECRET=old\nB=x=y');
	});

	it('is valid bash', () => {
		expect(() => execFileSync('bash', ['-n', script])).not.toThrow();
	});
});
