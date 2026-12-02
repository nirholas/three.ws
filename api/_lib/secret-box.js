// Secret box — the single AES-256-GCM encrypt/decrypt primitive for every
// custodial secret the platform stores at rest (agent wallet keys, pump.fun coin
// creator keys). Kept dependency-free (only `env` + webcrypto) so it can be
// imported by lean call sites — a Solana-only CLI or the coin treasury — without
// dragging in ethers/EVM providers.
//
// Key management (v2): the encryption key derives from a DEDICATED secret
// (WALLET_ENCRYPTION_KEY) — independent of JWT_SECRET — with a RANDOM per-record
// salt embedded in each ciphertext. v1 ciphertexts (no version tag, JWT_SECRET +
// constant salt) still decrypt via the legacy branch so older records keep
// working; new writes always use v2. Set WALLET_ENCRYPTION_KEY in every
// environment that holds custodial secrets; until it is set the code falls back
// to JWT_SECRET (with a one-time warning) so deploys don't break.
//
// Decryption is intentionally tolerant: a record is tried against the dedicated
// key, then every retired key in WALLET_ENCRYPTION_KEY_PREVIOUS, then JWT_SECRET.
// That keeps two classes of record readable that would otherwise be lost forever:
// v2 records written under the JWT_SECRET fallback before a dedicated key existed,
// and records written under a key that has since been rotated out. Encryption is
// NOT tolerant: it always uses the current dedicated key (fail-closed in prod), so
// rotation upgrades records as they are rewritten and never depends on JWT_SECRET.
//
// Cloud KMS (kms1): when WALLET_KMS_KEY names a Cloud KMS crypto key, the service
// opens KMS envelopes, and the writes WALLET_KMS_WRITES selects are KMS envelopes
// instead of v2 records: by default ("opt-in") only those a caller asks for with
// encryptSecret(plaintext, { seal: 'kms' }), such as an agent wallet whose owner
// chose the HSM; with "all", every new write. Each secret gets its own random data
// key, and that data key is wrapped by KMS, which never lets the key itself out.
// Opening a record then needs a live KMS call that IAM grants per service account
// and Cloud Audit Logs record, so a database dump plus every env var on the
// service (WALLET_ENCRYPTION_KEY included) opens nothing. v2 and v1 records keep
// opening as before until scripts/reseal-custodial-wallets.mjs lifts them into
// KMS. A KMS failure is a SecretBoxKmsError, never an AES OperationError: an
// outage must not read as a lost key to the code that re-keys dead wallets.

import { createHash, webcrypto } from 'node:crypto';
import { env } from './env.js';

const subtle = globalThis.crypto?.subtle || webcrypto.subtle;
const randomBytes = (n) => {
	const b = new Uint8Array(n);
	(globalThis.crypto || webcrypto).getRandomValues(b);
	return b;
};

export const V2_PREFIX = 'v2:';
const LEGACY_SALT = new TextEncoder().encode('agent-wallet-v1');
let _warnedFallback = false;

const IS_PROD =
	env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production';

// Dedicated master secret for at-rest encryption, decoupled from JWT_SECRET.
//
// In production we FAIL CLOSED: a missing/short WALLET_ENCRYPTION_KEY must never
// silently downgrade custodial-secret confidentiality to JWT_SECRET (the most
// widely-handled secret on the platform — a JWT_SECRET leak would then decrypt
// every wallet, and rotating it to invalidate sessions would brick every wallet
// whose ciphertext used the fallback). The JWT_SECRET fallback survives only
// outside production so local/CI/preview keep working without extra setup.
function walletMasterSecret() {
	const dedicated = env.WALLET_ENCRYPTION_KEY;
	if (dedicated && dedicated.length >= 32) return dedicated;
	if (IS_PROD) {
		throw new Error(
			'[secret-box] WALLET_ENCRYPTION_KEY is required in production and must be ' +
				'>=32 chars. Refusing to encrypt/decrypt custodial secrets under the ' +
				'JWT_SECRET fallback. Set a dedicated WALLET_ENCRYPTION_KEY.',
		);
	}
	if (dedicated && dedicated.length >= 16) return dedicated;
	if (!_warnedFallback) {
		_warnedFallback = true;
		console.warn(
			'[secret-box] WALLET_ENCRYPTION_KEY is not set (or too short); falling back to ' +
				'JWT_SECRET for custodial secret encryption. Set a dedicated WALLET_ENCRYPTION_KEY ' +
				'(>=32 chars) so secret confidentiality does not depend on the session secret. ' +
				'(This fallback is disabled in production.)',
		);
	}
	return env.JWT_SECRET;
}

