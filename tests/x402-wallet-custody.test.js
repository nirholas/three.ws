// Wallet custody for the x402 loop (api/_lib/x402/wallet-custody.js plus
// migration 20261121120100) on a real in-process Postgres. The guarantee under
// test: no wallet the loop mints can be lost. Rows cannot be deleted or
// re-keyed, a replaced ciphertext is archived, every new key carries a second
// independent copy, a wallet whose primary key no longer opens is recovered from
// that copy, and the audit backfills and reports. Real secret-box and the real
// KMS envelope code run; only the Cloud KMS wrap/unwrap HTTP call is replaced.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@solana/web3.js';

import { createPgliteSql } from './_helpers/pglite-sql.js';

process.env.WALLET_ENCRYPTION_KEY = 'custody-test-key-0123456789abcdef0123456789';

const { encryptSecret, decryptSecret } = await import('../api/_lib/secret-box.js');
const { sealWithKms, openKmsEnvelope } = await import('../api/_lib/kms-envelope.js');
const custody = await import('../api/_lib/x402/wallet-custody.js');

const MIGRATION = readFileSync(new URL('../api/_lib/migrations/20261121120100_x402_wallet_custody.sql', import.meta.url), 'utf8');
const KEY = 'projects/p/locations/us-central1/keyRings/x402-wallet-custody/cryptoKeys/wallet-backup';

// Stand-in for the Cloud KMS encrypt/decrypt call: a reversible transform of the
// DEK, so the envelope code (AES-GCM, format, key naming) runs for real.
const flip = (b) => Buffer.from(b).map((x) => x ^ 0x5a);
const kms = { wraps: 0, down: false };
const wrap = async (dek) => { if (kms.down) throw new Error('KMS 503'); kms.wraps += 1; return flip(dek).toString('base64'); };
const unwrap = async (b64) => { if (kms.down) throw new Error('KMS 503'); return new Uint8Array(flip(Buffer.from(b64, 'base64'))); };

const deps = (over = {}) => ({
	encrypt: encryptSecret,
	decrypt: decryptSecret,
	sealBackup: (p, k) => sealWithKms(p, k, { wrap }),
	openBackup: (c) => openKmsEnvelope(c, { unwrap }),
	backupKeyName: KEY,
	...over,
});

// One PGlite per file; each test gets a clean public schema (DROP SCHEMA fires
// no row or truncate triggers, so the guards do not block the reset).
let pg;
let sql;
beforeAll(async () => {
	pg = new PGlite();
	sql = createPgliteSql({ pg }).sql;
});
beforeEach(async () => {
	kms.wraps = 0;
	kms.down = false;
	await pg.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
	// The two wallet tables as they stood before the custody migration.
	await pg.exec(`
		CREATE TABLE IF NOT EXISTS x402_fresh_wallets (id bigserial PRIMARY KEY, pubkey text NOT NULL UNIQUE, usdc_ata text NOT NULL DEFAULT '',
			encrypted_secret text NOT NULL, state text NOT NULL DEFAULT 'minted', job_kind text NOT NULL DEFAULT 'ring', job_slug text NOT NULL DEFAULT 's',
			updated_at timestamptz NOT NULL DEFAULT now());
		CREATE TABLE IF NOT EXISTS x402_ring_pool (pubkey text PRIMARY KEY, encrypted_secret text NOT NULL, enabled boolean NOT NULL DEFAULT true,
			last_used_at timestamptz, use_count bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());`);
	await pg.exec(MIGRATION);
});

async function insertFresh(kp, { backup = null, encrypted = null } = {}) {
	const enc = encrypted || await encryptSecret(Buffer.from(kp.secretKey).toString('base64'));
	await sql`INSERT INTO x402_fresh_wallets (pubkey, encrypted_secret, backup_secret) VALUES (${kp.publicKey.toBase58()}, ${enc}, ${backup})`;
}

describe('sealNewWalletKey', () => {
	it('returns two copies that each open to the wallet', async () => {
		const kp = Keypair.generate();
		const { encrypted, backup } = await custody.sealNewWalletKey(kp, deps());
		expect(backup.startsWith('kms1:')).toBe(true);
		const fromPrimary = await custody.recoverWalletKeypair({ pubkey: kp.publicKey.toBase58(), encrypted_secret: encrypted }, deps());
		const fromBackup = await custody.recoverWalletKeypair({ pubkey: kp.publicKey.toBase58(), encrypted_secret: 'garbage', backup_secret: backup }, deps());
		expect(fromPrimary.publicKey.equals(kp.publicKey)).toBe(true);
		expect(fromBackup.publicKey.equals(kp.publicKey)).toBe(true);
	});

	it('fails closed when the backup key is configured and KMS refuses', async () => {
		kms.down = true;
		await expect(custody.sealNewWalletKey(Keypair.generate(), deps())).rejects.toThrow(/KMS 503/);
	});

	it('mints with the primary copy only when no backup key is configured', async () => {
		const out = await custody.sealNewWalletKey(Keypair.generate(), deps({ backupKeyName: null }));
		expect(out.backup).toBeNull();
	});
});

