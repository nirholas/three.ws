// A service-account key file carries its private key as PKCS#8 PEM. The token
// mint strips the armor, signs an RS256 assertion and exchanges it at Google's
// token endpoint. This signs with a freshly generated key and verifies the
// assertion against its public half, so a change to the PEM parsing that
// drops or mangles key bytes fails here, not in production.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { _resetGcpTokenCache, getGcpAccessToken } from '../api/_lib/gcp-auth.js';

afterEach(() => {
	_resetGcpTokenCache();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('getGcpAccessToken with a service-account key', () => {
	it('signs a verifiable RS256 assertion from the PEM key and exchanges it', async () => {
		const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
		const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
		vi.stubEnv(
			'GCP_SERVICE_ACCOUNT_JSON',
			JSON.stringify({ type: 'service_account', client_email: 'ops@p.iam.gserviceaccount.com', private_key: pem, token_uri: 'https://oauth2.googleapis.com/token' }),
		);
		let assertion = null;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, init) => {
				expect(String(url)).toBe('https://oauth2.googleapis.com/token');
				assertion = new URLSearchParams(String(init.body)).get('assertion');
				return new Response(JSON.stringify({ access_token: 'ya29.sa', expires_in: 3599 }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}),
		);

		await expect(getGcpAccessToken()).resolves.toBe('ya29.sa');

		const [h, p, sig] = assertion.split('.');
		expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toMatchObject({ alg: 'RS256' });
		expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ iss: 'ops@p.iam.gserviceaccount.com' });
		const verifier = createVerify('RSA-SHA256');
		verifier.update(`${h}.${p}`);
		expect(verifier.verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
	});
});
