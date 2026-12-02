// The custody cutoff on an in-process Postgres with the production schema: an
// account opened before the cutoff may hold platform-held keys, one opened on
// or after it may not, and every unknown resolves to "not allowed".

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let policy;

async function makeUser(createdAt) {
	const email = `u${Math.random().toString(36).slice(2)}@example.test`;
	const [row] = await holder.db.sql`
		insert into users (email, created_at) values (${email}, ${createdAt}) returning id
	`;
	return row.id;
}

async function makeAgent(userId) {
	const [row] = await holder.db.sql`
		insert into agent_identities (user_id, name) values (${userId}, 'policy test agent') returning id
	`;
	return row.id;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	policy = await import('../api/_lib/custody-policy.js');
}, 120_000);

beforeEach(() => policy.resetCustodyPolicyCache());

describe('custodyAllowedForCreatedAt', () => {
	it('allows only accounts opened strictly before the cutoff', () => {
		const cutoff = Date.parse(policy.CUSTODY_CUTOFF);
		expect(policy.custodyAllowedForCreatedAt(new Date(cutoff - 1))).toBe(true);
		expect(policy.custodyAllowedForCreatedAt(new Date(cutoff))).toBe(false);
		expect(policy.custodyAllowedForCreatedAt('2027-01-01T00:00:00Z')).toBe(false);
		expect(policy.custodyAllowedForCreatedAt('2025-06-01T00:00:00Z')).toBe(true);
	});

	it('treats a missing or broken date as a new account', () => {
		for (const v of [null, undefined, '', 'not a date', Number.NaN]) {
			expect(policy.custodyAllowedForCreatedAt(v)).toBe(false);
		}
	});
});

describe('account and agent lookups', () => {
	it('decides by the owner account age', async () => {
		const oldUser = await makeUser('2026-11-30T12:00:00Z');
		const newUser = await makeUser('2026-12-02T00:00:01Z');
		expect(await policy.custodyAllowedForUser(oldUser)).toBe(true);
		expect(await policy.custodyAllowedForUser(newUser)).toBe(false);

		const oldAgent = await makeAgent(oldUser);
		const newAgent = await makeAgent(newUser);
		expect(await policy.custodyAllowedForAgent(oldAgent)).toBe(true);
		expect(await policy.custodyAllowedForAgent(newAgent)).toBe(false);

		await expect(policy.assertCustodyAllowedForAgent(oldAgent)).resolves.toBeUndefined();
		await expect(policy.assertCustodyAllowedForAgent(newAgent)).rejects.toMatchObject({
			status: 451,
			code: 'product_closed',
			product: 'platform_custody',
		});
		await expect(policy.assertCustodyAllowedForUser(newUser)).rejects.toMatchObject({ status: 451 });
	});

	it('refuses unknown users and agents', async () => {
		expect(await policy.custodyAllowedForUser(null)).toBe(false);
		expect(await policy.custodyAllowedForUser('00000000-0000-0000-0000-000000000000')).toBe(false);
		expect(await policy.custodyAllowedForAgent('00000000-0000-0000-0000-000000000000')).toBe(false);
	});
});
