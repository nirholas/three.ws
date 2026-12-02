import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { webcrypto } from 'node:crypto';

// secret-box seals custodial secrets under Cloud KMS when WALLET_KMS_KEY is set.
// The KMS wrap/unwrap calls are replaced by an in-process stand-in that behaves
// like the real service where it matters: a wrapped data key only unwraps under
// the key name it was wrapped with, and a failure surfaces the way
// kms-envelope.js reports one ("KMS decrypt failed (503): ...").

const KEY_A = 'projects/p/locations/us-central1/keyRings/custody/cryptoKeys/secret-box';
const KEY_B = 'projects/p/locations/us-central1/keyRings/custody/cryptoKeys/secret-box-next';
const ATTACKER = 'projects/evil/locations/us-central1/keyRings/x/cryptoKeys/y';
const DEDICATED = 'dedicated-wallet-encryption-key-0987654321-XYZ';

const kmsCalls = { wrap: 0, unwrap: 0, tokens: [] };
// true for a 503 outage, or the HTTP status KMS should answer with.
let kmsDown = false;
const kmsDownStatus = () => (kmsDown === true ? 503 : kmsDown);

// AES-GCM under a per-key-name master stands in for the KMS-held key.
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
		kmsWrap: async (dek, keyName, opts = {}) => {
			kmsCalls.wrap++;
			kmsCalls.tokens.push(opts.token ?? null);
			if (kmsDown) throw new Error(`KMS encrypt failed (${kmsDownStatus()}): service unavailable`);
			const iv = webcrypto.getRandomValues(new Uint8Array(12));
			const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, await masterFor(keyName), dek));
			return Buffer.concat([iv, ct]).toString('base64');
		},
		kmsUnwrap: async (wrapped, keyName, opts = {}) => {
			kmsCalls.unwrap++;
			kmsCalls.tokens.push(opts.token ?? null);
			if (kmsDown) throw new Error(`KMS decrypt failed (${kmsDownStatus()}): service unavailable`);
			const raw = Buffer.from(wrapped, 'base64');
			try {
				const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await masterFor(keyName), raw.subarray(12));
				return new Uint8Array(plain);
			} catch {
				throw new Error('KMS decrypt failed (400): Decryption failed: the ciphertext is invalid.');
			}
		},
	};
});

// The two identities a production process could present to KMS: the runtime
// service account (metadata server) and the exported key in GCP_SERVICE_ACCOUNT_JSON.
vi.mock('../api/_lib/gcp-auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getGcpAccessToken: async () => 'token-from-service-account-key-file',
	getRuntimeAccessToken: async () => 'token-from-runtime-identity',
}));

const load = () => import('../api/_lib/secret-box.js');

beforeAll(() => {
	process.env.NODE_ENV = 'test';
	delete process.env.VERCEL_ENV;
	process.env.JWT_SECRET = 'test-jwt-secret-value-1234567890-abcdef_';
});

beforeEach(async () => {
	kmsCalls.wrap = 0;
	kmsCalls.unwrap = 0;
	kmsCalls.tokens = [];
	kmsDown = false;
	// The suites below pin the full switchover. The default, opt-in, has its own
	// suite at the end that clears this.
	process.env.WALLET_KMS_WRITES = 'all';
	(await load()).resetSecretBoxKmsCache();
});

afterEach(() => {
	delete process.env.WALLET_KMS_WRITES;
	delete process.env.WALLET_KMS_KEY;
	delete process.env.WALLET_KMS_KEY_PREVIOUS;
	delete process.env.WALLET_ENCRYPTION_KEY;
});

