// A confirmed link code holds the credential it issued (an API key or a session
// token) until the device polls. That window has no upper bound: a device that
// never polls leaves the live secret in the row. It must sit encrypted at rest,
// never as the bearer token itself, and still be handed to the device intact.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';

process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';
process.env.WALLET_ENCRYPTION_KEY = 'vitest-wallet-encryption-key-0000000000000000';

const LIVE_SECRET = 'sk_live_link_code_secret_0123456789abcdef';

const queue = [];
const calls = [];
const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', () => ({
	sql: Object.assign(
		async (strings, ...vals) => {
			if (holder.db) return holder.db.sql(strings, ...vals);
			calls.push({ text: strings.join('?').replace(/\s+/g, ' '), vals });
			const next = queue.shift();
			return typeof next === 'function' ? next() : (next ?? []);
		},
		{ json: (v) => v },
	),
}));
vi.mock('../api/_lib/zauth.js', () => ({ instrument: () => {}, drain: async () => {} }));
vi.mock('../api/_lib/sentry.js', () => ({ captureException: () => {} }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/api-keys.js', () => ({
	mintApiKey: async () => ({ row: { id: 'key-1' }, secret: LIVE_SECRET }),
	normalizeKeyScopes: (s) => s,
}));

const lc = await import('../api/_lib/account-link/link-codes.js');

beforeEach(() => {
	holder.db = null;
	queue.length = 0;
	calls.length = 0;
});

describe('link-code credential secret at rest', () => {
	it('stores an encrypted result_secret, and the device still receives the real secret', async () => {
		const future = new Date(Date.now() + 60_000);
		const claimed = { id: 'c1', user_id: 'u1', status: 'claimed', device_kind: 'cli', claim: { name: 'laptop' }, expires_at: future, requested_scope: null };
		queue.push(
			[claimed],
			[claimed],
			[{ id: 'd1', kind: 'cli' }],
			[],
		);
		await lc.decideLinkCode({ id: 'c1', userId: 'u1', decision: 'confirm' });

		const write = calls.find((c) => /set result_kind/.test(c.text));
		expect(write).toBeTruthy();
		const stored = write.vals.find((v) => typeof v === 'string' && v !== 'api_key' && v.length > 20 && v !== 'c1');
		expect(stored).toBeTruthy();
		expect(stored).not.toBe(LIVE_SECRET);
		expect(JSON.stringify(write.vals)).not.toContain(LIVE_SECRET);

		queue.length = 0;
		calls.length = 0;
		queue.push(
			[{ id: 'c1', status: 'confirmed', device_kind: 'cli', expires_at: future }],
			[{ result_kind: 'api_key', result_id: 'key-1', result_secret: stored, device_id: 'd1' }],
		);
		const out = await lc.pollLinkCode({ id: 'c1', claimSecret: 'claim-secret' });
		expect(out.status).toBe('confirmed');
		expect(out.credential.secret).toBe(LIVE_SECRET);
	});

	it('still hands over a plaintext secret written before encryption landed', async () => {
		const future = new Date(Date.now() + 60_000);
		queue.push(
			[{ id: 'c2', status: 'confirmed', device_kind: 'cli', expires_at: future }],
			[{ result_kind: 'api_key', result_id: 'key-2', result_secret: LIVE_SECRET, device_id: 'd2' }],
		);
		const out = await lc.pollLinkCode({ id: 'c2', claimSecret: 'claim-secret' });
		expect(out.credential.secret).toBe(LIVE_SECRET);
	});
});

describe('link-code poll against a real database', () => {
	it('returns the stored secret and wipes it in the same statement', async () => {
		const db = createPgliteSql();
		holder.db = db;
		const migration = readFileSync('api/_lib/migrations/20261024193900_fix_account_link_codes_collision.sql', 'utf8');
		const table = migration.slice(migration.indexOf('\ncreate table if not exists account_link_codes ('), migration.indexOf('create index if not exists account_link_codes_user_idx'));
		await db.exec('create table users (id uuid primary key)');
		await db.exec(table);
		const { sha256 } = await import('../api/_lib/crypto.js');
		const claimSecret = 'claim-secret-xyz';
		const uid = '11111111-1111-1111-1111-111111111111';
		const cid = '22222222-2222-2222-2222-222222222222';
		const kid = '33333333-3333-3333-3333-333333333333';
		await db.exec(`insert into users (id) values ('${uid}')`);
		const { encryptSecret } = await import('../api/_lib/secret-box.js');
		const sealed = await encryptSecret(LIVE_SECRET);
		await db.sql`
			insert into account_link_codes (id, code_hash, user_id, device_kind, status, claim_secret_hash, result_kind, result_id, result_secret, expires_at)
			values (${cid}, 'h1', ${uid}, 'cli', 'confirmed', ${await sha256(claimSecret)}, 'api_key', ${kid}, ${sealed}, now() + interval '5 minutes')
		`;
		const out = await lc.pollLinkCode({ id: cid, claimSecret });
		expect(out.status).toBe('confirmed');
		expect(out.credential.secret).toBe(LIVE_SECRET);
		const [row] = await db.sql`select status, result_secret, claim_secret_hash from account_link_codes where id = ${cid}`;
		expect(row.status).toBe('consumed');
		expect(row.result_secret).toBeNull();
		expect(row.claim_secret_hash).toBeNull();
	});
});
