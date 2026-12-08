// Vanity inventory vault — the single seal/open primitive for pre-ground private
// keys held in `vanity_inventory`.
//
// WHY THIS EXISTS (and why not just secret-box directly):
// The platform's strongest at-rest primitive is api/_lib/secret-box.js —
// AES-256-GCM under a dedicated WALLET_ENCRYPTION_KEY with a random per-record
// salt, fail-closed in production. It already protects agent wallet keys and
// pump.fun creator keys, so it is the correct, consistent default here and IS
// strong enough against a DB dump (keys are unreadable without the env key).
//
// Inventory adds ONE threat secret-box alone does not address: INSIDER ACCESS.
// secret-box's key is an env var — anyone who can read the delivery service's
// environment can decrypt every stored key offline, forever. For a store whose
// entire value is unspent private keys, that is worth defense-in-depth. So this
// vault supports an OPTIONAL GCP-KMS ENVELOPE layer: a fresh 32-byte data-key
// (DEK) encrypts each payload with AES-256-GCM, and the DEK is wrapped by a KMS
// crypto key whose decrypt permission is granted (via IAM) ONLY to the delivery
// service identity. A DB dump then yields nothing; even the env key yields
// nothing without a KMS decrypt call that IAM can revoke and Cloud Audit Logs
// record. When VANITY_KMS_KEY is unset the vault transparently uses secret-box —
// no feature breaks, no plaintext is ever exposed either way.
//
// Both schemes are authenticated (AES-GCM), so a wrong key throws rather than
// returning garbage plaintext. Nothing in this module logs secret material.

import { encryptSecret, decryptSecret, allowedKmsKeys } from './secret-box.js';
import { KMS_PREFIX, sealWithKms, openKmsEnvelope, kmsEnvelopeKeyName, isKmsKeyName, kmsEnvelopeLikePrefix } from './kms-envelope.js';
import { Keypair } from '@solana/web3.js';

// Scheme tags — persisted in vanity_inventory.secret_scheme and self-described in
// the ciphertext prefix so open() can dispatch even if the column drifts.
export const SCHEME_SECRETBOX = 'aes-256-gcm';
export const SCHEME_KMS_ENVELOPE = 'gcp-kms+aes-256-gcm';

const readEnv = (name) =>
	typeof process !== 'undefined' && process.env?.[name] ? process.env[name].trim() : '';

// The KMS crypto-key resource name:
//   projects/<P>/locations/<L>/keyRings/<R>/cryptoKeys/<K>
// When present (and reachable), sealing uses the envelope scheme.
export function kmsKeyName() {
	return readEnv('VANITY_KMS_KEY');
}

/** True when the KMS envelope layer is configured (does not prove reachability). */
export function kmsConfigured() {
	return Boolean(kmsKeyName());
}

/**
 * LIKE patterns for the vault KMS envelopes this process can open. openSecret
 * unwraps every row tagged with the vault's KMS scheme under VANITY_KMS_KEY, so
 * a row sealed under any other key (a retired project's, say) cannot be
 * delivered and must not be listed, reserved, or counted as stock.
 * @returns {string[]}
 */
export function sellableKmsEnvelopePatterns() {
	const key = kmsKeyName();
	return isKmsKeyName(key) ? [kmsEnvelopeLikePrefix(key)] : [];
}

/** The scheme sealSecret() will use given current configuration. */
export function preferredScheme() {
	return kmsConfigured() ? SCHEME_KMS_ENVELOPE : SCHEME_SECRETBOX;
}

// The KMS envelope itself (DEK wrap/unwrap, AES-256-GCM layout) lives in
// api/_lib/kms-envelope.js, shared with the x402 wallet-custody backups.

/**
 * Seal a plaintext secret for at-rest storage in vanity_inventory.
 *
 * @param {string} plaintext - the secret JSON/string (e.g. the 64-byte key + meta).
 * @returns {Promise<{ ciphertext: string, scheme: string }>}
 *
 * Uses the KMS envelope when VANITY_KMS_KEY is set, else secret-box. If the KMS
 * path is configured but the encrypt call fails, sealing FAILS CLOSED (throws) —
 * we never silently downgrade a key the operator asked KMS to protect. (The
 * unconfigured path is the deliberate, documented secret-box default.)
 */
export async function sealSecret(plaintext) {
	if (typeof plaintext !== 'string' || !plaintext) {
		throw new Error('sealSecret: plaintext must be a non-empty string');
	}
	if (kmsConfigured()) {
		const ciphertext = await sealWithKms(plaintext, kmsKeyName());
		return { ciphertext, scheme: SCHEME_KMS_ENVELOPE };
	}
	const ciphertext = await encryptSecret(plaintext);
	return { ciphertext, scheme: SCHEME_SECRETBOX };
}

/**
 * Open a sealed secret. Dispatches on the ciphertext's own prefix first (robust
 * to a drifted scheme column), falling back to the provided scheme hint.
 *
 * @param {string} ciphertext
 * @param {string} [scheme]
 * @returns {Promise<string>} the plaintext secret.
 */