// Retired encryption keys, newest first, from WALLET_ENCRYPTION_KEY_PREVIOUS
// (comma or whitespace separated so several rotations can stack).
//
// Why this exists: a WALLET_ENCRYPTION_KEY rotation used to be a one-way door.
// The Vercel to Cloud Run migration (2026-07) changed the key with no read path
// back to the old one, and every ciphertext written under the retired key became
// permanently unopenable. That is not a degraded mode, it is destroyed custody:
// the wallet's SOL stays visible on chain and can never be signed for again.
// Measured 2026-08-01 by scripts/audit-custodial-key-health.mjs: 8 of 565
// custodial wallets, holding 0.49 SOL, of which 0.35 SOL belongs to CUSTOMERS
// who can no longer withdraw it.
//
// Decrypt therefore accepts retired keys; encrypt never does (see encryptSecret),
// so a rotation upgrades records as they are rewritten and old keys can be
// dropped from the list once nothing opens with them.
function retiredSecrets() {
	return String(env.WALLET_ENCRYPTION_KEY_PREVIOUS || '')
		.split(/[\s,]+/)
		.map((s) => s.trim())
		.filter((s) => s.length >= 16);
}

/**
 * Every secret a decrypt may try, in priority order: the current dedicated key,
 * then retired keys newest-first, then JWT_SECRET (v2 records written before a
 * dedicated key existed used it, and v1 records always did).
 *
 * Exported so a key-health audit can report WHICH key opened a record without
 * re-deriving this precedence and drifting from it.
 *
 * @returns {string[]} deduped, non-empty candidates
 */
export function secretBoxKeyCandidates() {
	const candidates = [];
	try { candidates.push(walletMasterSecret()); } catch { /* prod w/o dedicated key: retired + JWT below */ }
	candidates.push(...retiredSecrets());
	// env.JWT_SECRET is a REQUIRED accessor: it throws when unset, which made the
	// `if (jwt)` guard below unreachable and turned "no JWT_SECRET" into a hard
	// decrypt failure even for a deployment holding a perfectly good dedicated
	// WALLET_ENCRYPTION_KEY. JWT_SECRET is only ever a legacy fallback candidate
	// here, so its absence must degrade the candidate list, not break decryption.
	let jwt = '';
	try { jwt = env.JWT_SECRET; } catch { /* no session secret configured: skip the legacy candidate */ }
	if (jwt) candidates.push(jwt);
	return [...new Set(candidates.filter(Boolean))];
}

// Derive an AES-256 key from a secret + salt via HKDF-SHA256.
async function deriveKey(secret, salt) {
	const raw = new TextEncoder().encode(secret);
	const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
	return subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt, info: new Uint8Array(0) },
		base,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt'],
	);
}

// ── Write-key guard ─────────────────────────────────────────────────────────
//
// Why this exists: 24 custodial wallets in the production database are sealed
// under a key production never held. They were not lost in a rotation. A
// deployment that shared the database but carried its own key (a Vercel-era
// preview in 2026-06, dev and preview servers in 2026-08 and 2026-09) wrote them,
// and non-production code is allowed to encrypt under whatever key it has. The
// first time anyone noticed was a customer who could not withdraw 99.95 USDC.
//
// The guard binds a database to the key that writes into it. The first write
// records an HMAC fingerprint of the key in app_settings; every later write
// compares against it and refuses on a mismatch, so a process holding the wrong
// key fails loudly at provisioning instead of silently minting an unopenable
// wallet. A rotation done by the runbook (outgoing key kept in
// WALLET_ENCRYPTION_KEY_PREVIOUS) moves the fingerprint forward instead of
// refusing. The fingerprint is a one-way HMAC, so storing it reveals nothing.
export const WRITE_KEY_SETTING = 'secret_box_write_key';
const FINGERPRINT_LABEL = new TextEncoder().encode('three.ws/secret-box/write-key-fingerprint/v1');

export async function secretBoxKeyFingerprint(secret) {
	const key = await subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return Buffer.from(await subtle.sign('HMAC', key, FINGERPRINT_LABEL)).toString('hex');
}

