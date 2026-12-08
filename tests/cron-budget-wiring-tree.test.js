// Runs scripts/check-cron-budget-wiring.mjs over the whole api/cron/ tree, so a
// cron whose vercel.json budget never reaches wrapCron() fails the suite and
// not only the deploy gate. tests/cron-budget-wiring-sweep.test.js pins a fixed
// list of handlers; three crons added later (content-safety-sweep,
// nvidia-lane-probes, nim-release-eval) declared 300s and were not on it.
// content-safety-sweep passed no budget at all, so wrapCron cut every run at
// the 120s default.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

function runCheck() {
	try {
		return JSON.parse(
			execFileSync(process.execPath, ['scripts/check-cron-budget-wiring.mjs', '--json'], {
				cwd: ROOT,
				encoding: 'utf8',
			}),
		);
	} catch (err) {
		if (err.stdout) return JSON.parse(err.stdout);
		throw err;
	}
}

describe('cron budget wiring across api/cron', () => {
	it('every cron declared above the 120s default passes its budget into wrapCron', () => {
		const report = runCheck();
		expect(report.checked).toBeGreaterThan(0);
		expect(report.problems.map((p) => `${p.path}: ${p.reason}`)).toEqual([]);
	});
});