describe('recoverWalletKeypair', () => {
	it('never returns a key that does not match the row pubkey', async () => {
		const a = Keypair.generate();
		const b = Keypair.generate();
		const encB = await encryptSecret(Buffer.from(b.secretKey).toString('base64'));
		await expect(custody.recoverWalletKeypair({ pubkey: a.publicKey.toBase58(), encrypted_secret: encB }, deps())).rejects.toThrow(/neither key copy/);
	});
});

describe('custody guard triggers', () => {
	it('refuses deleting or truncating a wallet row', async () => {
		await insertFresh(Keypair.generate());
		await expect(pg.exec('DELETE FROM x402_fresh_wallets')).rejects.toThrow(/never deleted/);
		await expect(pg.exec('TRUNCATE x402_fresh_wallets')).rejects.toThrow(/never deleted/);
		await sql`INSERT INTO x402_ring_pool (pubkey, encrypted_secret) VALUES ('p1', 'c1')`;
		await expect(pg.exec('DELETE FROM x402_ring_pool')).rejects.toThrow(/never deleted/);
	});

	it('refuses changing a pubkey or blanking a key', async () => {
		await insertFresh(Keypair.generate(), { backup: 'kms1:x' });
		await expect(pg.exec(`UPDATE x402_fresh_wallets SET pubkey = 'other'`)).rejects.toThrow(/never changes/);
		await expect(pg.exec(`UPDATE x402_fresh_wallets SET encrypted_secret = ''`)).rejects.toThrow(/cannot be blanked/);
		await expect(pg.exec(`UPDATE x402_fresh_wallets SET backup_secret = NULL`)).rejects.toThrow(/backup key cannot be blanked/);
	});

	it('archives the old ciphertext when a key is re-sealed, and the archive is append-only', async () => {
		const kp = Keypair.generate();
		await insertFresh(kp, { encrypted: 'old-cipher' });
		await sql`UPDATE x402_fresh_wallets SET encrypted_secret = 'new-cipher' WHERE pubkey = ${kp.publicKey.toBase58()}`;
		const hist = await sql`SELECT wallet_table, pubkey, column_name, old_ciphertext FROM x402_wallet_key_history`;
		expect(hist).toEqual([{ wallet_table: 'x402_fresh_wallets', pubkey: kp.publicKey.toBase58(), column_name: 'encrypted_secret', old_ciphertext: 'old-cipher' }]);
		await expect(pg.exec('DELETE FROM x402_wallet_key_history')).rejects.toThrow(/append-only/);
		await expect(pg.exec(`UPDATE x402_wallet_key_history SET old_ciphertext = 'x'`)).rejects.toThrow(/append-only/);
	});

	it('lets ordinary lifecycle updates through without touching history', async () => {
		await insertFresh(Keypair.generate());
		await sql`UPDATE x402_fresh_wallets SET state = 'closed'`;
		expect(await sql`SELECT 1 FROM x402_wallet_key_history`).toHaveLength(0);
	});
});

