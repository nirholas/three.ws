// Re-seal into Cloud KMS (RESEAL_NEW_KMS_KEY) against a real in-process Postgres
// (PGlite). KMS wrap/unwrap are replaced by an in-process stand-in that only
// unwraps under the key name a data key was wrapped with. The contract: every
// record ends up a KMS envelope the env key cannot open, each still derives its
// stored address, the old ciphertext is backed up and restorable, a rerun is a
// no-op, an env-key rotation never downgrades a KMS row, and a KMS outage aborts
// the run instead of marking rows undecryptable.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@solana/web3.js';

const OLD_KEY = 'old-wallet-encryption-key-0123456789-abcdefghij';
const NEW_ENV_KEY = 'brand-new-dedicated-key-for-reseal-4455667788-zz';
const JWT = 'jwt-session-secret-value-1234567890-abcdefghijkl';
const KMS_KEY = 'projects/p/locations/us-central1/keyRings/custody/cryptoKeys/secret-box';

let kmsDown = false;
const masters = new Map();
async function masterFor(name) {
	if (!masters.has(name)) {
		const raw = webcrypto.getRandomValues(new Uint8Array(32));
		masters.set(name, await webcrypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
	}
	return masters.get(name);
}

vi.mock('../api/_lib/kms-envelope.js', async (importOriginal) => {
	const actual = await importOriginal();
	return {
		...actual,
		kmsWrap: async (dek, keyName) => {
			if (kmsDown) throw new Error('KMS encrypt failed (503): unavailable');
			const iv = webcrypto.getRandomValues(new Uint8Array(12));
			const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, await masterFor(keyName), dek));
			return Buffer.concat([iv, ct]).toString('base64');
		},
		kmsUnwrap: async (wrapped, keyName) => {
			if (kmsDown) throw new Error('KMS decrypt failed (503): unavailable');
			const raw = Buffer.from(wrapped, 'base64');
			return new Uint8Array(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await masterFor(keyName), raw.subarray(12)));
		},
	};
});

// The stand-in above needs no credential, but secret-box fetches the runtime
// service account's token before it calls wrap or unwrap. On a GCP VM whose
// metadata server has no account that fetch fails first, so the suite would
// depend on the machine it runs on. The token is stubbed for the stand-in.
vi.mock('../api/_lib/gcp-auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getRuntimeAccessToken: async () => 'test-runtime-token',
}));

let box;
let mod;
let pg;
let ring;

const b64 = (kp) => Buffer.from(kp.secretKey).toString('base64');

function pgDb(handle) {
	return {
		async query(text, params = []) {
			return (await handle.query(text, params)).rows;
		},
		async batch(statements) {
			await handle.transaction(async (tx) => {
				for (const [text, params] of statements) await tx.query(text, params);
			});
		},
	};
}

const ringRows = async () => (await pg.query('SELECT pubkey, encrypted_secret FROM x402_ring_pool ORDER BY pubkey')).rows;
const ringTarget = () => mod.TARGETS.filter((t) => t.id === 'x402_ring_pool.encrypted_secret');
const oldKeys = () => box.secretBoxKeyCandidates();

beforeAll(async () => {
	process.env.NODE_ENV = 'test';
	delete process.env.VERCEL_ENV;
	process.env.JWT_SECRET = JWT;
	box = await import('../api/_lib/secret-box.js');
	mod = await import('../scripts/reseal-custodial-wallets.mjs');
});

beforeEach(async () => {
	kmsDown = false;
	box.resetSecretBoxKmsCache();
	pg = new PGlite();
	await pg.exec('CREATE TABLE x402_ring_pool (pubkey text PRIMARY KEY, encrypted_secret text NOT NULL);');
	ring = [];
	for (let i = 0; i < 4; i++) {
		const kp = Keypair.generate();
		ring.push(kp);
		await pg.query('INSERT INTO x402_ring_pool (pubkey, encrypted_secret) VALUES ($1, $2)', [kp.publicKey.toBase58(), await box.sealWithKey(b64(kp), OLD_KEY)]);
	}
	process.env.WALLET_ENCRYPTION_KEY = OLD_KEY;
	process.env.WALLET_KMS_KEY = KMS_KEY;
});

afterEach(async () => {
	await pg.close();
	delete process.env.WALLET_ENCRYPTION_KEY;
	delete process.env.WALLET_KMS_KEY;
});

