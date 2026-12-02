// Custodial-wallet KMS calls must run as the Cloud Run service's own identity,
// never as a long-lived service-account key read from GCP_SERVICE_ACCOUNT_JSON.
// Production carries that variable (a key for another account), and a leaked
// env export holding it plus a database dump is exactly the pair Cloud KMS is
// meant to make useless. getRuntimeAccessToken asks the metadata server only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetGcpTokenCache, getRuntimeAccessToken } from '../api/_lib/gcp-auth.js';

const SA_JSON = JSON.stringify({ type: 'service_account', client_email: 'key-file@p.iam.gserviceaccount.com', private_key: 'not-used', token_uri: 'https://oauth2.googleapis.com/token' });

afterEach(() => {
	_resetGcpTokenCache();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const metadataAnswers = (token, expiresIn = 3599) => vi.fn(async (url) => {
	if (String(url).startsWith('http://metadata.google.internal/')) {
		return new Response(JSON.stringify({ access_token: token, expires_in: expiresIn }), { status: 200, headers: { 'content-type': 'application/json' } });
	}
	throw new Error(`unexpected fetch ${url}`);
});

describe('getRuntimeAccessToken', () => {
	it('asks the metadata server even when a service-account key is configured', async () => {
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', SA_JSON);
		const fetchSpy = metadataAnswers('ya29.runtime');
		vi.stubGlobal('fetch', fetchSpy);
		await expect(getRuntimeAccessToken()).resolves.toBe('ya29.runtime');
		expect(fetchSpy.mock.calls.every(([url]) => String(url).startsWith('http://metadata.google.internal/'))).toBe(true);
	});

	it('caches the token until it nears expiry', async () => {
		const fetchSpy = metadataAnswers('ya29.cached');
		vi.stubGlobal('fetch', fetchSpy);
		await getRuntimeAccessToken();
		await getRuntimeAccessToken();
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});

	it('fails with runtime_identity_unavailable off GCP instead of using another credential', async () => {
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', SA_JSON);
		vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND metadata.google.internal'); }));
		await expect(getRuntimeAccessToken()).rejects.toMatchObject({ code: 'runtime_identity_unavailable' });
	});
});
