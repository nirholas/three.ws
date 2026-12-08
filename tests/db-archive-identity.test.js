// The cold-storage archive must write as the Cloud Run service's own identity.
//
// three-ws-db-archive grants create-only access to the runtime service account
// (three-ws@). Production also carries GCP_SERVICE_ACCOUNT_JSON, a key for a
// different account (the Vertex inference key), and getGcpAccessToken prefers
// that key. On 2026-12-08 every archive upload answered "gcs upload 403", so
// db-retention archived nothing, pruned nothing, and the database sat at 89% of
// its storage mark. archiveAccessToken asks the metadata server first and only
// falls back to getGcpAccessToken off GCP (an operator's machine).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetGcpTokenCache, useOperatorAccessToken } from '../api/_lib/gcp-auth.js';
import { archiveAccessToken } from '../api/_lib/db-archive.js';

const SA_JSON = JSON.stringify({
	type: 'service_account',
	client_email: 'vercel-inference@p.iam.gserviceaccount.com',
	private_key: 'not-used',
	token_uri: 'https://oauth2.googleapis.com/token',
});

afterEach(() => {
	_resetGcpTokenCache();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('archiveAccessToken', () => {
	it('uses the runtime identity even when a service-account key is configured', async () => {
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', SA_JSON);
		const fetchSpy = vi.fn(async (url) => {
			if (String(url).startsWith('http://metadata.google.internal/')) {
				return new Response(JSON.stringify({ access_token: 'ya29.runtime', expires_in: 3599 }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchSpy);
		await expect(archiveAccessToken()).resolves.toBe('ya29.runtime');
		expect(fetchSpy.mock.calls.every(([url]) => String(url).startsWith('http://metadata.google.internal/'))).toBe(true);
	});

	it('falls back to the configured credential when there is no metadata server', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => {
			throw new Error('getaddrinfo ENOTFOUND metadata.google.internal');
		}));
		useOperatorAccessToken('ya29.operator');
		await expect(archiveAccessToken()).resolves.toBe('ya29.operator');
	});
});
