// An operator CLI on a developer VM must be able to write with the operator's
// own gcloud credentials. On GCE the metadata server answers first and its
// token carries only the VM's scopes (no storage write), so without this hook
// every GCS fallback write from the devbox answers 403 "Provided scope(s) are
// not authorized".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetGcpTokenCache, getGcpAccessToken, useOperatorAccessToken } from '../api/_lib/gcp-auth.js';

afterEach(() => {
	_resetGcpTokenCache();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('useOperatorAccessToken', () => {
	it('serves the primed token without asking the metadata server', async () => {
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', '');
		const fetchSpy = vi.fn(() => Promise.reject(new Error('metadata server must not be called')));
		vi.stubGlobal('fetch', fetchSpy);
		useOperatorAccessToken('ya29.operator-token');
		await expect(getGcpAccessToken()).resolves.toBe('ya29.operator-token');
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('refuses an empty token instead of priming the cache with nothing', () => {
		expect(() => useOperatorAccessToken('  ')).toThrow(/access token/);
	});
});

// `gcloud auth print-access-token` returns gcloud's CACHED token, which may have
// minutes left, while the cache assumed a fresh hour. `npm run pq:backfill --
// --prod-env` died on 2026-12-08 eight minutes in with `gcs fallback list 401
// Invalid Credentials`, 1,403 objects in, still serving the lapsed token; past
// the assumed refresh point it would have minted the metadata server's VM
// identity instead, which GCS refuses too. An operator source is re-asked near
// expiry and may report the token's real remaining lifetime.
describe('useOperatorAccessToken with a refreshing source', () => {
	it('re-asks the operator source near expiry and never falls back to the metadata server', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', '');
		const fetchSpy = vi.fn(() => Promise.reject(new Error('metadata server must not be called')));
		vi.stubGlobal('fetch', fetchSpy);
		let n = 0;
		const source = vi.fn(() => `ya29.operator-${++n}\n`);
		useOperatorAccessToken(source);
		await expect(getGcpAccessToken()).resolves.toBe('ya29.operator-1');
		vi.setSystemTime(Date.now() + 56 * 60_000);
		await expect(getGcpAccessToken()).resolves.toBe('ya29.operator-2');
		expect(source).toHaveBeenCalledTimes(2);
		expect(fetchSpy).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it('serves the cached token while a refresh fails, then reports the operator failure', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', '');
		const fetchSpy = vi.fn(() => Promise.reject(new Error('metadata server must not be called')));
		vi.stubGlobal('fetch', fetchSpy);
		let fail = false;
		useOperatorAccessToken(() => {
			if (fail) throw new Error('gcloud: reauthentication required');
			return 'ya29.first';
		});
		await expect(getGcpAccessToken()).resolves.toBe('ya29.first');
		fail = true;
		vi.setSystemTime(Date.now() + 56 * 60_000);
		await expect(getGcpAccessToken()).resolves.toBe('ya29.first');
		vi.setSystemTime(Date.now() + 5 * 60_000);
		await expect(getGcpAccessToken()).rejects.toThrow(/reauthentication required/);
		expect(fetchSpy).not.toHaveBeenCalled();
		vi.useRealTimers();
	});

	it("refreshes on the token's real remaining lifetime, not an assumed hour", async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.stubEnv('GCP_SERVICE_ACCOUNT_JSON', '');
		vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('metadata server must not be called'))));
		let n = 0;
		useOperatorAccessToken(async () => ({ token: `ya29.cached-${++n}`, expiresInSeconds: n === 1 ? 480 : 3599 }));
		await expect(getGcpAccessToken()).resolves.toBe('ya29.cached-1');
		vi.setSystemTime(Date.now() + 7 * 60_000);
		await expect(getGcpAccessToken()).resolves.toBe('ya29.cached-2');
		vi.useRealTimers();
	});
});
