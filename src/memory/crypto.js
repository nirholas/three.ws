// AES-GCM-256 authenticated encryption for memory bundles, on crypto.subtle only.
//
// The caller supplies the CryptoKey (Memory.load's deriveKey). There is
// deliberately no key derived from a wallet signature: a signature over a fixed
// message is deterministic, so anyone who later recovers the wallet's private
// key from its on-chain public key (a quantum attacker, for one) could rebuild
// the key and read every bundle ever pinned to public IPFS. A key for this mode
// must be random per bundle and wrapped for the owner (ML-KEM or a passphrase);
// see docs/security/crypto-inventory.md.

export function bytesToBase64(bytes) {
	return btoa(String.fromCharCode(...bytes));
}

export function base64ToBytes(b64) {
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * Encrypt plaintext bytes with AES-GCM-256.
 * A fresh 12-byte nonce is generated per call; the GCM auth tag is appended to ciphertext.
 *
 * @param {Uint8Array} plaintext
 * @param {CryptoKey} key
 * @returns {Promise<{ nonce: Uint8Array, ciphertext: Uint8Array }>}
 */
export async function encryptBlob(plaintext, key) {
	const nonce = crypto.getRandomValues(new Uint8Array(12));
	const buf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext);
	return { nonce, ciphertext: new Uint8Array(buf) };
}

/**
 * Decrypt an AES-GCM-256 blob.
 * Throws clearly on tampered ciphertext or wrong key — no silent corruption.
 *
 * @param {{ nonce: Uint8Array, ciphertext: Uint8Array }} blob
 * @param {CryptoKey} key
 * @returns {Promise<Uint8Array>}
 */
export async function decryptBlob({ nonce, ciphertext }, key) {
	try {
		const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext);
		return new Uint8Array(buf);
	} catch {
		throw new Error('[memory/crypto] Decryption failed — wrong key or tampered ciphertext');
	}
}
