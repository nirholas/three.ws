// The account data export (GET /api/auth/export, api/_lib/account-export.js),
// GDPR Articles 15 and 20. Before it existed the only "export" was a dashboard
// button that fetched three list endpoints from the browser and capped avatars
// at 100, so most of what the platform holds about a person was never in it.
//
// Runs the real export against a real Postgres (PGlite) so the ownership walk
// reads a real catalog. Object storage is stubbed at its boundary only.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const dbState = { pg: null, failOn: null };

vi.mock('../../api/_lib/db.js', () => {
	const run = async (text, params) => {
		if (dbState.failOn && text.includes(dbState.failOn)) {
			const err = new Error('connection reset');
			err.code = '08006';
			throw err;
		}
		return (await dbState.pg.query(text, params)).rows;
	};
	const lazy = (text, params) => ({ text, params, then: (resolve, reject) => run(text, params).then(resolve, reject) });
	const sql = (first, ...values) => {
		if (typeof first === 'string') return lazy(first, values[0] || []);
		const text = first.reduce((acc, part, i) => acc + part + (i < values.length ? `$${i + 1}` : ''), '');
		return lazy(text, values);
	};
	sql.transaction = async (queries) => {
		await dbState.pg.exec('begin');
		try {
			const out = [];
			for (const q of queries) out.push((await dbState.pg.query(q.text, q.params)).rows);
			await dbState.pg.exec('commit');
			return out;
		} catch (err) {
			await dbState.pg.exec('rollback');
			throw err;
		}
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});

vi.mock('../../api/_lib/r2.js', () => ({
	objectStorageConfigured: () => true,
	keyFromPublicUrl: (url) => (typeof url === 'string' && url.startsWith('https://cdn.test/') ? url.slice('https://cdn.test/'.length) : null),
	deleteObject: vi.fn(async () => {}),
	presignGet: vi.fn(async ({ key, expiresIn }) => `https://signed.test/${key}?ttl=${expiresIn}`),
}));

const { prepareAccountExport, streamAccountExport, isCredentialColumn, shapeRow, WITHHELD, MASKED_ACCOUNT, FILE_LINK_TTL_S } = await import(
	'../../api/_lib/account-export.js'
);
const { purgeDeletedAccounts } = await import('../../api/_lib/account-purge.js');

const MIGRATIONS = [
	'20261104180000_account_purge.sql',
	'20261104220000_account_purge_transfer_links.sql',
	'20261128190000_processor_erasure_requests.sql',
].map((file) => readFileSync(new URL(`../../api/_lib/migrations/${file}`, import.meta.url), 'utf8'));

const SCHEMA = `
create table users (
	id uuid primary key default gen_random_uuid(),
	email text unique,
	display_name text,
	username text,
	wallet_address text unique,
	avatar_url text,
	banner_url text,
	referred_by_id uuid references users(id),
	password_hash text,
	deleted_at timestamptz,
	updated_at timestamptz default now()
);
create table user_wallets (id bigserial primary key, user_id uuid not null references users(id) on delete cascade, address text not null unique, chain_type text);
create table user_identities (id bigserial primary key, user_id uuid not null references users(id) on delete cascade, provider text not null, email text);
create table sessions (id bigserial primary key, user_id uuid not null references users(id) on delete cascade, token_hash text, revoked_at timestamptz);
create table api_keys (id bigserial primary key, user_id uuid not null references users(id) on delete cascade, name text, key_prefix text, key_hash text);
create table agent_secrets (id bigserial primary key, user_id uuid not null references users(id) on delete cascade, encrypted_secret_key bytea, public_key text);
create table avatars (
	id uuid primary key default gen_random_uuid(),
	owner_id uuid not null references users(id) on delete cascade,
	name text,
	storage_key text,
	thumbnail_key text,
	parent_avatar_id uuid references avatars(id),
	deleted_at timestamptz
);
create table avatar_comments (id bigserial primary key, avatar_id uuid not null references avatars(id) on delete cascade, author_id uuid references users(id) on delete set null, body text);
create table agent_identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, name text, avatar_url text, deleted_at timestamptz);
create table widgets (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, deleted_at timestamptz);
create table legal_signatures (id bigserial primary key, user_id uuid, signature_name text not null);
create table audit_log (id bigserial primary key, user_id uuid references users(id) on delete set null, action text, meta jsonb);
create table agent_withdrawals (id bigserial primary key, user_id uuid not null references users(id), agent_id uuid references agent_identities(id), to_address text not null, tx_signature text);
create table payment_sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade);
create table payment_session_executions (id bigserial primary key, user_id uuid not null references users(id), session_id uuid not null references payment_sessions(id) on delete restrict, payer_address text, amount numeric);
create table agent_listings (id uuid primary key default gen_random_uuid(), seller_user_id uuid not null references users(id), agent_id uuid not null references agent_identities(id));
create table agent_listing_bids (id bigserial primary key, listing_id uuid not null references agent_listings(id), bidder_user_id uuid not null references users(id), status text not null default 'expired', refund_status text);
create table agent_transfers (
	id uuid primary key default gen_random_uuid(),
	listing_id uuid not null unique references agent_listings(id),
	bid_id bigint not null unique references agent_listing_bids(id),
	agent_id uuid not null references agent_identities(id),
	buyer_user_id uuid not null references users(id),
	seller_user_id uuid not null references users(id),
	amount_atomics numeric not null,
	status text not null default 'completed'
);
create table home_invites (id bigserial primary key, email text not null);
create table newsletter_subscribers (id uuid primary key default gen_random_uuid(), email text not null unique, confirm_token text not null default 'tok');
create table avatar_regen_jobs (id bigserial primary key, user_id uuid, prompt text);
create table orders (id bigserial primary key, user_id uuid not null, total numeric);
create table x402_receipts (id bigserial primary key, payer text not null, amount numeric);
`;

const DAY = 24 * 60 * 60 * 1000;

async function q(text, params = []) {
	return (await dbState.pg.query(text, params)).rows;
}

async function makeUser(email, { wallet = null, referredBy = null } = {}) {
	const [u] = await q(
		`insert into users (email, display_name, wallet_address, password_hash, referred_by_id, avatar_url)
		 values ($1, $2, $3, '$2a$11$synthetic.bcrypt.hash', $4, $5) returning id`,
		[email, email.split('@')[0], wallet, referredBy, `https://cdn.test/profile/${email.split('@')[0]}.png`],
	);
	if (wallet) await q(`insert into user_wallets (user_id, address, chain_type) values ($1, $2, 'solana')`, [u.id, wallet]);
	await q(`insert into sessions (user_id, token_hash) values ($1, 'sha256-of-session-token')`, [u.id]);
	return u.id;
}

async function exportOf(userId, opts) {
	const prepared = await prepareAccountExport(userId);
	let text = '';
	for await (const chunk of streamAccountExport(prepared, opts)) text += chunk;
	return { text, doc: JSON.parse(text) };
}

beforeEach(async () => {
	dbState.pg = new PGlite();
	dbState.failOn = null;
	await dbState.pg.exec(SCHEMA);
	for (const migration of MIGRATIONS) await dbState.pg.exec(migration);
});

describe('isCredentialColumn', () => {
	it('withholds secrets and keeps ordinary columns that only look similar', () => {
		for (const name of ['password_hash', 'token_hash', 'refresh_token', 'access_token', 'confirm_token', 'api_key', 'key_hash', 'private_key', 'encrypted_secret_key', 'totp_secret', 'secret_enc', 'code_hash', 'ip_hash', 'recovery_codes', 'seed_phrase', 'nonce']) {
			expect(isCredentialColumn(name), name).toBe(true);
		}
		for (const name of ['storage_key', 'thumbnail_key', 'key_prefix', 'public_key', 'token_mint', 'tokens_used', 'tx_hash', 'content_hash', 'tx_signature', 'seed', 'pin_id', 'signature_name', 'email']) {
			expect(isCredentialColumn(name), name).toBe(false);
		}
		expect(isCredentialColumn('payload', 'bytea')).toBe(true);
	});

	it('leaves null values null rather than marking an empty field withheld', () => {
		expect(shapeRow({ password_hash: null, name: 'x' }, { userId: 'u', columns: new Map(), accountColumns: new Set() })).toEqual({ password_hash: null, name: 'x' });
	});
});

describe('account export', () => {
	it('covers the account row, its owned tree, records without a foreign key, retained and email-keyed records', async () => {
		const me = await makeUser('me@example.test', { wallet: 'THREEsyntheticWalletMe1111111111111111111111' });
		await q(`insert into user_identities (user_id, provider, email) values ($1, 'google', 'me.alt@example.test')`, [me]);
		const [avatar] = await q(`insert into avatars (owner_id, name, storage_key, thumbnail_key) values ($1, 'Knight', 'u/me/knight.glb', 'u/me/knight.webp') returning id`, [me]);
		await q(`insert into agent_identities (user_id, name) values ($1, 'Scout')`, [me]);
		await q(`insert into widgets (user_id) values ($1)`, [me]);
		await q(`insert into avatar_regen_jobs (user_id, prompt) values ($1, 'a brass knight')`, [me]);
		await q(`insert into orders (user_id, total) values ($1, 12)`, [me]);
		await q(`insert into legal_signatures (user_id, signature_name) values ($1, 'Me Signer')`, [me]);
		await q(`insert into audit_log (user_id, action, meta) values ($1, 'login', '{}')`, [me]);
		await q(`insert into newsletter_subscribers (email) values ('me.alt@example.test'), ('stranger@example.test')`);
		await q(`insert into avatar_comments (avatar_id, author_id, body) values ($1, $2, 'my own note')`, [avatar.id, me]);

		const { doc } = await exportOf(me);

		expect(doc.format).toBe('three.ws/account-export');
		expect(doc.complete).toBe(true);
		expect(doc.account_id).toBe(me);
		expect(doc.tables.users).toHaveLength(1);
		expect(doc.tables.users[0].email).toBe('me@example.test');
		expect(doc.tables.avatars.map((a) => a.name)).toEqual(['Knight']);
		expect(doc.tables.agent_identities.map((a) => a.name)).toEqual(['Scout']);
		expect(doc.tables.widgets).toHaveLength(1);
		expect(doc.tables.user_wallets[0].address).toBe('THREEsyntheticWalletMe1111111111111111111111');
		expect(doc.tables.avatar_regen_jobs[0].prompt).toBe('a brass knight');
		expect(Number(doc.tables.orders[0].total)).toBe(12);
		expect(doc.tables.legal_signatures[0].signature_name).toBe('Me Signer');
		expect(doc.tables.audit_log[0].action).toBe('login');
		expect(doc.tables.newsletter_subscribers.map((r) => r.email)).toEqual(['me.alt@example.test']);
		expect(doc.tables.avatar_comments[0].body).toBe('my own note');
		expect(doc.summary.rows).toBe(Object.values(doc.tables).reduce((n, rows) => n + rows.length, 0));
	});

	it('withholds credentials but shows that they exist', async () => {
		const me = await makeUser('creds@example.test');
		await q(`insert into api_keys (user_id, name, key_prefix, key_hash) values ($1, 'ci', 'sk_live_ab', 'sha256-of-key')`, [me]);
		await q(`insert into agent_secrets (user_id, encrypted_secret_key, public_key) values ($1, '\\xdeadbeef', 'THREEsyntheticPubkey11111111111111111111111')`, [me]);

		const { doc, text } = await exportOf(me);

		expect(doc.tables.users[0].password_hash).toEqual(WITHHELD);
		expect(doc.tables.sessions[0].token_hash).toEqual(WITHHELD);
		expect(doc.tables.api_keys[0]).toMatchObject({ name: 'ci', key_prefix: 'sk_live_ab', key_hash: WITHHELD });
		expect(doc.tables.agent_secrets[0]).toMatchObject({ encrypted_secret_key: WITHHELD, public_key: 'THREEsyntheticPubkey11111111111111111111111' });
		expect(text).not.toMatch(/synthetic\.bcrypt|sha256-of-session|sha256-of-key|deadbeef/);
	});

	it('masks other accounts and never includes another person\'s own records', async () => {
		const me = await makeUser('seller@example.test');
		const other = await makeUser('buyer@example.test', { referredBy: me });
		const [agent] = await q(`insert into agent_identities (user_id, name) values ($1, 'Sold') returning id`, [me]);
		const [avatar] = await q(`insert into avatars (owner_id, name, storage_key) values ($1, 'Original', 'u/me/orig.glb') returning id`, [me]);
		// Another person's fork of my avatar: theirs, not mine.
		await q(`insert into avatars (owner_id, name, storage_key, parent_avatar_id) values ($1, 'TheirFork', 'u/other/private-fork.glb', $2)`, [other, avatar.id]);
		// A comment someone else left on my avatar: part of my avatar, author masked.
		await q(`insert into avatar_comments (avatar_id, author_id, body) values ($1, $2, 'nice one')`, [avatar.id, other]);
		// A completed sale of my agent to the other person.
		const [listing] = await q(`insert into agent_listings (seller_user_id, agent_id) values ($1, $2) returning id`, [me, agent.id]);
		const [bid] = await q(`insert into agent_listing_bids (listing_id, bidder_user_id, status) values ($1, $2, 'accepted') returning id`, [listing.id, other]);
		await q(
			`insert into agent_transfers (listing_id, bid_id, agent_id, buyer_user_id, seller_user_id, amount_atomics) values ($1, $2, $3, $4, $5, 1000)`,
			[listing.id, bid.id, agent.id, other, me],
		);

		const { doc, text } = await exportOf(me);

		// Only my users row, never the account I referred.
		expect(doc.tables.users.map((u) => u.id)).toEqual([me]);
		expect(text).not.toContain('buyer@example.test');
		expect(text).not.toContain(other);
		expect(doc.tables.avatars.map((a) => a.name)).toEqual(['Original']);
		expect(text).not.toContain('private-fork');
		expect(doc.tables.avatar_comments[0]).toMatchObject({ body: 'nice one', author_id: MASKED_ACCOUNT });
		expect(doc.tables.agent_listing_bids[0].bidder_user_id).toBe(MASKED_ACCOUNT);
		expect(doc.tables.agent_transfers[0]).toMatchObject({ seller_user_id: me, buyer_user_id: MASKED_ACCOUNT });
	});

	it('lists every owned file, including one another account shares, with a signed link', async () => {
		const me = await makeUser('files@example.test');
		const other = await makeUser('copier@example.test');
		await q(`insert into avatars (owner_id, storage_key, thumbnail_key) values ($1, 'u/files/a.glb', 'u/files/a.webp')`, [me]);
		await q(`insert into avatars (owner_id, storage_key) values ($1, 'u/files/a.glb')`, [other]);

		const { doc } = await exportOf(me);

		expect(doc.files.map((f) => f.key)).toEqual(['profile/files.png', 'u/files/a.glb', 'u/files/a.webp']);
		expect(doc.files[1].url).toBe(`https://signed.test/u/files/a.glb?ttl=${FILE_LINK_TTL_S}`);
		expect(doc.summary.files).toBe(3);
	});

	it('pages through a table larger than one read', async () => {
		const me = await makeUser('busy@example.test');
		await q(`insert into avatar_regen_jobs (user_id, prompt) select $1, 'job ' || g from generate_series(1, 2345) g`, [me]);

		const { doc } = await exportOf(me);

		expect(doc.tables.avatar_regen_jobs).toHaveLength(2345);
		expect(new Set(doc.tables.avatar_regen_jobs.map((r) => r.id)).size).toBe(2345);
	});

	it('still ends as valid JSON, marked incomplete, when a read fails midway', async () => {
		const me = await makeUser('flaky@example.test');
		await q(`insert into avatars (owner_id, name) values ($1, 'Kept')`, [me]);
		const prepared = await prepareAccountExport(me);
		dbState.failOn = 'from "sessions" t';

		let text = '';
		for await (const chunk of streamAccountExport(prepared)) text += chunk;
		const doc = JSON.parse(text);

		expect(doc.complete).toBe(false);
		expect(doc.error).toEqual({ table: 'sessions', code: 'db_error:08006' });
		expect(doc.tables.avatars[0].name).toBe('Kept');
	});

	it('returns null for an account that is already deleted', async () => {
		const me = await makeUser('left@example.test');
		await q(`update users set deleted_at = now() where id = $1`, [me]);
		expect(await prepareAccountExport(me)).toBeNull();
	});

	it('exports every table the purge would later delete from or anonymize for the same account', async () => {
		const me = await makeUser('both@example.test', { wallet: 'THREEsyntheticWalletBoth111111111111111111111' });
		const [agent] = await q(`insert into agent_identities (user_id) values ($1) returning id`, [me]);
		const [avatar] = await q(`insert into avatars (owner_id, storage_key) values ($1, 'u/both/a.glb') returning id`, [me]);
		await q(`insert into avatar_comments (avatar_id, author_id, body) values ($1, $2, 'hi')`, [avatar.id, me]);
		await q(`insert into agent_withdrawals (user_id, agent_id, to_address) values ($1, $2, 'THREEsyntheticWalletBoth111111111111111111111')`, [me, agent.id]);
		const [ps] = await q(`insert into payment_sessions (user_id) values ($1) returning id`, [me]);
		await q(`insert into payment_session_executions (user_id, session_id, amount) values ($1, $2, 3)`, [me, ps.id]);
		await q(`insert into avatar_regen_jobs (user_id) values ($1)`, [me]);
		await q(`insert into orders (user_id, total) values ($1, 1)`, [me]);
		await q(`insert into home_invites (email) values ('both@example.test')`);
		await q(`insert into newsletter_subscribers (email) values ('both@example.test')`);
		await q(`insert into audit_log (user_id, action, meta) values ($1, 'delete_account', '{"released_username":"both"}')`, [me]);

		const { doc } = await exportOf(me);
		await q(`update users set deleted_at = $2 where id = $1`, [me, new Date(Date.now() - 31 * DAY).toISOString()]);
		const purge = await purgeDeletedAccounts({ olderThanDays: 30, limit: 5 });
		expect(purge.purged).toBe(1);

		const touched = Object.keys(purge.receipts[0].counts).map((label) => label.split(':')[1]);
		const exported = new Set(Object.keys(doc.tables));
		expect(touched.filter((t) => !exported.has(t))).toEqual([]);
	});
});
