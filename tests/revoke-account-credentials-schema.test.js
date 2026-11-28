// revokeAccountCredentials (api/_lib/auth.js) against the production schema on
// PGlite, not a mocked sql. Account deletion and password reset both call it,
// and it writes a cutoff for the Walk Avatar extension, whose stateless token
// has no oauth_clients row. Production's foreign key from
// oauth_client_revocations.client_id to oauth_clients rejected that write
// (23503), so every DELETE /api/auth/me and every password reset answered 500
// from 2026-10-25 on. Mocked-sql tests could never see it.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

let auth;
beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	auth = await import('../api/_lib/auth.js');
}, 300_000);

async function account(tag) {
	const [{ id }] = await holder.db.sql`insert into users (email) values (${`${tag}@revoke.test`}) returning id`;
	return id;
}

describe('revokeAccountCredentials on the production schema', () => {
	it('cuts off the walk extension, which has no registered OAuth client', async () => {
		const userId = await account('walk');
		await holder.db.sql`insert into api_keys (user_id, name, prefix, token_hash, scope) values (${userId}, 'k', 'sk_revoke_te', ${'h'.repeat(64)}, 'avatars:read')`;

		const revoked = await auth.revokeAccountCredentials({ userId });

		expect(revoked).toBe(1);
		const cut = await holder.db.sql`select client_id from oauth_client_revocations where user_id = ${userId}`;
		expect(cut.map((r) => r.client_id)).toEqual([auth.WALK_EXTENSION_CLIENT_ID]);
		const iat = Math.floor(Date.now() / 1000) - 5;
		expect(await auth.oauthGrantRevoked({ sub: userId, client_id: auth.WALK_EXTENSION_CLIENT_ID, iat })).toBe(true);
	});

	it('also cuts off every registered client the account granted', async () => {
		const userId = await account('granted');
		await holder.db.sql`insert into oauth_clients (client_id, client_type, name, redirect_uris) values ('revoke-test-app', 'public', 'Revoke test', ${['https://app.example/cb']})`;
		await holder.db.sql`insert into oauth_refresh_tokens (token_hash, client_id, user_id, scope, expires_at) values (${'r'.repeat(64)}, 'revoke-test-app', ${userId}, 'avatars:read', now() + interval '30 days')`;

		await auth.revokeAccountCredentials({ userId, includeApiKeys: false });

		const cut = await holder.db.sql`select client_id from oauth_client_revocations where user_id = ${userId} order by client_id`;
		expect(cut.map((r) => r.client_id)).toEqual(['revoke-test-app', auth.WALK_EXTENSION_CLIENT_ID]);
		const [rt] = await holder.db.sql`select revoked_at from oauth_refresh_tokens where user_id = ${userId}`;
		expect(rt.revoked_at).toBeInstanceOf(Date);
	});
});