describe('secret-box under Cloud KMS', () => {
	it('keeps its local prefix equal to the one kms-envelope writes', async () => {
		const { KMS_SECRET_PREFIX } = await load();
		const { KMS_PREFIX } = await vi.importActual('../api/_lib/kms-envelope.js');
		expect(KMS_SECRET_PREFIX).toBe(KMS_PREFIX);
	});

	it('seals new secrets as KMS envelopes and opens them again', async () => {
		const { encryptSecret, decryptSecret, isEncryptedSecret, isKmsSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('base64-solana-secret');
		expect(isKmsSecret(ct)).toBe(true);
		expect(isEncryptedSecret(ct)).toBe(true);
		expect(ct).not.toContain('base64-solana-secret');
		expect(await decryptSecret(ct)).toBe('base64-solana-secret');
		expect(kmsCalls.wrap).toBe(1);
	});

	// The point of the change: the env key no longer opens anything sealed under KMS.
	it('is not opened by WALLET_ENCRYPTION_KEY alone', async () => {
		const { encryptSecret, openWithKeys, secretBoxKeyCandidates } = await load();
		process.env.WALLET_ENCRYPTION_KEY = DEDICATED;
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('agent-wallet-key');
		expect(await openWithKeys(ct, secretBoxKeyCandidates())).toBe(null);
	});

	it('keeps opening v2 records written before KMS was switched on', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_ENCRYPTION_KEY = DEDICATED;
		const legacy = await encryptSecret('written-before-kms');
		expect(legacy.startsWith('v2:')).toBe(true);
		process.env.WALLET_KMS_KEY = KEY_A;
		expect(await decryptSecret(legacy)).toBe('written-before-kms');
	});

	it('opens records under a retired KMS key listed in WALLET_KMS_KEY_PREVIOUS', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const old = await encryptSecret('sealed-under-a');
		process.env.WALLET_KMS_KEY = KEY_B;
		process.env.WALLET_KMS_KEY_PREVIOUS = KEY_A;
		expect(await decryptSecret(old)).toBe('sealed-under-a');
		const fresh = await encryptSecret('sealed-under-b');
		const { kmsEnvelopeKeyName } = await vi.importActual('../api/_lib/kms-envelope.js');
		expect(kmsEnvelopeKeyName(fresh)).toBe(KEY_B);
	});

	// An envelope names its own key. A row rewritten by someone with database
	// access must not steer the service to a key they control.
	it('refuses an envelope naming a key the service was not configured with', async () => {
		const { decryptSecret, resetSecretBoxKmsCache } = await load();
		const { sealWithKms, kmsWrap } = await import('../api/_lib/kms-envelope.js');
		const planted = await sealWithKms('attacker-chosen-key', ATTACKER, { wrap: kmsWrap });
		process.env.WALLET_KMS_KEY = KEY_A;
		resetSecretBoxKmsCache();
		await expect(decryptSecret(planted)).rejects.toMatchObject({ code: 'secret_box_kms_key_not_allowed' });
		delete process.env.WALLET_KMS_KEY;
		await expect(decryptSecret(planted)).rejects.toMatchObject({ code: 'secret_box_kms_not_configured', retryable: false });
	});

	it('reports a KMS outage on open as a retryable KMS error, never a lost key', async () => {
		const { encryptSecret, decryptSecret, isSecretBoxKmsError } = await load();
		const { isUnrecoverableSecret } = await import('../api/_lib/agent-pumpfun.js');
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('still-intact');
		kmsDown = true;
		const err = await decryptSecret(ct).catch((e) => e);
		expect(isSecretBoxKmsError(err)).toBe(true);
		expect(err.status).toBe(503);
		expect(err.retryable).toBe(true);
		expect(isUnrecoverableSecret(err)).toBe(false);
		expect(err.message).not.toMatch(/decrypt failed/i);
		kmsDown = false;
		expect(await decryptSecret(ct)).toBe('still-intact');
	});

	it('fails a write closed when KMS is down instead of falling back to the env key', async () => {
		const { encryptSecret, isSecretBoxKmsError } = await load();
		process.env.WALLET_ENCRYPTION_KEY = DEDICATED;
		process.env.WALLET_KMS_KEY = KEY_A;
		kmsDown = true;
		const err = await encryptSecret('must-not-be-sealed-weaker').catch((e) => e);
		expect(isSecretBoxKmsError(err)).toBe(true);
	});

	it('rejects a WALLET_KMS_KEY that is not a full key resource name', async () => {
		const { encryptSecret } = await load();
		process.env.WALLET_KMS_KEY = 'secret-box';
		await expect(encryptSecret('x')).rejects.toMatchObject({ code: 'secret_box_kms_misconfigured' });
	});

	it('reuses an unwrapped data key for repeat opens of the same record', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('signing-burst');
		expect(await decryptSecret(ct)).toBe('signing-burst');
		expect(await decryptSecret(ct)).toBe('signing-burst');
		expect(await decryptSecret(ct)).toBe('signing-burst');
		expect(kmsCalls.unwrap).toBe(1);
	});

	it('openWithKmsKey opens only envelopes sealed under the named key', async () => {
		const { sealWithKmsKey, openWithKmsKey } = await load();
		const ct = await sealWithKmsKey('reseal-target', KEY_A);
		expect(await openWithKmsKey(ct, KEY_A)).toBe('reseal-target');
		expect(await openWithKmsKey(ct, KEY_B)).toBe(null);
		expect(await openWithKmsKey('v2:AAAA', KEY_A)).toBe(null);
	});
});

