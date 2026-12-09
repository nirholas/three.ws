/**
 * A long operator run must survive one stale token.
 *
 * `npm run pq:backfill -- --prod-env --apply --surface provenance` co-signed
 * 4,090 records out of R2 on 2026-12-09, then died on the very first page of the
 * GCS fallback listing with `gcs fallback list 401 Invalid Credentials`, about 34
 * minutes in. The cached operator token had lapsed while gcloud already held a
 * valid one. A 401 from GCS now drops the rejected token and retries the request
 * once with a fresh one; a second 401 still fails, so a genuinely wrong identity
 * is reported rather than looped on.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetGcpTokenCache, useOperatorAccessToken } from '../api/_lib/gcp-auth.js';
import { fallbackDelete, fallbackList } from '../api/_lib/storage-fallback.js';

afterEach(() => {
	_resetGcpTokenCache();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function gcsAccepting(validToken) {
	return vi.fn(async (url, init) => {
		const auth = init?.headers?.authorization;
		if (auth !== `Bearer ${validToken}`) return json({ error: { code: 401, message: 'Invalid Credentials' } }, 401);
		if (String(url).includes('/storage/v1/b/')) return json({ items: [{ name: 'provenance/a.json', size: '12', updated: '2026-11-20T10:00:00.000Z' }] });
		return new Response(null, { status: 204 });
	});
}

describe('GCS fallback calls with a stale operator token', () => {
	it('drops a token GCS rejects and retries the listing once with a fresh one', async () => {
		vi.stubEnv('STORAGE_FALLBACK_BUCKET', 'test-fallback');
		const fetchSpy = gcsAccepting('ya29.fresh');
		vi.stubGlobal('fetch', fetchSpy);
		const tokens = ['ya29.stale', 'ya29.fresh'];
		// The source claims a long lifetime for the stale token, as the cache did.
		useOperatorAccessToken(async () => ({ token: tokens.shift(), expiresInSeconds: 3000 }));
		const page = await fallbackList({ prefix: 'provenance/' });
		expect(page.objects.map((o) => o.key)).toEqual(['provenance/a.json']);
		expect(fetchSpy).toHaveBeenCalledTimes(2);
	});

	it('retries an object call the same way', async () => {
		vi.stubEnv('STORAGE_FALLBACK_BUCKET', 'test-fallback');
		vi.stubGlobal('fetch', gcsAccepting('ya29.fresh'));
		const tokens = ['ya29.stale', 'ya29.fresh'];
		useOperatorAccessToken(async () => ({ token: tokens.shift(), expiresInSeconds: 3000 }));
		await expect(fallbackDelete('provenance/a.json')).resolves.toBe(true);
	});

	it('still fails when the fresh token is refused too', async () => {
		vi.stubEnv('STORAGE_FALLBACK_BUCKET', 'test-fallback');
		const fetchSpy = gcsAccepting('ya29.never-issued');
		vi.stubGlobal('fetch', fetchSpy);
		let n = 0;
		useOperatorAccessToken(async () => ({ token: `ya29.wrong-${++n}`, expiresInSeconds: 3000 }));
		await expect(fallbackList({ prefix: 'provenance/' })).rejects.toMatchObject({ status: 401 });
		expect(fetchSpy).toHaveBeenCalledTimes(2);
	});
});
