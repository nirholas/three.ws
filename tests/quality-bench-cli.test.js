/**
 * scripts/quality-bench.mjs command line.
 *
 * The bench submits real Forge generations against a live deployment (23 prompts
 * x every configured lane x two tiers by default, several hundred jobs). Before
 * this test, `--help` was not a known flag, so asking the script how to use it
 * started that full sweep against https://three.ws. A mistyped flag
 * (`--lanes=` for `--lane=`) was dropped silently, so a run meant for one lane
 * fired every lane instead.
 *
 * Contracts under test:
 *   1. `--help` and `-h` print the usage and exit 0 without reading the catalog,
 *      submitting a job or writing a run file.
 *   2. An unknown flag exits 2 and names the flag, before any network call.
 *
 * Both cases point --base-url at a closed local port, so a regression shows up
 * as "fetch failed" (the script tried to run) instead of reaching production.
 */

import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'quality-bench.mjs');
const RUNS_DIR = path.join(ROOT, 'data', 'quality-bench', 'runs');
const DEAD_BASE = '--base-url=http://127.0.0.1:1';

function runFiles() {
	return existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).sort() : [];
}

function run(args) {
	return spawnSync(process.execPath, [SCRIPT, ...args], {
		cwd: ROOT,
		encoding: 'utf8',
		timeout: 30_000,
		env: { ...process.env, CRON_SECRET: '', QUALITY_BENCH_FORGE_SEED: '' },
	});
}

describe('quality-bench CLI', () => {
	for (const flag of ['--help', '-h']) {
		it(`${flag} prints usage and starts nothing`, () => {
			const before = runFiles();
			const res = run([flag, DEAD_BASE]);
			expect(res.stderr).not.toMatch(/fetch failed|catalog fetch failed|quality-bench failed/);
			expect(res.status).toBe(0);
			expect(res.stdout).toMatch(/Usage:/);
			expect(res.stdout).toMatch(/--lane=/);
			expect(res.stdout).toMatch(/--dry-run/);
			expect(runFiles()).toEqual(before);
		});
	}

	it('rejects an unknown flag before any network call', () => {
		const before = runFiles();
		const res = run(['--lanes=trellis_selfhost', DEAD_BASE]);
		expect(res.stderr).not.toMatch(/fetch failed/);
		expect(res.status).toBe(2);
		expect(res.stderr).toMatch(/unknown flag --lanes/);
		expect(runFiles()).toEqual(before);
	});
});