// vanity_inventory rows tagged 'aes-256-gcm' are secret-box records. Once
// secret-box writes KMS envelopes, such a row carries the kms1 prefix too, and the
// vault must hand it to secret-box rather than force VANITY_KMS_KEY onto it.
describe('vanity vault rows sealed by secret-box under WALLET_KMS_KEY', () => {
	afterEach(() => {
		delete process.env.VANITY_KMS_KEY;
	});

	it('opens a secret-box row with the wallet KMS key even when VANITY_KMS_KEY is set', async () => {
		const { sealSecret, openSecret, SCHEME_SECRETBOX } = await import('../api/_lib/vanity-vault.js');
		process.env.WALLET_KMS_KEY = KEY_A;
		const { ciphertext, scheme } = await sealSecret('vanity-keypair-json');
		expect(scheme).toBe(SCHEME_SECRETBOX);
		process.env.VANITY_KMS_KEY = KEY_B;
		expect(await openSecret(ciphertext, scheme)).toBe('vanity-keypair-json');
		// A row whose scheme column was lost still dispatches on the key it names.
		expect(await openSecret(ciphertext)).toBe('vanity-keypair-json');
	});
});

describe('write-key binding moves from the env key to the KMS key', () => {
	function fakeSettings() {
		const rows = new Map();
		const sql = async (strings, ...values) => {
			const text = strings.join('?');
			if (text.startsWith('INSERT')) {
				if (!rows.has(values[0])) rows.set(values[0], JSON.parse(values[1]));
				return [];
			}
			if (text.startsWith('SELECT')) return rows.has(values[0]) ? [{ value: rows.get(values[0]) }] : [];
			if (text.startsWith('UPDATE')) {
				rows.set(values[1], JSON.parse(values[0]));
				return [];
			}
			throw new Error(`unexpected sql: ${text}`);
		};
		return { sql, rows };
	}

	it('lets the first KMS write take over a database bound to the env key, and refuses env writes after', async () => {
		const { verifyWriteKey, secretBoxKeyFingerprint, WRITE_KEY_SETTING } = await load();
		const { sql, rows } = fakeSettings();
		await verifyWriteKey(sql, DEDICATED, []);
		const moved = await verifyWriteKey(sql, `kms:${KEY_A}`, [DEDICATED]);
		expect(moved.rotated).toBe(true);
		expect(rows.get(WRITE_KEY_SETTING).fingerprint).toBe(await secretBoxKeyFingerprint(`kms:${KEY_A}`));
		await expect(verifyWriteKey(sql, DEDICATED, [])).rejects.toMatchObject({ code: 'secret_box_key_mismatch' });
		// Rollback: the KMS key listed as retired lets env-key writes take it back.
		const back = await verifyWriteKey(sql, DEDICATED, [`kms:${KEY_A}`]);
		expect(back.rotated).toBe(true);
	});
});

