// Per-agent opt-in to Cloud KMS (api/_lib/agent-key-seal.js), against a real
// in-process Postgres (PGlite). KMS wrap/unwrap are an in-process stand-in that
// only unwraps under the key name a data key was wrapped with. The contract: an
// owner's seal lifts every key the agent signs with into a KMS envelope that the
// env key cannot open, each still derives its stored address, nothing is written
// unless every key verifies, a rerun is a no-op, and a service without
// WALLET_KMS_KEY refuses instead of pretending.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@solana/web3.js';
import { Wallet } from 'ethers';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const ENV_KEY = 'agent-key-seal-test-env-key-0123456789-abcdefgh';
const KMS_KEY = 'projects/p/locations/us-central1/keyRings/custody/cryptoKeys/secret-box';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../api/_lib/db.js', async (importActual) => ({ ...(await importActual()), sql: (...args) => holder.db.sql(...args) }));

const kms = { down: false, wraps: 0 };
const masters = new Map();
async function masterFor(name) {
	if (!masters.has(name)) {
		const raw = webcrypto.getRandomValues(new Uint8Array(32));
		masters.set(name, await webcrypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
	}
	return masters.get(name);
}
vi.mock('../api/_lib/kms-envelope.js', async (importOriginal) => ({
	...(await importOriginal()),
	kmsWrap: async (dek, keyName) => {
		kms.wraps++;
		if (kms.down) throw new Error('KMS encrypt failed (503): unavailable');
		const iv = webcrypto.getRandomValues(new Uint8Array(12));
		const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, await masterFor(keyName), dek));
		return Buffer.concat([iv, ct]).toString('base64');
	},
	kmsUnwrap: async (wrapped, keyName) => {
		if (kms.down) throw new Error('KMS decrypt failed (503): unavailable');
		const raw = Buffer.from(wrapped, 'base64');
		return new Uint8Array(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await masterFor(keyName), raw.subarray(12)));
	},
}));
vi.mock('../api/_lib/gcp-auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getRuntimeAccessToken: async () => 'runtime-token',
}));

let box;
let seal;
let pg;
let sol;
let evm;
let session;

const AGENT = 'agent-1';
const row = async () => (await pg.query('SELECT meta, wallet_address FROM agent_identities WHERE id = $1', [AGENT])).rows[0];
const signer = async () => (await pg.query('SELECT session_secret_enc FROM agent_signers WHERE agent_id = $1', [AGENT])).rows[0];

beforeAll(async () => {
	process.env.NODE_ENV = 'test';
	delete process.env.VERCEL_ENV;
	process.env.JWT_SECRET = 'jwt-secret-for-agent-key-seal-tests-0123456789';
	box = await import('../api/_lib/secret-box.js');
	seal = await import('../api/_lib/agent-key-seal.js');
});

beforeEach(async () => {
	kms.down = false;
	kms.wraps = 0;
	process.env.WALLET_ENCRYPTION_KEY = ENV_KEY;
	process.env.WALLET_KMS_KEY = KMS_KEY;
	delete process.env.WALLET_KMS_WRITES;
	box.resetSecretBoxKmsCache();
	pg = new PGlite();
	await pg.exec(`
		CREATE TABLE agent_identities (id text PRIMARY KEY, user_id text, wallet_address text, meta jsonb, deleted_at timestamptz);
		CREATE TABLE agent_signers (agent_id text PRIMARY KEY, session_pubkey text, session_secret_enc text, updated_at timestamptz);
	`);
	holder.db = createPgliteSql({ pg });
	sol = Keypair.generate();
	evm = Wallet.createRandom();
	session = Keypair.generate();
	const meta = {
		solana_address: sol.publicKey.toBase58(),
		encrypted_solana_secret: await box.encryptSecret(Buffer.from(sol.secretKey).toString('base64')),
		encrypted_wallet_key: await box.encryptSecret(evm.privateKey),
		spend_limits: { daily_usd: 50 },
	};
	await pg.query('INSERT INTO agent_identities (id, user_id, wallet_address, meta) VALUES ($1, $2, $3, $4)', [AGENT, 'user-1', evm.address, JSON.stringify(meta)]);
	await pg.query('INSERT INTO agent_signers (agent_id, session_pubkey, session_secret_enc) VALUES ($1, $2, $3)', [
		AGENT, session.publicKey.toBase58(), await box.encryptSecret(Buffer.from(session.secretKey).toString('base64')),
	]);
});

afterEach(async () => {
	await pg.close();
	delete process.env.WALLET_KMS_KEY;
	delete process.env.WALLET_ENCRYPTION_KEY;
});