describe('auditWalletCustody', () => {
	it('backfills the KMS copy for wallets minted before it existed, then marks them verified', async () => {
		const kp = Keypair.generate();
		await insertFresh(kp);
		const poolKp = Keypair.generate();
		await sql`INSERT INTO x402_ring_pool (pubkey, encrypted_secret) VALUES (${poolKp.publicKey.toBase58()}, ${await encryptSecret(Buffer.from(poolKp.secretKey).toString('base64'))})`;

		const report = await custody.auditWalletCustody({ sql, deps: deps() });
		expect(report).toMatchObject({ checked: 2, ok: 2, backfilled: 2, missing_backup: 0, unrecoverable: [], primary_broken: [], backup_broken: [] });
		expect(custody.custodyNeedsAttention(report)).toBe(false);

		const [row] = await sql`SELECT backup_secret, custody_verified_at FROM x402_fresh_wallets`;
		expect(row.custody_verified_at).not.toBeNull();
		const recovered = await custody.recoverWalletKeypair({ pubkey: kp.publicKey.toBase58(), encrypted_secret: 'lost', backup_secret: row.backup_secret }, deps());
		expect(recovered.publicKey.equals(kp.publicKey)).toBe(true);
	});

	it('reports a wallet whose primary key no longer opens but stays recoverable from the backup', async () => {
		const kp = Keypair.generate();
		const { backup } = await custody.sealNewWalletKey(kp, deps());
		await insertFresh(kp, { encrypted: 'sealed-under-a-lost-env-key', backup });
		const report = await custody.auditWalletCustody({ sql, deps: deps() });
		expect(report.unrecoverable).toEqual([]);
		expect(report.primary_broken).toEqual([{ table: 'x402_fresh_wallets', pubkey: kp.publicKey.toBase58(), primary: 'unopenable' }]);
		expect(custody.custodyNeedsAttention(report)).toBe(true);
	});

	it('reports pubkeys only, never key material, for an unrecoverable wallet', async () => {
		const kp = Keypair.generate();
		await insertFresh(kp, { encrypted: 'nothing-opens-this' });
		const report = await custody.auditWalletCustody({ sql, deps: deps({ backupKeyName: null }) });
		expect(report.unrecoverable).toEqual([{ table: 'x402_fresh_wallets', pubkey: kp.publicKey.toBase58(), primary: 'unopenable', backup: 'missing' }]);
		expect(JSON.stringify(report)).not.toContain(Buffer.from(kp.secretKey).toString('base64'));
	});

	it('counts a missing backup as needing attention once the backup key is configured', async () => {
		await insertFresh(Keypair.generate());
		const report = await custody.auditWalletCustody({ sql, backfill: false, deps: deps() });
		expect(report.missing_backup).toBe(1);
		expect(report.ok).toBe(0);
		expect(custody.custodyNeedsAttention(report)).toBe(true);
	});

	it('stops at its deadline so the cron finishes inside its time limit, and resumes with the unverified rows', async () => {
		for (let i = 0; i < 3; i++) await insertFresh(Keypair.generate());
		const out = await custody.auditWalletCustody({ sql, tables: ['x402_fresh_wallets'], deps: deps(), deadlineAt: Date.now() - 1 });
		expect(out.truncated).toBe(true);
		expect(out.checked).toBe(0);
		const next = await custody.auditWalletCustody({ sql, tables: ['x402_fresh_wallets'], deps: deps(), concurrency: 2 });
		expect(next.truncated).toBe(false);
		expect(next.backfilled).toBe(3);
		const [{ n }] = await sql`SELECT count(*)::int AS n FROM x402_fresh_wallets WHERE custody_verified_at IS NULL`;
		expect(n).toBe(0);
	});

	it('records a backfill failure when KMS is down and leaves the row unverified', async () => {
		await insertFresh(Keypair.generate());
		const d = deps();
		d.sealBackup = async () => { throw new Error('KMS 503'); };
		const report = await custody.auditWalletCustody({ sql, deps: d });
		expect(report.backup_broken[0].backup).toBe('backfill_failed');
		// The operator has to see why, or a fleet-wide failure is undiagnosable.
		expect(report.backup_broken[0].error).toBe('KMS 503');
		const [row] = await sql`SELECT custody_verified_at FROM x402_fresh_wallets`;
		expect(row.custody_verified_at).toBeNull();
	});
});

describe('resealPrimaryFromBackup', () => {
	it('re-seals a primary that no longer opens from the KMS backup, archiving the old ciphertext', async () => {
		const kp = Keypair.generate();
		const healthy = Keypair.generate();
		const { backup } = await custody.sealNewWalletKey(kp, deps());
		await insertFresh(kp, { encrypted: 'sealed-under-a-rotated-key', backup });
		const h = await custody.sealNewWalletKey(healthy, deps());
		await insertFresh(healthy, { encrypted: h.encrypted, backup: h.backup });

		const out = await custody.resealPrimaryFromBackup({ sql, deps: deps() });
		expect(out).toEqual({ resealed: [{ table: 'x402_fresh_wallets', pubkey: kp.publicKey.toBase58() }], failed: [] });
		const [row] = await sql`SELECT encrypted_secret FROM x402_fresh_wallets WHERE pubkey = ${kp.publicKey.toBase58()}`;
		const back = await custody.recoverWalletKeypair({ pubkey: kp.publicKey.toBase58(), encrypted_secret: row.encrypted_secret }, deps());
		expect(back.publicKey.equals(kp.publicKey)).toBe(true);
		const hist = await sql`SELECT old_ciphertext FROM x402_wallet_key_history`;
		expect(hist).toEqual([{ old_ciphertext: 'sealed-under-a-rotated-key' }]);

		const report = await custody.auditWalletCustody({ sql, deps: deps() });
		expect(custody.custodyNeedsAttention(report)).toBe(false);
	});
});