describe('secret-box KMS edge cases found in the audit', () => {
	it('calls KMS as the runtime identity, never as a service-account key file', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('sealed-by-the-service');
		expect(await decryptSecret(ct)).toBe('sealed-by-the-service');
		expect(kmsCalls.tokens.length).toBe(2);
		expect(new Set(kmsCalls.tokens)).toEqual(new Set(['token-from-runtime-identity']));
	});

	it('still lets an operator CLI call KMS as the operator', async () => {
		const { encryptSecret, useOperatorKmsToken } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		useOperatorKmsToken(async () => 'token-from-operator-gcloud');
		try {
			await encryptSecret('sealed-by-the-operator');
		} finally {
			useOperatorKmsToken(null);
		}
		expect(kmsCalls.tokens).toEqual(['token-from-operator-gcloud']);
	});

	// wrap() answers with err.status. A KMS 403 (binding removed) or 400 (damaged
	// wrapped key) must reach the caller as our 503, never as their own 403/400
	// carrying the internal KMS message.
	it('answers 503 whatever KMS answered, and keeps the KMS status apart', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('still-intact');
		for (const kmsStatus of [403, 400, 404, 503]) {
			(await load()).resetSecretBoxKmsCache();
			kmsDown = kmsStatus;
			const err = await decryptSecret(ct).catch((e) => e);
			expect(err).toMatchObject({ name: 'SecretBoxKmsError', status: 503, kmsStatus });
		}
	});

	it('openWithKmsKey reports a malformed envelope as unopenable instead of throwing', async () => {
		const { openWithKmsKey, KMS_SECRET_PREFIX } = await load();
		await expect(openWithKmsKey(`${KMS_SECRET_PREFIX}abc`, KEY_A)).resolves.toBeNull();
		const noKey = KMS_SECRET_PREFIX + Buffer.from(JSON.stringify({ v: 1, k: 'nope', dek: 'x', iv: 'y', ct: 'z' })).toString('base64');
		await expect(openWithKmsKey(noKey, KEY_A)).resolves.toBeNull();
	});

	it('marks a refused key and a misconfigured key name as permanent, an outage as retryable', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const sealed = await encryptSecret('agent-secret');
		process.env.WALLET_KMS_KEY = KEY_B;
		await expect(decryptSecret(sealed)).rejects.toMatchObject({ code: 'secret_box_kms_key_not_allowed', retryable: false });
		process.env.WALLET_KMS_KEY = 'not-a-key';
		await expect(encryptSecret('x')).rejects.toMatchObject({ code: 'secret_box_kms_misconfigured', retryable: false });
		process.env.WALLET_KMS_KEY = KEY_A;
		(await load()).resetSecretBoxKmsCache();
		kmsDown = true;
		await expect(decryptSecret(sealed)).rejects.toMatchObject({ code: 'secret_box_kms_unavailable', retryable: true });
	});

	it('drops expired data keys instead of serving or holding them past the TTL', async () => {
		const { encryptSecret, decryptSecret, secretBoxKmsCacheSize } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const sealed = await encryptSecret('agent-secret');
		await decryptSecret(sealed);
		expect(secretBoxKmsCacheSize()).toBe(1);
		vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000 });
		try {
			expect(secretBoxKmsCacheSize()).toBe(0);
			kmsCalls.unwrap = 0;
			await decryptSecret(sealed);
			expect(kmsCalls.unwrap).toBe(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('makes one KMS call for a burst of concurrent opens of the same record', async () => {
		const { encryptSecret, decryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const sealed = await encryptSecret('agent-secret');
		kmsCalls.unwrap = 0;
		const out = await Promise.all(Array.from({ length: 8 }, () => decryptSecret(sealed)));
		expect(out.every((v) => v === 'agent-secret')).toBe(true);
		expect(kmsCalls.unwrap).toBe(1);
	});
});

// The default once WALLET_KMS_KEY is set: every service can open KMS envelopes,
// but new secrets stay on the env key unless the caller asks for KMS (an owner
// who sealed their agent's wallet). Only WALLET_KMS_WRITES=all switches every
// write over.
describe('opt-in KMS writes (WALLET_KMS_WRITES unset)', () => {
	beforeEach(() => {
		delete process.env.WALLET_KMS_WRITES;
		process.env.WALLET_ENCRYPTION_KEY = DEDICATED;
	});

	it('keeps writing env-key records while still opening KMS envelopes', async () => {
		const { encryptSecret, decryptSecret, sealWithKmsKey, walletKmsWriteMode } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		expect(walletKmsWriteMode()).toBe('opt-in');
		const plain = await encryptSecret('not-opted-in');
		expect(plain.startsWith('v2:')).toBe(true);
		expect(kmsCalls.wrap).toBe(0);
		const sealed = await sealWithKmsKey('opted-in', KEY_A);
		expect(await decryptSecret(sealed)).toBe('opted-in');
		expect(await decryptSecret(plain)).toBe('not-opted-in');
	});

	it('seals under KMS when the caller asks for it', async () => {
		const { encryptSecret, decryptSecret, isKmsSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		const ct = await encryptSecret('owner-chose-hsm', { seal: 'kms' });
		expect(isKmsSecret(ct)).toBe(true);
		expect(await decryptSecret(ct)).toBe('owner-chose-hsm');
	});

	// Silently writing an env-key record after the owner asked for the HSM would
	// tell them their key is protected when it is not.
	it('refuses a KMS request on a service with no WALLET_KMS_KEY instead of downgrading', async () => {
		const { encryptSecret } = await load();
		await expect(encryptSecret('owner-chose-hsm', { seal: 'kms' })).rejects.toMatchObject({
			name: 'SecretBoxKmsError', code: 'secret_box_kms_not_configured', retryable: false,
		});
	});

	it('WALLET_KMS_WRITES=all seals every new write', async () => {
		const { encryptSecret, isKmsSecret, walletKmsWriteMode } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		process.env.WALLET_KMS_WRITES = 'all';
		expect(walletKmsWriteMode()).toBe('all');
		expect(isKmsSecret(await encryptSecret('everyone'))).toBe(true);
	});

	it('rejects an unknown WALLET_KMS_WRITES value instead of guessing', async () => {
		const { encryptSecret } = await load();
		process.env.WALLET_KMS_KEY = KEY_A;
		process.env.WALLET_KMS_WRITES = 'yes';
		await expect(encryptSecret('x')).rejects.toMatchObject({ code: 'secret_box_kms_misconfigured' });
	});
});
