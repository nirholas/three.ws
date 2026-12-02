// Per-agent opt-in to Cloud KMS for the keys an agent signs with.
//
// With WALLET_KMS_KEY set and WALLET_KMS_WRITES left at its default ("opt-in"),
// every service can open KMS envelopes but new secrets stay on the env key. An
// owner who wants their agent's wallet behind the HSM seals it here: each key the
// agent signs with (its Solana wallet, its EVM wallet, its Hyperliquid API wallet,
// its delegated session key) is opened, checked to still derive the address it is
// stored against, sealed under KMS, opened again through KMS to prove the round
// trip, and written back only if the stored value has not changed meanwhile.
// Nothing is written unless every key verifies first.
//
// After that a database dump plus every env var on the service no longer opens
// this agent's keys, and every signature it makes needs an IAM-checked,
// audit-logged KMS call. The cost is that the agent cannot sign while Cloud KMS
// is unreachable. Sealing is one-way from the owner's side: an operator can roll
// a row back with scripts/reseal-custodial-wallets.mjs, but the product never
// offers to weaken a key.
//
// sealOptsFor(meta) is the marker every later write for the agent consults
// (a vanity upgrade, a session grant, a custody transfer, a Hyperliquid relink),
// so a replacement key is sealed the same way the owner chose. It is derived
// from the stored ciphertexts, not a flag a meta write could flip.

import { sql } from './db.js';
import { decryptSecret, encryptSecret, isKmsSecret, walletKmsKey, walletKmsWriteMode } from './secret-box.js';

/** Keys that live in agent_identities.meta. */
const META_KEYS = [
	{
		id: 'solana',
		label: 'Solana wallet key',
		path: ['encrypted_solana_secret'],
		address: (row) => row.meta?.solana_address || null,
		verify: 'solana',
	},
	{
		id: 'evm',
		label: 'EVM wallet key',
		path: ['encrypted_wallet_key'],
		address: (row) => row.wallet_address || null,
		verify: 'evm',
	},
	{
		id: 'hyperliquid',
		label: 'Hyperliquid API wallet key',
		path: ['hyperliquid', 'api_wallet', 'encrypted'],
		address: (row) => row.meta?.hyperliquid?.api_wallet?.address || null,
		verify: 'evm',
	},
];

const SESSION_KEY = { id: 'session', label: 'Session key', verify: 'solana' };

export class KeySealError extends Error {
	constructor(status, code, message) {
		super(message);
		this.name = 'KeySealError';
		this.status = status;
		this.code = code;
	}
}