describe('reseal into Cloud KMS', () => {
	it('dry run counts what would move and writes nothing', async () => {
		const before = await ringRows();
		const report = await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: false, targets: ringTarget() });
		expect(report.target_kind).toBe('kms');
		expect(report.targets[0]).toMatchObject({ rows: 4, resealable: 4, current: 0, written: 0 });
		expect(await ringRows()).toEqual(before);
	});

	it('apply lifts every row into a KMS envelope the env key cannot open, keeping each address', async () => {
		const report = await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, batchSize: 3, targets: ringTarget() });
		expect(report.ok).toBe(true);
		expect(report.targets[0]).toMatchObject({ rows: 4, written: 4, undecryptable: 0, postcheck_failed: 0 });
		for (const row of await ringRows()) {
			expect(box.isKmsSecret(row.encrypted_secret)).toBe(true);
			expect(await box.openWithKeys(row.encrypted_secret, oldKeys())).toBeNull();
			const kp = Keypair.fromSecretKey(Buffer.from(await box.decryptSecret(row.encrypted_secret), 'base64'));
			expect(kp.publicKey.toBase58()).toBe(row.pubkey);
		}
		expect((await pg.query('SELECT count(*)::int AS n FROM custodial_reseal_backup')).rows[0].n).toBe(4);
	});

	// A backup row holding the old v2 ciphertext in plain sight would leave every
	// wallet open to a database dump plus the env key, the exact pair KMS closes.
	it('keeps the backed-up ciphertexts sealed under KMS, so a dump plus the env key opens nothing', async () => {
		await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() });
		const backups = (await pg.query('SELECT old_ciphertext, new_ciphertext FROM custodial_reseal_backup')).rows;
		expect(backups).toHaveLength(4);
		for (const b of backups) {
			expect(b.old_ciphertext.startsWith(mod.BACKUP_SEAL_PREFIX)).toBe(true);
			for (const v of [b.old_ciphertext, b.new_ciphertext, b.old_ciphertext.slice(mod.BACKUP_SEAL_PREFIX.length)]) {
				expect(await box.openWithKeys(v, oldKeys())).toBeNull();
			}
		}
	});

	it('--seal-backups lifts backup rows written by earlier env-key re-seals, and rollback still restores them', async () => {
		await mod.ensureBackupTable(pgDb(pg));
		const [first] = await ringRows();
		const legacyNew = await box.sealWithKey(b64(ring.find((k) => k.publicKey.toBase58() === first.pubkey)), NEW_ENV_KEY);
		await pg.query('UPDATE x402_ring_pool SET encrypted_secret = $1 WHERE pubkey = $2', [legacyNew, first.pubkey]);
		await pg.query('INSERT INTO custodial_reseal_backup (target, row_id, old_ciphertext, new_ciphertext) VALUES ($1, $2, $3, $4)', [
			'x402_ring_pool.encrypted_secret', first.pubkey, first.encrypted_secret, legacyNew,
		]);

		const dry = await mod.sealBackups({ db: pgDb(pg), keyName: KMS_KEY, apply: false });
		expect(dry).toMatchObject({ rows: 1, to_seal: 1, sealed: 0 });
		expect((await pg.query('SELECT old_ciphertext FROM custodial_reseal_backup')).rows[0].old_ciphertext).toBe(first.encrypted_secret);

		const done = await mod.sealBackups({ db: pgDb(pg), keyName: KMS_KEY, apply: true });
		expect(done).toMatchObject({ rows: 1, to_seal: 1, sealed: 1 });
		const [b] = (await pg.query('SELECT old_ciphertext, new_ciphertext FROM custodial_reseal_backup')).rows;
		expect(await box.openWithKeys(b.old_ciphertext, [OLD_KEY, NEW_ENV_KEY])).toBeNull();
		expect(await box.openWithKeys(b.new_ciphertext, [OLD_KEY, NEW_ENV_KEY])).toBeNull();
		expect(await mod.sealBackups({ db: pgDb(pg), keyName: KMS_KEY, apply: true })).toMatchObject({ rows: 1, to_seal: 0, sealed: 0 });

		const rolled = await mod.rollbackReseal({ db: pgDb(pg), targets: ringTarget() });
		expect(rolled.restored).toBe(1);
		expect((await ringRows()).find((r) => r.pubkey === first.pubkey).encrypted_secret).toBe(first.encrypted_secret);
	});

	it('a second run finds everything current and writes nothing', async () => {
		await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() });
		const again = await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() });
		expect(again.targets[0]).toMatchObject({ rows: 4, current: 4, resealable: 0, written: 0 });
	});

	it('rollback restores the env-key ciphertexts exactly', async () => {
		const before = await ringRows();
		await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() });
		const result = await mod.rollbackReseal({ db: pgDb(pg), targets: ringTarget() });
		expect(result.restored).toBe(4);
		expect(await ringRows()).toEqual(before);
	});

	it('an env-key rotation leaves KMS rows alone instead of reporting them undecryptable', async () => {
		await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() });
		const lifted = await ringRows();
		const report = await mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKey: NEW_ENV_KEY, apply: true, targets: ringTarget() });
		expect(report.targets[0]).toMatchObject({ rows: 4, kms_held: 4, undecryptable: 0, written: 0 });
		expect(await ringRows()).toEqual(lifted);
	});

	it('a KMS outage aborts the run and leaves every row as it was', async () => {
		const before = await ringRows();
		kmsDown = true;
		await expect(mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: KMS_KEY, apply: true, targets: ringTarget() }))
			.rejects.toMatchObject({ name: 'SecretBoxKmsError' });
		expect(await ringRows()).toEqual(before);
	});

	it('refuses a key that is not a full resource name, and both targets at once', async () => {
		await expect(mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKmsKey: 'secret-box', apply: false, targets: ringTarget() })).rejects.toThrow(/resource name/);
		await expect(mod.resealAll({ db: pgDb(pg), oldKeys: oldKeys(), newKey: NEW_ENV_KEY, newKmsKey: KMS_KEY, targets: ringTarget() })).rejects.toThrow(/not both/);
	});
});
