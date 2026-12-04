// agent_identities.meta was updated by reading the document, editing a copy in
// JS and writing the whole thing back. Two requests overlapping that read and
// write erased each other's keys. On a real in-process Postgres (PGlite) this
// proves the lost update of the old pattern and that the key-level patch used
// now keeps both writers' keys.

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => ({
	...(await importActual()),
	sql: (...args) => holder.db.sql(...args),
}));

const { patchAgentMeta, saveAgentMeta, diffMeta } = await import('../api/_lib/agent-meta.js');

const ID = '00000000-0000-0000-0000-000000000001';

beforeAll(async () => {
	holder.db = createPgliteSql({ pg: new PGlite() });
	await holder.db.sql`CREATE TABLE agent_identities (id uuid PRIMARY KEY, meta jsonb, updated_at timestamptz)`;
}, 300_000);

beforeEach(async () => {
	await holder.db.sql`DELETE FROM agent_identities`;
	await holder.db.sql`INSERT INTO agent_identities (id, meta) VALUES (${ID}, ${JSON.stringify({ solana_address: 'A', mirror_killed: false })}::jsonb)`;
});

const read = async () => (await holder.db.sql`SELECT meta FROM agent_identities WHERE id = ${ID}`)[0].meta;
const { sql } = { sql: (...a) => holder.db.sql(...a) };

describe('agent meta writes', () => {
	it('the whole-document pattern loses a concurrent update (the defect)', async () => {
		// Request A and request B both read the same document...
		const a = { ...(await read()) };
		const b = { ...(await read()) };
		// ...A flips the kill switch, then B writes its stale copy plus its own key.
		a.mirror_killed = true;
		await sql`UPDATE agent_identities SET meta = ${JSON.stringify(a)}::jsonb WHERE id = ${ID}`;
		b.sns_domain = 'x';
		await sql`UPDATE agent_identities SET meta = ${JSON.stringify(b)}::jsonb WHERE id = ${ID}`;
		expect((await read()).mirror_killed).toBe(false);
	});

	it('key-level patches from overlapping requests both land', async () => {
		const before = await read();
		await Promise.all([
			saveAgentMeta(ID, before, { ...before, mirror_killed: true }),
			saveAgentMeta(ID, before, { ...before, sns_domain: 'x' }),
		]);
		expect(await read()).toEqual({ solana_address: 'A', mirror_killed: true, sns_domain: 'x' });
	});

	it('removes only the named key', async () => {
		await patchAgentMeta(ID, { set: { sns_domain: 'x', sns_owner_wallet: 'W' } });
		const meta = await patchAgentMeta(ID, { remove: ['sns_domain', 'sns_owner_wallet'] });
		expect(meta).toEqual({ solana_address: 'A', mirror_killed: false });
	});

	it('a key in both set and remove is set, and a missing row returns null', async () => {
		const meta = await patchAgentMeta(ID, { set: { k: 1 }, remove: ['k'] });
		expect(meta.k).toBe(1);
		expect(await patchAgentMeta('00000000-0000-0000-0000-0000000000ff', { set: { k: 1 } })).toBeNull();
	});

	it('diffMeta reports only changed and removed top-level keys', () => {
		expect(diffMeta({ a: 1, b: { x: 1 }, c: 3 }, { a: 1, b: { x: 2 } })).toEqual({ set: { b: { x: 2 } }, remove: ['c'] });
	});

	it('treats a NULL meta column as an empty document', async () => {
		await sql`UPDATE agent_identities SET meta = NULL WHERE id = ${ID}`;
		expect(await patchAgentMeta(ID, { set: { k: 1 } })).toEqual({ k: 1 });
	});
});
