// Signs requests to Coinbase Developer Platform APIs.
//
// Every request needs its own short-lived token bound to one method, host and path.
// The claims match generateJwt() in Coinbase's own @coinbase/cdp-sdk; this version uses
// only Node's crypto so the example runs without an install step. Both key types that the
// CDP portal issues work: Ed25519 (64 bytes, base64) and ECDSA (PEM).

import { createPrivateKey, randomBytes, sign } from 'node:crypto';

const b64url = (value) =>
	Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function loadKey(secret) {
	const text = String(secret).replace(/\\n/g, '\n').trim();
	if (text.startsWith('-----BEGIN')) {
		const key = createPrivateKey(text);
		if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
			throw new Error('CDP_API_KEY_SECRET is a PEM key, but not a P-256 (ES256) key');
		}
		return { key, alg: 'ES256' };
	}
	const raw = Buffer.from(text, 'base64');
	if (raw.length !== 64) {
		throw new Error('CDP_API_KEY_SECRET is neither a PEM key nor a 64-byte Ed25519 key');
	}
	const key = createPrivateKey({
		format: 'jwk',
		key: {
			kty: 'OKP',
			crv: 'Ed25519',
			d: raw.subarray(0, 32).toString('base64url'),
			x: raw.subarray(32).toString('base64url'),
		},
	});
	return { key, alg: 'EdDSA' };
}

/**
 * @param {{ keyId: string, keySecret: string, method: string, url: string, now?: number }} opts
 * @returns {string} a bearer token valid for two minutes
 */
export function createToken({ keyId, keySecret, method, url, now = Date.now() }) {
	const { key, alg } = loadKey(keySecret);
	const { host, pathname } = new URL(url);
	const issued = Math.floor(now / 1000);
	const header = { alg, kid: keyId, typ: 'JWT', nonce: randomBytes(16).toString('hex') };
	const claims = {
		sub: keyId,
		iss: 'cdp',
		uris: [`${method} ${host}${pathname}`],
		iat: issued,
		nbf: issued,
		exp: issued + 120,
	};
	const input = `${b64url(header)}.${b64url(claims)}`;
	const signature =
		alg === 'EdDSA'
			? sign(null, Buffer.from(input), key)
			: sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
	return `${input}.${signature.toString('base64url')}`;
}