export async function openSecret(ciphertext, scheme) {
	if (typeof ciphertext !== 'string' || !ciphertext) {
		throw new Error('openSecret: missing ciphertext (already destroyed?)');
	}
	if (scheme === SCHEME_KMS_ENVELOPE && !ciphertext.startsWith(KMS_PREFIX)) {
		throw new Error('openSecret: scheme says KMS but ciphertext is not a KMS envelope');
	}
	// secret-box also writes KMS envelopes once WALLET_KMS_KEY is set, so the
	// prefix alone no longer means "the vanity key". A row tagged with the vault's
	// KMS scheme is the vault's; a row tagged secret-box goes to secret-box, which
	// knows the wallet key and enforces its allowlist. Only a row whose scheme
	// column was lost falls back to the key its envelope names.
	let vaultKms = scheme === SCHEME_KMS_ENVELOPE;
	if (!vaultKms && scheme !== SCHEME_SECRETBOX && ciphertext.startsWith(KMS_PREFIX)) {
		vaultKms = !allowedKmsKeys().includes(kmsEnvelopeKeyName(ciphertext));
	}
	if (vaultKms) return openKmsEnvelope(ciphertext, { keyName: kmsKeyName() || null });
	return decryptSecret(ciphertext);
}

// The address a sealed keypair bundle really controls, derived from its secret
// key rather than trusted from its own `address` field.
function bundleAddress(plaintext) {
	const bundle = JSON.parse(plaintext);
	const raw = Array.isArray(bundle?.secretKey) ? Uint8Array.from(bundle.secretKey) : null;
	if (!raw || raw.length !== 64) throw new Error('bundle holds no 64-byte secret key');
	return Keypair.fromSecretKey(raw).publicKey.toBase58();
}

/**
 * Move every vault-sealed inventory secret onto a new KMS key, for a key
 * rotation or a move to a new project. Opening a vault row uses the key its
 * envelope names, so rows on the old and the new key both keep working while
 * this runs. Per row: open the old envelope and prove it holds the keypair for
 * the row's address, seal under `target`, open the new envelope and prove it
 * again, then swap it in with a compare-and-swap on the old ciphertext. Before
 * the first write, `archive` receives every planned change (id, address, old and
 * new ciphertext) so the operator keeps a copy to roll back from. Rows that fail
 * a check are reported and left untouched; rerunning skips rows already on target.
 *
 * Dry run unless `apply`. Results carry ids and addresses only.
 * @param {{ sql: Function, target: string, open: (c: string) => Promise<string>, seal: (p: string, k: string) => Promise<string>, archive?: (rows: object[]) => Promise<void>, apply?: boolean, concurrency?: number }} opts
 */
export async function rotateVaultKmsKey({ sql, target, open, seal, archive = async () => {}, apply = false, concurrency = 8 }) {
	if (!isKmsKeyName(target)) throw new Error('rotateVaultKmsKey: target is not a crypto-key resource name');
	const rows = await sql`SELECT id, address, secret_ciphertext FROM vanity_inventory
		WHERE secret_scheme = ${SCHEME_KMS_ENVELOPE} AND secret_ciphertext IS NOT NULL ORDER BY id`;
	const out = { target, checked: 0, current: 0, would_rotate: 0, rotated: [], failed: [], from: {} };
	const planned = [];
	const prove = async (row) => {
		out.checked += 1;
		const fail = (error) => out.failed.push({ id: row.id, address: row.address, error });
		let from;
		try { from = kmsEnvelopeKeyName(row.secret_ciphertext); } catch { return fail('not a KMS envelope'); }
		if (from === target) { out.current += 1; return; }
		out.from[from] = (out.from[from] || 0) + 1;
		try {
			const plaintext = await open(row.secret_ciphertext);
			if (bundleAddress(plaintext) !== row.address) return fail('old envelope does not hold this address');
			if (!apply) { out.would_rotate += 1; return; }
			const sealed = await seal(plaintext, target);
			if (kmsEnvelopeKeyName(sealed) !== target) return fail('new envelope names the wrong key');
			const reopened = await open(sealed);
			if (reopened !== plaintext || bundleAddress(reopened) !== row.address) return fail('new envelope does not reopen to this address');
			planned.push({ id: row.id, address: row.address, old_ciphertext: row.secret_ciphertext, new_ciphertext: sealed });
		} catch (err) {
			fail(String(err?.message || err).slice(0, 200));
		}
	};
	const step = Math.max(1, concurrency);
	for (let i = 0; i < rows.length; i += step) await Promise.all(rows.slice(i, i + step).map(prove));
	if (!apply || !planned.length) return out;
	await archive(planned);
	for (const p of planned) {
		const updated = await sql`UPDATE vanity_inventory SET secret_ciphertext = ${p.new_ciphertext}, updated_at = now()
			WHERE id = ${p.id} AND secret_ciphertext = ${p.old_ciphertext} RETURNING id`;
		if (updated.length) out.rotated.push({ id: p.id, address: p.address });
		else out.failed.push({ id: p.id, address: p.address, error: 'row changed during the rotation; run again' });
	}
	return out;
}
