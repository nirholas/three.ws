// The Trading Arena's two background jobs must actually be scheduled.
//
// api/cron/trader-hot-streak.js (the hot-streak push to an agent's followers)
// shipped with its handler and tests but no entry in vercel.json `crons`, so
// the scheduler tick (api/cron/scheduler-tick.js reads that array) never fired
// it and no follower was ever told about a streak. The Backtest Battle tick
// (api/cron/strategy-battle-tick.js) has the same dependency: without a
// schedule no round ever starts, trades or settles. This test pins both.

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const vercel = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));
const crons = vercel.crons || [];

function cronFor(path) {
	return crons.find((c) => c.path === path || c.path.startsWith(`${path}?`));
}

describe('Trading Arena cron schedules', () => {
	for (const [path, file] of [
		['/api/cron/trader-hot-streak', 'api/cron/trader-hot-streak.js'],
		['/api/cron/strategy-battle-tick', 'api/cron/strategy-battle-tick.js'],
	]) {
		it(`${path} has a handler and a schedule`, () => {
			expect(existsSync(resolve(root, file))).toBe(true);
			const entry = cronFor(path);
			expect(entry, `${path} is missing from vercel.json crons, so the scheduler tick never runs it`).toBeTruthy();
			expect(entry.schedule.trim().split(/\s+/)).toHaveLength(5);
		});
	}

	it('the battle tick gets the 120s function limit its 90s trading budget needs', () => {
		const groups = Object.keys(vercel.functions || {}).filter((k) => vercel.functions[k].maxDuration >= 120);
		const covered = groups.some((g) => {
			const m = g.match(/^api\/cron\/\{([^}]+)\}\.js$/);
			return g === 'api/cron/strategy-battle-tick.js' || (m && m[1].split(',').includes('strategy-battle-tick'));
		});
		expect(covered).toBe(true);
	});
});
