// gcloud hands back its cached access token, so its real remaining lifetime is
// read from Google's tokeninfo rather than assumed to be an hour (see
// scripts/lib/operator-gcp-token.mjs and tests/gcp-auth-operator-token.test.js).
import { describe, expect, it, vi } from 'vitest';
import { accessTokenLifetime } from '../scripts/lib/operator-gcp-token.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('accessTokenLifetime', () => {
	it("reads the token's remaining seconds, sending the token in the body and never the URL", async () => {
		const fetchImpl = vi.fn(async () => json({ expires_in: '481', email: 'op@example.com' }));
		expect(await accessTokenLifetime('ya29.secret', { fetchImpl })).toBe(481);
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('https://oauth2.googleapis.com/tokeninfo');
		expect(url).not.toContain('ya29');
		expect(init.method).toBe('POST');
		expect(init.body).toBe('access_token=ya29.secret');
	});

	it('assumes a short lifetime when tokeninfo cannot answer, so the token is re-asked soon', async () => {
		expect(await accessTokenLifetime('t', { fetchImpl: async () => json({ error: 'invalid_token' }, 400) })).toBe(600);
		expect(await accessTokenLifetime('t', { fetchImpl: async () => { throw new Error('offline'); } })).toBe(600);
		expect(await accessTokenLifetime('t', { fetchImpl: async () => json({}) })).toBe(600);
	});
});
