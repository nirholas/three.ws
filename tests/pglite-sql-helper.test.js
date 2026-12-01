// tests/_helpers/pglite-sql.js must behave like api/_lib/db.js, or code that is
// correct in production fails only under the isolated database. The function
// form `sql(text, params)` is lazy in production (Neon's client.query) and is
// accepted inside sql.transaction([...]); the account purge builds its whole
// transaction from that form, and under the helper it died with a TypeError
// that the purge could only report as "purge_failed".

import { describe, it, expect } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';

async function db() {
	const h = createPgliteSql();
	await h.exec('create table t (id int primary key, v text)');
	return h;
}

describe('pglite sql helper', () => {
	it('accepts the function form inside a transaction, mixed with tagged queries', async () => {
		const { sql, query } = await db();
		const out = await sql.transaction([
			sql('insert into t (id, v) values ($1, $2) returning id', [1, 'a']),
			sql`insert into t (id, v) values (${2}, ${'b'}) returning id`,
			sql('select count(*)::int as n from t where id = any($1::int[])', [[1, 2]]),
		]);
		expect(out).toEqual([[{ id: 1 }], [{ id: 2 }], [{ n: 2 }]]);
		expect(await query('select id from t order by id')).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it('rolls back function-form statements when a later one fails', async () => {
		const { sql, query } = await db();
		await expect(
			sql.transaction([sql('insert into t (id, v) values ($1, $2)', [1, 'a']), sql('select 1 / 0')]),
		).rejects.toMatchObject({ code: '22012' });
		expect(await query('select count(*)::int as n from t')).toEqual([{ n: 0 }]);
	});

	it('runs the function form lazily, on await, like the Neon client', async () => {
		const { sql, query } = await db();
		const pending = sql('insert into t (id, v) values ($1, $2)', [7, 'x']);
		expect(await query('select count(*)::int as n from t')).toEqual([{ n: 0 }]);
		await pending;
		expect(await query('select count(*)::int as n from t')).toEqual([{ n: 1 }]);
	});
});