function readPath(obj, path) {
	let v = obj;
	for (const k of path) v = v && typeof v === 'object' ? v[k] : undefined;
	return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * The encryptSecret options a new key for this agent must be written with: a KMS
 * seal once the owner sealed any of its keys, otherwise the service default.
 * @param {object|null|undefined} meta agent_identities.meta
 * @returns {{ seal?: 'kms' }}
 */
export function sealOptsFor(meta) {
	return META_KEYS.some((k) => isKmsSecret(readPath(meta || {}, k.path))) ? { seal: 'kms' } : {};
}

/** sealOptsFor, read from the database for callers that do not hold the agent's meta. */
export async function sealOptsForAgent(agentId) {
	const [row] = await sql`SELECT meta FROM agent_identities WHERE id = ${agentId}`;
	return sealOptsFor(row?.meta);
}

async function deriveAddress(kind, plaintext) {
	if (kind === 'solana') {
		const { Keypair } = await import('@solana/web3.js');
		return Keypair.fromSecretKey(Buffer.from(plaintext, 'base64')).publicKey.toBase58();
	}
	const { computeAddress } = await import('ethers');
	return computeAddress(plaintext.startsWith('0x') ? plaintext : `0x${plaintext}`);
}

const sameAddress = (kind, a, b) => (kind === 'evm' ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);

async function loadAgentKeys(agentId) {
	const [row] = await sql`
		SELECT id, wallet_address, meta FROM agent_identities WHERE id = ${agentId} AND deleted_at IS NULL
	`;
	if (!row) throw new KeySealError(404, 'not_found', 'agent not found');
	const [signer] = await sql`
		SELECT session_pubkey, session_secret_enc FROM agent_signers WHERE agent_id = ${agentId}
	`.catch(() => []);
	const keys = [];
	for (const k of META_KEYS) {
		const ciphertext = readPath(row.meta || {}, k.path);
		if (ciphertext) keys.push({ ...k, ciphertext, expected: k.address(row) });
	}
	if (signer?.session_secret_enc) {
		keys.push({ ...SESSION_KEY, ciphertext: signer.session_secret_enc, expected: signer.session_pubkey || null });
	}
	return keys;
}

function describeKeys(keys) {
	let available = false;
	let mode = 'opt-in';
	try {
		available = Boolean(walletKmsKey());
		mode = available ? walletKmsWriteMode() : 'opt-in';
	} catch {
		available = false;
	}
	const out = keys.map((k) => ({ id: k.id, label: k.label, protection: isKmsSecret(k.ciphertext) ? 'hsm' : 'server' }));
	return { available, mode, all_sealed: out.length > 0 && out.every((k) => k.protection === 'hsm'), keys: out };
}

/**
 * Where each key this agent signs with is held.
 * @returns {Promise<{ available: boolean, mode: 'opt-in'|'all', all_sealed: boolean,
 *   keys: Array<{ id: string, label: string, protection: 'hsm'|'server' }> }>}
 */
export async function getAgentKeyProtection(agentId) {
	return describeKeys(await loadAgentKeys(agentId));
}

async function writeSealed(agentId, key, sealed) {
	let rows;
	if (key.id === 'session') {
		rows = await sql`
			UPDATE agent_signers SET session_secret_enc = ${sealed}, updated_at = now()
			WHERE agent_id = ${agentId} AND session_secret_enc = ${key.ciphertext}
			RETURNING agent_id
		`;
	} else if (key.id === 'solana') {
		rows = await sql`
			UPDATE agent_identities SET meta = jsonb_set(meta, '{encrypted_solana_secret}', to_jsonb(${sealed}::text))
			WHERE id = ${agentId} AND meta->>'encrypted_solana_secret' = ${key.ciphertext}
			RETURNING id
		`;
	} else if (key.id === 'evm') {
		rows = await sql`
			UPDATE agent_identities SET meta = jsonb_set(meta, '{encrypted_wallet_key}', to_jsonb(${sealed}::text))
			WHERE id = ${agentId} AND meta->>'encrypted_wallet_key' = ${key.ciphertext}
			RETURNING id
		`;
	} else {
		rows = await sql`
			UPDATE agent_identities SET meta = jsonb_set(meta, '{hyperliquid,api_wallet,encrypted}', to_jsonb(${sealed}::text))
			WHERE id = ${agentId} AND meta#>>'{hyperliquid,api_wallet,encrypted}' = ${key.ciphertext}
			RETURNING id
		`;
	}
	return rows.length === 1;
}

/**
 * Seal every key this agent signs with under Cloud KMS.
 *
 * Throws KeySealError (503 key_sealing_unavailable, 409 key_address_mismatch,
 * 409 key_changed, 404 not_found) or a SecretBoxKmsError from secret-box when
 * KMS itself fails (retryable unless a configuration fault).
 *
 * @returns {Promise<{ sealed: string[], already: string[], protection: object }>}
 */
export async function sealAgentKeys(agentId) {
	if (!walletKmsKey()) {
		throw new KeySealError(503, 'key_sealing_unavailable', 'Hardware key sealing is not switched on for this service yet.');
	}
	const keys = await loadAgentKeys(agentId);
	const pending = keys.filter((k) => !isKmsSecret(k.ciphertext));
	const already = keys.filter((k) => isKmsSecret(k.ciphertext)).map((k) => k.id);

	// Open and verify everything before sealing anything.
	const opened = [];
	for (const k of pending) {
		const plaintext = await decryptSecret(k.ciphertext);
		if (!k.expected) {
			throw new KeySealError(409, 'key_address_mismatch', `The ${k.label.toLowerCase()} has no stored address to check it against, so it was left as it is.`);
		}
		let derived = null;
		try { derived = await deriveAddress(k.verify, plaintext); } catch { derived = null; }
		if (!derived || !sameAddress(k.verify, derived, k.expected)) {
			throw new KeySealError(409, 'key_address_mismatch', `The ${k.label.toLowerCase()} does not match the address on record, so nothing was changed. Contact support.`);
		}
		opened.push({ key: k, plaintext });
	}

	// Seal and prove each round trip through KMS before any write.
	const sealedKeys = [];
	for (const { key, plaintext } of opened) {
		const sealed = await encryptSecret(plaintext, { seal: 'kms' });
		if ((await decryptSecret(sealed)) !== plaintext) {
			throw new KeySealError(500, 'key_seal_verify_failed', 'A sealed key did not open back to the original, so nothing was changed.');
		}
		sealedKeys.push({ key, sealed });
	}

	const sealed = [];
	for (const { key, sealed: value } of sealedKeys) {
		if (!(await writeSealed(agentId, key, value))) {
			throw new KeySealError(409, 'key_changed', `The ${key.label.toLowerCase()} changed while it was being sealed. Try again.`);
		}
		sealed.push(key.id);
	}
	return { sealed, already, protection: describeKeys(await loadAgentKeys(agentId)) };
}