export class SecretBoxKeyMismatchError extends Error {
	constructor() {
		super(
			'[secret-box] refusing to encrypt: this process holds a different encryption key than ' +
				'the one bound to this database, so anything it sealed could never be opened by ' +
				'production. Point it at its own database, or give it the production key.',
		);
		this.name = 'SecretBoxKeyMismatchError';
		this.code = 'secret_box_key_mismatch';
	}
}

/**
 * Bind `sql`'s database to `secret`, or throw SecretBoxKeyMismatchError.
 * Exported for tests and for operator tooling that seeds the binding.
 */
export async function verifyWriteKey(sql, secret, retired = []) {
	const fingerprint = await secretBoxKeyFingerprint(secret);
	const value = JSON.stringify({ fingerprint, bound_at: new Date().toISOString() });
	await sql`INSERT INTO app_settings (key, value) VALUES (${WRITE_KEY_SETTING}, ${value}::jsonb) ON CONFLICT (key) DO NOTHING`;
	const [row] = await sql`SELECT value FROM app_settings WHERE key = ${WRITE_KEY_SETTING}`;
	const bound = row?.value?.fingerprint;
	if (bound === fingerprint) return { fingerprint, rotated: false };
	const retiredPrints = await Promise.all(retired.map(secretBoxKeyFingerprint));
	if (bound && retiredPrints.includes(bound)) {
		await sql`UPDATE app_settings SET value = ${value}::jsonb WHERE key = ${WRITE_KEY_SETTING} AND value->>'fingerprint' = ${bound}`;
		return { fingerprint, rotated: true };
	}
	throw new SecretBoxKeyMismatchError();
}

let _verifiedWriteKey = null;

// Unit tests encrypt against mocked or absent databases, and a process with no
// database has nowhere to strand a wallet, so both skip the guard. A failed
// check is not cached: a transient database error retries on the next write.
async function guardWriteKey(secret, retired) {
	if (process.env.VITEST || _verifiedWriteKey === secret) return;
	let hasDb = false;
	try { hasDb = Boolean(env.DATABASE_URL); } catch { hasDb = false; }
	if (!hasDb) return;
	const { sql } = await import('./db.js');
	await verifyWriteKey(sql, secret, retired);
	_verifiedWriteKey = secret;
}

// ── Cloud KMS envelopes ─────────────────────────────────────────────────────

// Mirrors KMS_PREFIX in ./kms-envelope.js (pinned equal by tests/secret-box-kms.test.js).
// Kept local so the sync prefix checks below never load the KMS module, whose
// GCP auth and fetch stack lean call sites should not pay for.
export const KMS_SECRET_PREFIX = 'kms1:';
const KMS_KEY_NAME = /^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/;

const PERMANENT_KMS_CODES = new Set(['secret_box_kms_key_not_allowed', 'secret_box_kms_not_configured', 'secret_box_kms_misconfigured']);

/**
 * Cloud KMS could not seal or open a secret: unreachable, refusing this service
 * account, or not configured. The stored record is intact either way, so no
 * caller may treat this as a lost key. `retryable` is false only for
 * configuration faults (a refused key name, a malformed WALLET_KMS_KEY), which
 * a retry cannot fix. Its message deliberately avoids the phrases that
 * isUnrecoverableSecret (agent-pumpfun.js) reads as a destroyed key.
 */
export class SecretBoxKmsError extends Error {
	constructor(message, { code = 'secret_box_kms_unavailable', kmsStatus = null, cause = null } = {}) {
		super(`[secret-box] ${message}`);
		this.name = 'SecretBoxKmsError';
		this.code = code;
		// `status` is what an HTTP handler answers when this bubbles to wrap(): the
		// service cannot serve the request, whatever KMS said. KMS's own answer
		// (403 binding removed, 400 damaged wrapped key) stays in `kmsStatus`, so a
		// caller never sees a 4xx that blames them or the internal KMS message.
		this.status = 503;
		this.kmsStatus = kmsStatus;
		// An outage clears on its own. A refused key name or a malformed
		// WALLET_KMS_KEY is configuration: retrying the same call cannot succeed.
		this.retryable = !PERMANENT_KMS_CODES.has(code);
		if (cause) this.cause = cause;
	}
}

