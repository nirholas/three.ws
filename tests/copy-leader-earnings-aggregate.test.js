/**
 * leaderCopyStats: the public "this trader's copiers made X" figure. It backs a
 * cached public endpoint, so it reads every copier in ONE grouped query. Copy
 * performance fees are a closed product (api/_lib/closed-products.js,
 * copy_fees), so the figure carries no fee at all: only how many people copy the
 * leader and the realized profit their copies made. These pin that shape and
 * the degrade-to-zeros path for a DB that has not migrated.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

let rows = [];
let dbError = null;
const queries = [];
vi.mock('../api/_lib/db.js', () => ({
	sql: (strings, ...values) => {
		queries.push({ text: strings.join('?'), values });
		if (dbError) return Promise.reject(dbError);
		return Promise.resolve(rows);
	},
}));

const { leaderCopyStats } = await import('../api/_lib/copy-earnings.js');

beforeEach(() => {
	queries.length = 0;
	dbError = null;
	rows = [];
});

describe('leaderCopyStats', () => {
	it('reads every copier in a single query and reports no fee', async () => {
		rows = [
			{ id: 's1', profit_sol: '0.025' },
			{ id: 's2', profit_sol: '1' },
			{ id: 's3', profit_sol: '0' },
		];
		const r = await leaderCopyStats('leader-1', 'mainnet');
		expect(queries).toHaveLength(1);
		expect(queries[0].text).not.toMatch(/perf_fee_bps|high_water_mark/);
		expect(r).toEqual({ copiers: 3, copier_profit_sol: 1.025 });
	});

	it('never lets a losing copier reduce the profit other copiers made', async () => {
		rows = [
			{ id: 's1', profit_sol: '-4' },
			{ id: 's2', profit_sol: '2.5' },
		];
		const r = await leaderCopyStats('leader-1', 'mainnet');
		expect(r).toEqual({ copiers: 2, copier_profit_sol: 2.5 });
	});

	it('degrades to zeros when the copy tables are unreadable', async () => {
		dbError = new Error('relation "copy_subscriptions" does not exist');
		const r = await leaderCopyStats('leader-1', 'mainnet');
		expect(r).toEqual({ copiers: 0, copier_profit_sol: 0 });
	});
});
