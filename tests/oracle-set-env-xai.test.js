// deploy/oracle/set-env.sh refuses every xAI key name (owner rule 2026-12-19:
// Grok runs on the team's own machine only, and an env line an agent adds by
// accident must not turn anything on). Runs the real script against a
// temporary app.env and checks nothing was read or written.

import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, expect, afterEach } from 'vitest';

const SCRIPT = new URL('../deploy/oracle/set-env.sh', import.meta.url).pathname;
const dirs = [];

function run(name, stdin = 'xai-would-be-key\n') {
	const root = mkdtempSync(join(tmpdir(), 'set-env-xai-'));
	dirs.push(root);
	writeFileSync(join(root, 'app.env'), 'SOME_VAR=1\n', { mode: 0o600 });
	const out = spawnSync('bash', [SCRIPT, name, '--no-restart'], { env: { ...process.env, ROOT: root }, input: stdin, encoding: 'utf8' });
	return { ...out, root, envFile: readFileSync(join(root, 'app.env'), 'utf8'), files: readdirSync(root) };
}

afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('set-env.sh and the xAI key names', () => {
	it.each(['GROK_API_KEY', 'XAI_API_KEY', 'XAI_INTERNAL_KEY'])('refuses %s and leaves app.env untouched', (name) => {
		const out = run(name);
		expect(out.status).not.toBe(0);
		expect(out.stderr).toMatch(/xAI key/);
		expect(out.stderr).toMatch(/grok-internal-testing\.md/);
		expect(out.stderr).not.toMatch(/xai-would-be-key/);
		expect(out.envFile).toBe('SOME_VAR=1\n');
		expect(out.files).toEqual(['app.env']);
	});

	it('still sets any other variable', () => {
		const out = run('SOME_OTHER_SECRET', 'value-1\n');
		expect(out.status).toBe(0);
		expect(out.envFile).toContain('SOME_OTHER_SECRET=value-1\n');
	});
});
