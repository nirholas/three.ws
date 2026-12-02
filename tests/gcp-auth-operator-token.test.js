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
