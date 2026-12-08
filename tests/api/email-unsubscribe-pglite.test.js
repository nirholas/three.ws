/**
 * The one-click unsubscribe write, run on a real Postgres (PGlite) with the
 * production notification_preferences table (forge-hardening 74).
 *
 * The handler test pins what the endpoint sends; this pins what the jsonb
 * upsert actually does to a stored preference row: it turns off only that
 * category's email, keeps every other stored preference (the Telegram link,
 * the same category's push switch, other categories), is idempotent, and
 * creates the row for an account that never saved preferences.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from '../_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'test-jwt-secret-for-unsubscribe-links-0123456789';

const SCHEMA = readFileSync(new URL('../../api/_lib/schema.sql', import.meta.url), 'utf8');
const TABLE_DDL = SCHEMA.match(/create table if not exists notification_preferences \([\s\S]*?\n\);/)[0];

const EXISTING = '11111111-1111-4111-8111-111111111111';
const FRESH = '22222222-2222-4222-8222-222222222222';

const { unsubscribeEmailCategory } = await import('../../api/_lib/email-unsubscribe.js');

async function prefsOf(userId) {
	const [row] = await holder.db.sql`select prefs from notification_preferences where user_id = ${userId}`;
	return row?.prefs ?? null;
}

describe('unsubscribeEmailCategory on Postgres', () => {
	beforeAll(async () => {
		holder.db = createPgliteSql();
		await holder.db.sql`create table users (id uuid primary key)`;
		await holder.db.sql(TABLE_DDL);
		await holder.db.sql`insert into users (id) values (${EXISTING}), (${FRESH})`;
		const stored = { telegram_chat_id: '42', categories: { creations: { push: false }, sales: { email: false } } };
		await holder.db.sql`insert into notification_preferences (user_id, prefs) values (${EXISTING}, ${JSON.stringify(stored)}::jsonb)`;
	});

	it('turns off only that category email and keeps every other stored preference', async () => {
		await unsubscribeEmailCategory(EXISTING, 'creations');
		expect(await prefsOf(EXISTING)).toEqual({
			telegram_chat_id: '42',
			categories: { creations: { push: false, email: false }, sales: { email: false } },
		});
	});

	it('is idempotent', async () => {
		await unsubscribeEmailCategory(EXISTING, 'creations');
		expect((await prefsOf(EXISTING)).categories.creations).toEqual({ push: false, email: false });
	});

	it('creates the row for an account that never saved preferences', async () => {
		await unsubscribeEmailCategory(FRESH, 'creations');
		expect(await prefsOf(FRESH)).toEqual({ categories: { creations: { email: false } } });
	});

	it('refuses a category that does not exist', async () => {
		await expect(unsubscribeEmailCategory(FRESH, 'everything')).rejects.toThrow(/unknown notification category/);
	});
});