/** True when `err` is a KMS-side failure (the record is intact; retry later). */
export function isSecretBoxKmsError(err) {
	return Boolean(err) && (err.name === 'SecretBoxKmsError' || String(err.code || '').startsWith('secret_box_kms_'));
}

function kmsKeyList(value) {
	return String(value || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}

function assertKmsKeyName(name, from) {
	if (!KMS_KEY_NAME.test(name)) {
		throw new SecretBoxKmsError(`${from} must be a full Cloud KMS crypto key resource name (projects/P/locations/L/keyRings/R/cryptoKeys/K)`, { code: 'secret_box_kms_misconfigured' });
	}
	return name;
}

/** The KMS key new writes are sealed under, or null when the env-key scheme still writes. */
export function walletKmsKey() {
	const configured = env.WALLET_KMS_KEY;
	return configured ? assertKmsKeyName(String(configured).trim(), 'WALLET_KMS_KEY') : null;
}

/**
 * Which new writes WALLET_KMS_KEY seals: 'opt-in' (the default, only writes that
 * ask for KMS) or 'all'. An unknown value is a configuration fault, never a guess
 * in either direction.
 * @returns {'opt-in' | 'all'}
 */
export function walletKmsWriteMode() {
	const raw = String(env.WALLET_KMS_WRITES ?? '').trim().toLowerCase();
	if (raw === '' || raw === 'opt-in') return 'opt-in';
	if (raw === 'all') return 'all';
	throw new SecretBoxKmsError('WALLET_KMS_WRITES must be "opt-in" or "all"', { code: 'secret_box_kms_misconfigured' });
}

/**
 * Every KMS key a stored envelope may name: the current one, then retired ones
 * from WALLET_KMS_KEY_PREVIOUS. An envelope names its own key, so without this
 * list a row rewritten by anyone with database access could point the service at
 * a key they control. KMS key versions rotate inside one key name, so a routine
 * rotation never needs this list; only moving to a different key does.
 */
export function allowedKmsKeys() {
	const keys = [];
	const current = walletKmsKey();
	if (current) keys.push(current);
	for (const k of kmsKeyList(env.WALLET_KMS_KEY_PREVIOUS)) keys.push(assertKmsKeyName(k, 'WALLET_KMS_KEY_PREVIOUS'));
	return [...new Set(keys)];
}

const kmsWriteMarker = (keyName) => `kms:${keyName}`;

// Unwrapped data keys, keyed by their wrapped form. Every record has its own data
// key, so this only saves the KMS round trip when the same record is opened again
// within the TTL (a wallet signing a burst of transactions, a store re-reading a
// token). Bounded and short-lived; a process that can read this memory can call
// KMS with its own identity anyway.
const DEK_CACHE_MAX = 1024;
const DEK_CACHE_TTL_MS = 10 * 60 * 1000;
/** @type {Map<string, { dek: Uint8Array, expires: number }>} */
const _dekCache = new Map();
// Unwraps in flight, so a burst of opens of one record costs one KMS call.
/** @type {Map<string, Promise<Uint8Array>>} */
const _dekInflight = new Map();

function dropDek(wrapped) {
	_dekCache.get(wrapped)?.dek.fill(0);
	_dekCache.delete(wrapped);
}

// Zero and drop every expired entry. The Map is in insertion order and a hit
// moves its entry to the end, so expired entries sit at the front.
function sweepExpiredDeks(now = Date.now()) {
	for (const [wrapped, entry] of _dekCache) {
		if (entry.expires > now) break;
		dropDek(wrapped);
	}
}

/** Test hook. */
export function resetSecretBoxKmsCache() {
	for (const { dek } of _dekCache.values()) dek.fill(0);
	_dekCache.clear();
	_dekInflight.clear();
}

/** Test hook: live (unexpired) cached data keys. */
export function secretBoxKmsCacheSize() {
	sweepExpiredDeks();
	return _dekCache.size;
}

function kmsFailure(op, err) {
	const status = Number(String(err?.message || '').match(/\((\d{3})\)/)?.[1]) || null;
	const why = status === 403 ? 'this service account is not allowed to use the key'
		: status === 404 ? 'the key does not exist or is not visible to this service account'
			: status ? `KMS answered HTTP ${status}` : 'KMS could not be reached';
	return new SecretBoxKmsError(`Cloud KMS ${op} unavailable: ${why}. The stored secret is intact; retry.`, { kmsStatus: status, cause: err });
}

async function kmsModule() {
	return import('./kms-envelope.js');
}

// Operator CLIs call KMS as the operator's own gcloud login: a workstation's
// metadata identity has no rights on the production key. A server never sets
// this and calls KMS as its runtime service account (metadata server), never
// through GCP_SERVICE_ACCOUNT_JSON: production carries an exported key there,
// and a leaked env export holding it must not be able to unwrap wallet keys.
let _operatorToken = null;

/** Route this process's KMS calls through `provider()` (returns an OAuth access token). */
export function useOperatorKmsToken(provider) {
	_operatorToken = typeof provider === 'function' ? provider : null;
}

async function kmsOpts() {
	if (_operatorToken) return { token: await _operatorToken() };
	const { getRuntimeAccessToken } = await import('./gcp-auth.js');
	return { token: await getRuntimeAccessToken() };
}

async function sealSecretWithKms(plaintext, keyName) {
	const kms = await kmsModule();
	try {
		return await kms.sealWithKms(plaintext, keyName, { wrap: async (dek, name) => kms.kmsWrap(dek, name, await kmsOpts()) });
	} catch (err) {
		throw kmsFailure('seal', err);
	}
}

async function openSecretWithKms(ciphertext) {
	const kms = await kmsModule();
	let keyName;
	try {
		keyName = kms.kmsEnvelopeKeyName(ciphertext);
	} catch {
		throw new Error('[secret-box] malformed KMS envelope');
	}
	const allowed = allowedKmsKeys();
	if (allowed.length === 0) {
		throw new SecretBoxKmsError('this record is sealed under Cloud KMS but this process has no WALLET_KMS_KEY configured', {
			code: 'secret_box_kms_not_configured',
		});
	}
	if (!allowed.includes(keyName)) {
		throw new SecretBoxKmsError('this record names a Cloud KMS key that is neither WALLET_KMS_KEY nor listed in WALLET_KMS_KEY_PREVIOUS', {
			code: 'secret_box_kms_key_not_allowed',
		});
	}
	const cachedUnwrap = async (wrapped, name) => {
		sweepExpiredDeks();
		const hit = _dekCache.get(wrapped);
		if (hit) {
			// Least recently used goes first: a hit moves to the back.
			_dekCache.delete(wrapped);
			_dekCache.set(wrapped, hit);
			return hit.dek.slice();
		}
		let pending = _dekInflight.get(wrapped);
		if (!pending) {
			pending = (async () => {
				let dek;
				try {
					dek = await kms.kmsUnwrap(wrapped, name, await kmsOpts());
				} catch (err) {
					throw kmsFailure('open', err);
				}
				while (_dekCache.size >= DEK_CACHE_MAX) dropDek(_dekCache.keys().next().value);
				_dekCache.set(wrapped, { dek: dek.slice(), expires: Date.now() + DEK_CACHE_TTL_MS });
				return dek;
			})().finally(() => _dekInflight.delete(wrapped));
			_dekInflight.set(wrapped, pending);
		}
		return (await pending).slice();
	};
	return kms.openKmsEnvelope(ciphertext, { keyName, unwrap: cachedUnwrap });
}

/**
 * Seal `plaintext` under an explicit Cloud KMS key, without the write-key guard.
 * The re-seal tooling uses it to lift existing records into KMS before the
 * service's WALLET_KMS_KEY is switched on.
 */
export async function sealWithKmsKey(plaintext, keyName) {
	return sealSecretWithKms(plaintext, assertKmsKeyName(keyName, 'the KMS key'));
}

/**
 * Open a KMS envelope only if it names `keyName`. Re-seal post-checks use it to
 * prove a stored value opens under the target key and nothing else.
 */
export async function openWithKmsKey(ciphertext, keyName) {
	if (!isKmsSecret(ciphertext)) return null;
	const kms = await kmsModule();
	let named;
	try {
		named = kms.kmsEnvelopeKeyName(ciphertext);
	} catch {
		return null;
	}
	if (named !== keyName) return null;
	try {
		return await kms.openKmsEnvelope(ciphertext, { keyName, unwrap: async (w, name) => kms.kmsUnwrap(w, name, await kmsOpts()) });
	} catch (err) {
		if (err?.name === 'OperationError') return null;
		throw kmsFailure('open', err);
	}
}

/** True if a stored value is a Cloud KMS envelope written by this module. */
export function isKmsSecret(value) {
	return typeof value === 'string' && value.startsWith(KMS_SECRET_PREFIX);
}

// v2 layout: "v2:" + base64( salt[16] || iv[12] || ciphertext+tag ).
/**
 * Is the custodial wallet key a different secret from the session signing secret?
 *
 * Production once ran with WALLET_ENCRYPTION_KEY === JWT_SECRET, which makes a
 * session-secret leak a custody leak and makes rotating JWT_SECRET to invalidate
 * sessions brick every wallet sealed under it. Only 8-hex-digit SHA-256
 * fingerprints are ever returned, never a value, so the result is safe to log.
 *
 * @param {Record<string, string | undefined>} [source] defaults to the live env
 * @returns {{ status: 'separated' | 'shared' | 'unknown', ok: boolean, wallet_fp: string | null, jwt_fp: string | null }}
 */
export function keySeparation(source = process.env) {
	const fp = (v) => (v ? createHash('sha256').update(String(v)).digest('hex').slice(0, 8) : null);
	const wallet_fp = fp(source.WALLET_ENCRYPTION_KEY);
	const jwt_fp = fp(source.JWT_SECRET);
	if (!wallet_fp || !jwt_fp) return { status: 'unknown', ok: false, wallet_fp, jwt_fp };
	return wallet_fp === jwt_fp
		? { status: 'shared', ok: false, wallet_fp, jwt_fp }
		: { status: 'separated', ok: true, wallet_fp, jwt_fp };
}

/**
 * Seal `plaintext` under an explicit secret instead of the environment's current
 * key. encryptSecret is this plus the production write-key guard; the re-seal
 * tooling uses it directly because it must write under a key that is not yet the
 * deployed one.
 */
export async function sealWithKey(plaintext, secret) {
	const salt = randomBytes(16);
	const iv = randomBytes(12);
	const key = await deriveKey(secret, salt);
	const data = new TextEncoder().encode(plaintext);
	const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
	const buf = new Uint8Array(salt.length + iv.length + ct.byteLength);
	buf.set(salt, 0);
	buf.set(iv, salt.length);
	buf.set(new Uint8Array(ct), salt.length + iv.length);
	return V2_PREFIX + Buffer.from(buf).toString('base64');
}

/**
 * Seal a custodial secret for storage.
 *
 * @param {string} plaintext
 * @param {{ seal?: 'kms' }} [opts] `seal: 'kms'` asks for a KMS envelope whatever
 *   WALLET_KMS_WRITES says, and throws a permanent SecretBoxKmsError
 *   (secret_box_kms_not_configured) on a service without WALLET_KMS_KEY rather
 *   than writing a weaker record the caller did not ask for.
 */
export async function encryptSecret(plaintext, opts = {}) {
	const kmsKey = walletKmsKey();
	const askedForKms = opts?.seal === 'kms';
	if (askedForKms && !kmsKey) {
		throw new SecretBoxKmsError('a KMS seal was requested but this process has no WALLET_KMS_KEY configured', {
			code: 'secret_box_kms_not_configured',
		});
	}
	const mode = kmsKey ? walletKmsWriteMode() : 'opt-in';
	if (kmsKey && mode === 'all') {
		// The first full-switchover write moves the database's write binding from
		// the env key to this KMS key, so a process still writing env-key records
		// afterwards is refused instead of minting secrets production would never
		// have sealed.
		let envKey = null;
		try { envKey = walletMasterSecret(); } catch { envKey = null; }
		const retired = [envKey, ...retiredSecrets(), ...kmsKeyList(env.WALLET_KMS_KEY_PREVIOUS).map(kmsWriteMarker)].filter(Boolean);
		await guardWriteKey(kmsWriteMarker(kmsKey), retired);
		return sealSecretWithKms(plaintext, kmsKey);
	}
	if (askedForKms) {
		// Opt-in: the binding stays on the env key. Checking it here still proves
		// this process is the one bound to this database before it writes.
		await guardWriteKey(walletMasterSecret(), [...retiredSecrets(), ...kmsKeyList(env.WALLET_KMS_KEY_PREVIOUS).map(kmsWriteMarker)]);
		return sealSecretWithKms(plaintext, kmsKey);
	}
	const secret = walletMasterSecret();
	// A KMS key moved to WALLET_KMS_KEY_PREVIOUS is a rollback: env-key writes
	// may take the binding back from it.
	await guardWriteKey(secret, [...retiredSecrets(), ...kmsKeyList(env.WALLET_KMS_KEY_PREVIOUS).map(kmsWriteMarker)]);
	return sealWithKey(plaintext, secret);
}

/**
 * Open a v2 or legacy v1 ciphertext with exactly the given candidate secrets, in
 * order, and report which one worked. Returns null when none does. Unlike
 * decryptSecret it never consults the environment, so a caller can ask the
 * precise question "does the NEW key alone open this?".
 *
 * @param {string} ciphertext
 * @param {string[]} secrets
 * @returns {Promise<{ plaintext: string, index: number } | null>}
 */
export async function openWithKeys(ciphertext, secrets) {
	if (typeof ciphertext !== 'string' || !ciphertext) return null;
	const v2 = ciphertext.startsWith(V2_PREFIX);
	let salt;
	let iv;
	let ct;
	try {
		const raw = Buffer.from(v2 ? ciphertext.slice(V2_PREFIX.length) : ciphertext, 'base64');
		salt = v2 ? raw.subarray(0, 16) : LEGACY_SALT;
		iv = v2 ? raw.subarray(16, 28) : raw.subarray(0, 12);
		ct = v2 ? raw.subarray(28) : raw.subarray(12);
	} catch {
		return null;
	}
	for (let index = 0; index < secrets.length; index++) {
		try {
			const key = await deriveKey(secrets[index], salt);
			const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
			return { plaintext: new TextDecoder().decode(plain), index };
		} catch { /* wrong key: AES-GCM authenticates every attempt */ }
	}
	return null;
}

export async function decryptSecret(ciphertext) {
	if (isKmsSecret(ciphertext)) return openSecretWithKms(ciphertext);
	if (typeof ciphertext === 'string' && ciphertext.startsWith(V2_PREFIX)) {
		const raw = Buffer.from(ciphertext.slice(V2_PREFIX.length), 'base64');
		const salt = raw.subarray(0, 16);
		const iv = raw.subarray(16, 28);
		const ct = raw.subarray(28);
		// Try the configured master secret first (the dedicated WALLET_ENCRYPTION_KEY),
		// then fall back to JWT_SECRET. v2 records written *before* a dedicated key
		// existed used the JWT_SECRET fallback and are ONLY decryptable with it — once
		// a dedicated key is introduced they'd otherwise become unreadable, stranding
		// the custodial funds behind them. AES-GCM authenticates every attempt (a wrong
		// key throws, it never returns wrong plaintext), so trying a second candidate is
		// safe. This is a read-only migration affordance: encryptSecret still requires a
		// real dedicated key in production, so NEW writes stay independent of JWT_SECRET.
		// Retire the fallback after a re-encryption migration lifts every record to the
		// dedicated key.
		const candidates = secretBoxKeyCandidates();
		let lastErr;
		for (const secret of candidates) {
			try {
				const key = await deriveKey(secret, salt);
				const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
				return new TextDecoder().decode(plain);
			} catch (e) { lastErr = e; }
		}
		throw lastErr || new Error('[secret-box] v2 decrypt failed: no candidate key available');
	}
	// Legacy v1: constant salt, no version tag. v1 always derived from JWT_SECRET,
	// but a retired JWT_SECRET strands v1 records exactly the way a retired
	// WALLET_ENCRYPTION_KEY strands v2 ones, so the same candidate list applies.
	const raw = Buffer.from(ciphertext, 'base64');
	const iv = raw.subarray(0, 12);
	const ct = raw.subarray(12);
	let lastErr;
	for (const secret of secretBoxKeyCandidates()) {
		try {
			const key = await deriveKey(secret, LEGACY_SALT);
			const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
			return new TextDecoder().decode(plain);
		} catch (e) { lastErr = e; }
	}
	throw lastErr || new Error('[secret-box] v1 decrypt failed: no candidate key available');
}

/** True if a stored value is a v2 or KMS ciphertext (vs a legacy plaintext/base64 blob). */
export function isEncryptedSecret(value) {
	return typeof value === 'string' && (value.startsWith(V2_PREFIX) || value.startsWith(KMS_SECRET_PREFIX));
}
