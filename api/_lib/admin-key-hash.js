// Storage form for a static admin key: `scrypt$<salt hex>$<hash hex>`.
// Rows written before hashing hold the key in plaintext; verifyAdminKey accepts
// either form and reports `needsRehash` so the caller can upgrade the row on the
// next successful use, with no data migration.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { constantTimeEquals } from './crypto.js';

const PREFIX = 'scrypt$';
const KEYLEN = 32;

export function hashAdminKey(key) {
	const salt = randomBytes(16);
	const hash = scryptSync(String(key), salt, KEYLEN);
	return `${PREFIX}${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function isHashedAdminKey(stored) {
	return typeof stored === 'string' && stored.startsWith(PREFIX);
}

/** @returns {{ ok: boolean, needsRehash: boolean }} */
export function verifyAdminKey(provided, stored) {
	if (!provided || !stored) return { ok: false, needsRehash: false };
	if (isHashedAdminKey(stored)) {
		const [saltHex, hashHex] = stored.slice(PREFIX.length).split('$');
		if (!saltHex || !hashHex) return { ok: false, needsRehash: false };
		const expected = Buffer.from(hashHex, 'hex');
		if (expected.length !== KEYLEN) return { ok: false, needsRehash: false };
		const actual = scryptSync(String(provided), Buffer.from(saltHex, 'hex'), KEYLEN);
		return { ok: timingSafeEqual(actual, expected), needsRehash: false };
	}
	const ok = constantTimeEquals(provided, stored);
	return { ok, needsRehash: ok };
}
