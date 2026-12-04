// The Cloud KMS client in api/_lib/kms-envelope.js. Google's front end answers a
// small share of encrypt/decrypt calls with a transient 5xx; on 2026-12-04 a full
// x402 custody audit reported a different handful of
// wallet backups as "unopenable" on every run, and every one of them opened on
// the next try. KMS calls are idempotent, so a transient status is retried; a
// real refusal (403, 400) is returned at once in the `KMS <op> failed (<status>)`
// form callers match on to refresh an expired token.

import { describe, it, expect, afterEach, vi } from 'vitest';

const { kmsUnwrap, kmsWrap } = await import('../api/_lib/kms-envelope.js');

const KEY = 'projects/p/locations/us-central1/keyRings/r/cryptoKeys/k';
const DEK = Buffer.from('0123456789abcdef0123456789abcdef');

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
	status,
	headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json' },
});

function stubFetch(...replies) {
	const calls = [];
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		calls.push({ url: String(url), body: init?.body });
		const next = replies.length > 1 ? replies.shift() : replies[0];
		return next();
	}));
	return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('kms-envelope transient KMS failures', () => {
	it('retries a 502 from the KMS front end and returns the unwrapped DEK', async () => {
		const calls = stubFetch(
			() => reply(502, '<!DOCTYPE html><title>Error 502 (Server Error)!</title>'),
			() => reply(200, { plaintext: DEK.toString('base64') }),
		);
		const dek = await kmsUnwrap('d3JhcHBlZA==', KEY, { token: 't' });
		expect(Buffer.from(dek).equals(DEK)).toBe(true);
		expect(calls).toHaveLength(2);
		expect(calls[0].url).toBe(`https://cloudkms.googleapis.com/v1/${KEY}:decrypt`);
	});

	it('retries a 429 on encrypt', async () => {
		const calls = stubFetch(
			() => reply(429, { error: { message: 'quota' } }),
			() => reply(200, { ciphertext: 'd3JhcHBlZA==' }),
		);
		await expect(kmsWrap(DEK, KEY, { token: 't' })).resolves.toBe('d3JhcHBlZA==');
		expect(calls).toHaveLength(2);
	});

	it('returns a permission refusal at once, in the form token-refresh callers match', async () => {
		const calls = stubFetch(() => reply(403, { error: { message: 'Permission denied' } }));
		await expect(kmsUnwrap('d3JhcHBlZA==', KEY, { token: 't' })).rejects.toThrow(/^KMS decrypt failed \(403\): .*Permission denied/);
		expect(calls).toHaveLength(1);
	});

	it('names the status when every attempt fails transiently', async () => {
		const calls = stubFetch(() => reply(503, 'unavailable'));
		await expect(kmsUnwrap('d3JhcHBlZA==', KEY, { token: 't' })).rejects.toThrow(/^KMS decrypt failed \(503\): unavailable/);
		expect(calls.length).toBeGreaterThan(1);
	});
});
