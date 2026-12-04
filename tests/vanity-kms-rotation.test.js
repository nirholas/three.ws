// Moving the vanity inventory onto a new Cloud KMS key (rotateVaultKmsKey in
// api/_lib/vanity-vault.js) on a real in-process Postgres. The real envelope
// code runs; only the Cloud KMS wrap/unwrap call is replaced by a key-aware
// stand-in, so an envelope opens only under the key that sealed it.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@solana/web3.js';

import { createPgliteSql } from './_helpers/pglite-sql.js';
import { sealWithKms, openKmsEnvelope, kmsEnvelopeKeyName } from '../api/_lib/kms-envelope.js';
import { rotateVaultKmsKey, SCHEME_KMS_ENVELOPE } from '../api/_lib/vanity-vault.js';

const OLD = 'projects/old/locations/us-central1/keyRings/three-vanity/cryptoKeys/inventory-secrets';
const NEW = 'projects/new/locations/us-central1/keyRings/three-vanity/cryptoKeys/inventory-secrets';
const byteOf = (name) => (name === OLD ? 0x11 : name === NEW ? 0x22 : 0x33);
const wrap = async (dek, name) => Buffer.from(dek).map((x) => x ^ byteOf(name)).toString('base64');
const unwrap = async (b64, name) => new Uint8Array(Buffer.from(b64, 'base64').map((x) => x ^ byteOf(name)));
const open = (c) => openKmsEnvelope(c, { unwrap });
const seal = (p, k) => sealWithKms(p, k, { wrap });

const bundleOf = (kp) => JSON.stringify({ format: 'keypair', address: kp.publicKey.toBase58(), secretKey: Array.from(kp.secretKey) });

let pg;
let sql;
beforeAll(async () => {
	pg = new PGlite();
	sql = createPgliteSql({ pg }).sql;
});
beforeEach(async () => {
	await pg.exec(`DROP TABLE IF EXISTS vanity_inventory;
		CREATE TABLE vanity_inventory (id bigserial PRIMARY KEY, address text NOT NULL, secret_ciphertext text,
			secret_scheme text NOT NULL, status text NOT NULL DEFAULT 'available', updated_at timestamptz NOT NULL DEFAULT now());`);
});

async function insert(address, ciphertext, scheme = SCHEME_KMS_ENVELOPE) {
	const [r] = await sql`INSERT INTO vanity_inventory (address, secret_ciphertext, secret_scheme) VALUES (${address}, ${ciphertext}, ${scheme}) RETURNING id`;
	return r.id;
}

describe('rotateVaultKmsKey', () => {
	it('dry run counts what would move and writes nothing', async () => {
		const kp = Keypair.generate();
		const c = await seal(bundleOf(kp), OLD);
		await insert(kp.publicKey.toBase58(), c);
		const archived = [];
		const r = await rotateVaultKmsKey({ sql, target: NEW, open, seal, archive: async (rows) => archived.push(...rows) });
		expect(r.would_rotate).toBe(1);
		expect(archived).toEqual([]);
		const [row] = await sql`SELECT secret_ciphertext FROM vanity_inventory`;
		expect(row.secret_ciphertext).toBe(c);
	});

	it('moves vault rows onto the new key, archives the old ciphertext first, and skips other rows', async () => {
		const a = Keypair.generate();
		const b = Keypair.generate();
		const oldA = await seal(bundleOf(a), OLD);
		const idA = await insert(a.publicKey.toBase58(), oldA);
		await insert(b.publicKey.toBase58(), await seal(bundleOf(b), NEW));
		await insert('SecretBoxRow111', 'v1:not-a-kms-row', 'aes-256-gcm');
		await insert('Destroyed111', null);

		const archived = [];
		const r = await rotateVaultKmsKey({ sql, target: NEW, open, seal, apply: true, archive: async (rows) => archived.push(...rows) });
		expect(r.rotated).toEqual([{ id: idA, address: a.publicKey.toBase58() }]);
		expect(r.current).toBe(1);
		expect(r.failed).toEqual([]);
		expect(archived).toHaveLength(1);
		expect(archived[0].old_ciphertext).toBe(oldA);

		const [row] = await sql`SELECT secret_ciphertext, secret_scheme FROM vanity_inventory WHERE id = ${idA}`;
		expect(kmsEnvelopeKeyName(row.secret_ciphertext)).toBe(NEW);
		expect(JSON.parse(await open(row.secret_ciphertext)).address).toBe(a.publicKey.toBase58());

		const again = await rotateVaultKmsKey({ sql, target: NEW, open, seal, apply: true });
		expect(again.rotated).toEqual([]);
		expect(again.current).toBe(2);
	});

	it('a rotated row opens the way the service opens it: by the key its envelope names', async () => {
		const kp = Keypair.generate();
		await insert(kp.publicKey.toBase58(), await seal(bundleOf(kp), OLD));
		await rotateVaultKmsKey({ sql, target: NEW, open, seal, apply: true });
		const [row] = await sql`SELECT secret_ciphertext FROM vanity_inventory`;
		// openSecret passes keyName null when VANITY_KMS_KEY is unset (production),
		// so the unwrap runs under the envelope's own key, now the new one.
		const seen = [];
		const plain = await openKmsEnvelope(row.secret_ciphertext, { keyName: null, unwrap: async (b, name) => { seen.push(name); return unwrap(b, name); } });
		expect(seen).toEqual([NEW]);
		expect(JSON.parse(plain).address).toBe(kp.publicKey.toBase58());
	});

	it('never writes a row whose envelope holds a different address', async () => {
		const a = Keypair.generate();
		const other = Keypair.generate();
		const wrong = await seal(bundleOf(other), OLD);
		await insert(a.publicKey.toBase58(), wrong);
		const r = await rotateVaultKmsKey({ sql, target: NEW, open, seal, apply: true });
		expect(r.rotated).toEqual([]);
		expect(r.failed).toHaveLength(1);
		const [row] = await sql`SELECT secret_ciphertext FROM vanity_inventory`;
		expect(row.secret_ciphertext).toBe(wrong);
	});

	it('leaves the row alone when the new envelope cannot be proven', async () => {
		const kp = Keypair.generate();
		const c = await seal(bundleOf(kp), OLD);
		await insert(kp.publicKey.toBase58(), c);
		const badSeal = (p, k) => sealWithKms(p, k, { wrap: async (dek) => Buffer.from(dek).map((x) => x ^ 0x77).toString('base64') });
		const r = await rotateVaultKmsKey({ sql, target: NEW, open, seal: badSeal, apply: true });
		expect(r.rotated).toEqual([]);
		expect(r.failed).toHaveLength(1);
		const [row] = await sql`SELECT secret_ciphertext FROM vanity_inventory`;
		expect(row.secret_ciphertext).toBe(c);
	});
});