describe('walletBackupKeyName', () => {
	it('accepts only a full crypto-key resource name', () => {
		expect(custody.walletBackupKeyName({ X402_WALLET_BACKUP_KMS_KEY: KEY })).toBe(KEY);
		expect(custody.walletBackupKeyName({ X402_WALLET_BACKUP_KMS_KEY: 'wallet-backup' })).toBeNull();
		expect(custody.walletBackupKeyName({})).toBeNull();
	});
});

describe('rotateBackupKey', () => {
	// Key-aware stand-in: each KMS key transforms the DEK differently, so an
	// envelope only opens under the key that sealed it, as with real Cloud KMS.
	const OLD = 'projects/old/locations/us-central1/keyRings/x402-wallet-custody/cryptoKeys/wallet-backup';
	const NEW = 'projects/new/locations/us-central1/keyRings/x402-wallet-custody/cryptoKeys/wallet-backup';
	const byteOf = (name) => (name === OLD ? 0x11 : name === NEW ? 0x22 : 0x33);
	const kwrap = async (dek, name) => Buffer.from(dek).map((x) => x ^ byteOf(name)).toString('base64');
	const kunwrap = async (b64, name) => new Uint8Array(Buffer.from(b64, 'base64').map((x) => x ^ byteOf(name)));
	const keyed = (over = {}) => deps({
		sealBackup: (p, k) => sealWithKms(p, k, { wrap: kwrap }),
		openBackup: (c) => openKmsEnvelope(c, { unwrap: kunwrap }),
		backupKeyName: NEW,
		...over,
	});
	const sealedUnder = (kp, key) => sealWithKms(Buffer.from(kp.secretKey).toString('base64'), key, { wrap: kwrap });
	const { kmsEnvelopeKeyName } = { kmsEnvelopeKeyName: (c) => JSON.parse(Buffer.from(c.slice(5), 'base64').toString()).k };

	it('dry run reports what would move and writes nothing', async () => {
		const a = Keypair.generate();
		const old = await sealedUnder(a, OLD);
		await insertFresh(a, { backup: old });
		const r = await custody.rotateBackupKey({ sql, deps: keyed() });
		expect(r.would_rotate).toBe(1);
		expect(r.rotated).toEqual([]);
		const [row] = await sql`SELECT backup_secret FROM x402_fresh_wallets`;
		expect(row.backup_secret).toBe(old);
	});

	it('moves every backup onto the configured key, archives the old copy, and skips current ones', async () => {
		const a = Keypair.generate();
		const b = Keypair.generate();
		const pool = Keypair.generate();
		const oldA = await sealedUnder(a, OLD);
		await insertFresh(a, { backup: oldA });
		await insertFresh(b, { backup: await sealedUnder(b, NEW) });
		const enc = await encryptSecret(Buffer.from(pool.secretKey).toString('base64'));
		await sql`INSERT INTO x402_ring_pool (pubkey, encrypted_secret, backup_secret) VALUES (${pool.publicKey.toBase58()}, ${enc}, ${await sealedUnder(pool, OLD)})`;

		const r = await custody.rotateBackupKey({ sql, deps: keyed(), apply: true });
		expect(r.rotated.map((x) => x.pubkey).sort()).toEqual([a.publicKey.toBase58(), pool.publicKey.toBase58()].sort());
		expect(r.current).toBe(1);
		expect(r.failed).toEqual([]);

		for (const [table, kp] of [['x402_fresh_wallets', a], ['x402_ring_pool', pool]]) {
			const [row] = table === 'x402_ring_pool'
				? await sql`SELECT backup_secret FROM x402_ring_pool WHERE pubkey = ${kp.publicKey.toBase58()}`
				: await sql`SELECT backup_secret FROM x402_fresh_wallets WHERE pubkey = ${kp.publicKey.toBase58()}`;
			expect(kmsEnvelopeKeyName(row.backup_secret)).toBe(NEW);
			// The primary is gone: the rotated backup alone recovers the wallet.
			const kp2 = await custody.recoverWalletKeypair({ pubkey: kp.publicKey.toBase58(), encrypted_secret: 'garbage', backup_secret: row.backup_secret }, keyed());
			expect(kp2.publicKey.equals(kp.publicKey)).toBe(true);
		}
		const hist = await sql`SELECT pubkey, column_name, old_ciphertext FROM x402_wallet_key_history WHERE pubkey = ${a.publicKey.toBase58()}`;
		expect(hist).toHaveLength(1);
		expect(hist[0].column_name).toBe('backup_secret');
		expect(hist[0].old_ciphertext).toBe(oldA);

		const again = await custody.rotateBackupKey({ sql, deps: keyed(), apply: true });
		expect(again.rotated).toEqual([]);
		expect(again.current).toBe(3);
	});

	it('never writes a backup that does not open to the wallet', async () => {
		const a = Keypair.generate();
		const other = Keypair.generate();
		// A backup that opens, but to a different wallet than the row names.
		const wrong = await sealedUnder(other, OLD);
		await insertFresh(a, { backup: wrong });
		const r = await custody.rotateBackupKey({ sql, deps: keyed(), apply: true });
		expect(r.rotated).toEqual([]);
		expect(r.failed).toHaveLength(1);
		expect(r.failed[0].pubkey).toBe(a.publicKey.toBase58());
		const [row] = await sql`SELECT backup_secret FROM x402_fresh_wallets`;
		expect(row.backup_secret).toBe(wrong);
	});

	it('leaves the row alone when the new copy cannot be proven', async () => {
		const a = Keypair.generate();
		const old = await sealedUnder(a, OLD);
		await insertFresh(a, { backup: old });
		const brokenSeal = (p) => sealWithKms(p, NEW, { wrap: async (dek) => Buffer.from(dek).map((x) => x ^ 0x77).toString('base64') });
		const r = await custody.rotateBackupKey({ sql, deps: keyed({ sealBackup: brokenSeal }), apply: true });
		expect(r.rotated).toEqual([]);
		expect(r.failed).toHaveLength(1);
		const [row] = await sql`SELECT backup_secret FROM x402_fresh_wallets`;
		expect(row.backup_secret).toBe(old);
	});

	// 2026-12-08: every backup (2,000 pool, 12,208 fresh wallets) was sealed under
	// the key in project three-ws, which became unreachable when that project lost
	// billing. The rotation opened the old copy first, so it could move none of
	// them, and the wallets were down to one openable copy. When the old key
	// cannot be reached, the new copy is rebuilt from the primary instead, proven
	// against the wallet's pubkey both ways, and the stranded copy is archived.
	const unreachableOld = async (b64, name) => {
		if (name === OLD) throw new Error('KMS: project three-ws billing is disabled');
		return kunwrap(b64, name);
	};

	it('rebuilds a backup from the primary when the old backup key is unreachable', async () => {
		const a = Keypair.generate();
		const old = await sealedUnder(a, OLD);
		await insertFresh(a, { backup: old });
		const d = keyed({ openBackup: (c) => openKmsEnvelope(c, { unwrap: unreachableOld }) });

		const dry = await custody.rotateBackupKey({ sql, deps: d });
		expect(dry).toMatchObject({ would_rotate: 1, from_primary: 1, failed: [] });

		const r = await custody.rotateBackupKey({ sql, deps: d, apply: true });
		expect(r.rotated).toEqual([{ table: 'x402_fresh_wallets', pubkey: a.publicKey.toBase58(), source: 'primary' }]);
		const [row] = await sql`SELECT backup_secret FROM x402_fresh_wallets`;
		expect(kmsEnvelopeKeyName(row.backup_secret)).toBe(NEW);
		const kp = await custody.recoverWalletKeypair({ pubkey: a.publicKey.toBase58(), encrypted_secret: 'garbage', backup_secret: row.backup_secret }, d);
		expect(kp.publicKey.equals(a.publicKey)).toBe(true);
		const hist = await sql`SELECT old_ciphertext FROM x402_wallet_key_history WHERE pubkey = ${a.publicKey.toBase58()}`;
		expect(hist.map((h) => h.old_ciphertext)).toEqual([old]);
	});

	it('never rebuilds from a primary that does not open to the wallet', async () => {
		const a = Keypair.generate();
		const other = Keypair.generate();
		const old = await sealedUnder(a, OLD);
		const wrongPrimary = await encryptSecret(Buffer.from(other.secretKey).toString('base64'));
		await insertFresh(a, { backup: old, encrypted: wrongPrimary });
		const d = keyed({ openBackup: (c) => openKmsEnvelope(c, { unwrap: unreachableOld }) });
		const r = await custody.rotateBackupKey({ sql, deps: d, apply: true });
		expect(r.rotated).toEqual([]);
		expect(r.failed).toHaveLength(1);
		const [row] = await sql`SELECT backup_secret FROM x402_fresh_wallets`;
		expect(row.backup_secret).toBe(old);
	});

	it('refuses to run with no backup key configured', async () => {
		await expect(custody.rotateBackupKey({ sql, deps: keyed({ backupKeyName: null }) })).rejects.toThrow(/no backup key/);
	});
});
