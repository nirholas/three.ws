import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const DIR = new URL('../api/_lib/migrations/', import.meta.url);
const files = readdirSync(DIR).filter((f) => /^202612041[23]\d+_fk_index/.test(f));

let pg;
beforeAll(async () => {
	({ pg } = await createFullSchemaDb());
}, 120_000);
afterAll(async () => {
	await pg?.close();
});

// Every FK a migration in this set claims to index, parsed from the SQL itself.
function targets() {
	const out = [];
	for (const f of files) {
		const sql = readFileSync(new URL(f, DIR), 'utf8');
		for (const m of sql.matchAll(/CREATE INDEX (?:CONCURRENTLY )?IF NOT EXISTS (\w+) ON (\w+) \((\w+)\)/g)) {
			out.push({ file: f, idx: m[1], table: m[2], col: m[3] });
		}
	}
	return out;
}

describe('foreign-key index migrations', () => {
	it('found the migrations', () => {
		expect(files.length).toBeGreaterThan(1);
		expect(targets().length).toBeGreaterThan(200);
	});

	it('CONCURRENTLY migrations are single-statement files', () => {
		for (const f of files.filter((x) => x !== '20261204120000_fk_indexes.sql')) {
			const body = readFileSync(new URL(f, DIR), 'utf8').replace(/^\s*--.*$/gm, '');
			expect(body.match(/;/g).length, f).toBe(1);
		}
	});

	it('every targeted column is a real foreign key and now has a leading index', async () => {
		for (const t of targets()) {
			const { rows } = await pg.query(
				`select
				   exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
				           where c.contype='f' and c.conrelid=$1::regclass and a.attname=$2) as is_fk,
				   exists (select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
				           where i.indrelid=$1::regclass and a.attname=$2) as indexed`,
				[t.table, t.col],
			);
			expect(rows[0].is_fk, `${t.table}.${t.col} is an FK`).toBe(true);
			expect(rows[0].indexed, `${t.table}.${t.col} indexed`).toBe(true);
		}
	});

	it('index names are unique and within the 63 byte limit', () => {
		const names = targets().map((t) => t.idx);
		expect(new Set(names).size).toBe(names.length);
		for (const n of names) expect(n.length).toBeLessThanOrEqual(63);
	});

	it('a parent delete uses the new index instead of seq-scanning the child', async () => {
		const { rows } = await pg.query(`set enable_seqscan = off; explain select 1 from agent_memories where user_id = '00000000-0000-0000-0000-000000000000'`).catch(async () => {
			await pg.query('set enable_seqscan = off');
			return pg.query(`explain select 1 from agent_memories where user_id = '00000000-0000-0000-0000-000000000000'`);
		});
		expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/idx_agent_memories_user_id/);
	});
});