describe('agent key protection status', () => {
	it('lists every key the agent signs with as server-held before the owner opts in', async () => {
		const status = await seal.getAgentKeyProtection(AGENT);
		expect(status).toMatchObject({ available: true, mode: 'opt-in', all_sealed: false });
		expect(status.keys.map((k) => [k.id, k.protection])).toEqual([['solana', 'server'], ['evm', 'server'], ['session', 'server']]);
	});

	it('says sealing is unavailable on a service with no WALLET_KMS_KEY', async () => {
		delete process.env.WALLET_KMS_KEY;
		expect(await seal.getAgentKeyProtection(AGENT)).toMatchObject({ available: false, all_sealed: false });
	});
});

describe('sealing an agent wallet under Cloud KMS', () => {
	it('lifts every key into a KMS envelope the env key cannot open, keeping each address and the rest of meta', async () => {
		const result = await seal.sealAgentKeys(AGENT);
		expect(result.sealed.sort()).toEqual(['evm', 'session', 'solana']);
		const { meta, wallet_address } = await row();
		const { session_secret_enc } = await signer();
		for (const ct of [meta.encrypted_solana_secret, meta.encrypted_wallet_key, session_secret_enc]) {
			expect(box.isKmsSecret(ct)).toBe(true);
			expect(await box.openWithKeys(ct, box.secretBoxKeyCandidates())).toBeNull();
		}
		expect(Keypair.fromSecretKey(Buffer.from(await box.decryptSecret(meta.encrypted_solana_secret), 'base64')).publicKey.toBase58()).toBe(sol.publicKey.toBase58());
		expect(new Wallet(await box.decryptSecret(meta.encrypted_wallet_key)).address).toBe(wallet_address);
		expect(Keypair.fromSecretKey(Buffer.from(await box.decryptSecret(session_secret_enc), 'base64')).publicKey.toBase58()).toBe(session.publicKey.toBase58());
		expect(meta.spend_limits).toEqual({ daily_usd: 50 });
		expect((await seal.getAgentKeyProtection(AGENT)).all_sealed).toBe(true);
	});

	it('a second seal finds everything sealed and calls KMS for nothing', async () => {
		await seal.sealAgentKeys(AGENT);
		kms.wraps = 0;
		const again = await seal.sealAgentKeys(AGENT);
		expect(again.sealed).toEqual([]);
		expect(again.already.sort()).toEqual(['evm', 'session', 'solana']);
		expect(kms.wraps).toBe(0);
	});

	it('refuses on a service with no WALLET_KMS_KEY and leaves every key as it was', async () => {
		const before = await row();
		delete process.env.WALLET_KMS_KEY;
		await expect(seal.sealAgentKeys(AGENT)).rejects.toMatchObject({ code: 'key_sealing_unavailable', status: 503 });
		expect(await row()).toEqual(before);
	});

	// Writing a sealed copy of a key that does not derive the agent's address would
	// hide the mismatch behind an envelope; nothing is written unless all verify.
	it('writes nothing when any key fails to derive its stored address', async () => {
		await pg.query(`UPDATE agent_identities SET wallet_address = $1 WHERE id = $2`, [Wallet.createRandom().address, AGENT]);
		const before = await row();
		const beforeSigner = await signer();
		await expect(seal.sealAgentKeys(AGENT)).rejects.toMatchObject({ code: 'key_address_mismatch', status: 409 });
		expect(await row()).toEqual(before);
		expect(await signer()).toEqual(beforeSigner);
	});

	it('a KMS outage surfaces as a retryable error and changes nothing', async () => {
		const before = await row();
		kms.down = true;
		await expect(seal.sealAgentKeys(AGENT)).rejects.toMatchObject({ name: 'SecretBoxKmsError', retryable: true });
		expect(await row()).toEqual(before);
	});

	it('marks the agent so later writes for it stay sealed', async () => {
		expect(seal.sealOptsFor((await row()).meta)).toEqual({});
		await seal.sealAgentKeys(AGENT);
		const opts = seal.sealOptsFor((await row()).meta);
		expect(opts).toEqual({ seal: 'kms' });
		expect(box.isKmsSecret(await box.encryptSecret('replacement-key', opts))).toBe(true);
	});

	// A vanity upgrade, a custody transfer or a lazy re-provision writes a fresh
	// key for the agent; it must land sealed, not quietly back on the env key.
	it('fresh keys generated for a sealed agent are sealed too, and stay on the env key otherwise', async () => {
		const { generateSolanaAgentWallet, generateAgentWallet } = await import('../api/_lib/agent-wallet.js');
		const plainSol = await generateSolanaAgentWallet(seal.sealOptsFor((await row()).meta));
		expect(plainSol.encrypted_secret.startsWith('v2:')).toBe(true);
		await seal.sealAgentKeys(AGENT);
		const opts = seal.sealOptsFor((await row()).meta);
		const sealedSol = await generateSolanaAgentWallet(opts);
		const sealedEvm = await generateAgentWallet(opts);
		expect(box.isKmsSecret(sealedSol.encrypted_secret)).toBe(true);
		expect(box.isKmsSecret(sealedEvm.encrypted_key)).toBe(true);
		expect(await seal.sealOptsForAgent(AGENT)).toEqual({ seal: 'kms' });
	});
});
