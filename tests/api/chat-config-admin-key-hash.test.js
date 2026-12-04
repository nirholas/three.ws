// The chat brand config's admin key was stored and compared in plaintext, and
// logo_url accepted any URL scheme (javascript:, data:, http:). The key is now
// stored as a scrypt hash; a legacy plaintext row still works and is upgraded on
// its first successful use. logo_url must be https.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';

let row;
const writes = [];
const sqlMock = vi.fn((strings, ...values) => {
	const text = strings.join('?');
	if (/^\s*SELECT admin_key/i.test(text)) return Promise.resolve([{ admin_key: row.admin_key, default_model: 'm' }]);
	if (/UPDATE chat_brand_config SET admin_key/i.test(text)) {
		writes.push(values);
		if (row.admin_key === values[1]) row.admin_key = values[0];
		return Promise.resolve([]);
	}
	if (/INSERT INTO chat_brand_config/i.test(text)) return Promise.resolve([{ name: values[0], logo_url: values[1] }]);
	return Promise.resolve([]);
});
vi.mock('../../api/_lib/db.js', () => ({ sql: sqlMock, isDbUnavailableError: () => false, isDbCapacityError: () => false }));
vi.mock('../../api/_lib/env.js', () => ({ env: { APP_ORIGIN: 'http://localhost:3000', CHAT_ADMIN_KEY: '' } }));
vi.mock('../../api/_lib/openrouter-free.js', () => ({ isLiveFreeModel: async () => true, pickDefaultFreeModel: async () => 'm' }));
vi.mock('../../api/_lib/sentry.js', () => ({ captureException: vi.fn() }));
vi.mock('../../api/_lib/zauth.js', () => ({ instrument: vi.fn(() => null), drain: vi.fn(async () => {}) }));

const { default: handler } = await import('../../api/chat/config.js');
const { hashAdminKey, verifyAdminKey, isHashedAdminKey } = await import('../../api/_lib/admin-key-hash.js');

function post(body, key, ip = '198.51.100.20') {
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	req.method = 'POST';
	req.url = '/api/chat/config';
	req.headers = { host: 'localhost', 'content-type': 'application/json', 'x-forwarded-for': ip, 'x-admin-key': key };
	const res = {
		statusCode: 200, headers: {}, body: '', writableEnded: false, headersSent: false,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(c) { if (c !== undefined) this.body += String(c); this.writableEnded = true; },
		write() {},
	};
	return handler(req, res).then(() => res);
}

const VALID = { name: 'n', accent_color: '#6366f1', default_model: 'm' };

beforeEach(() => {
	writes.length = 0;
	row = { admin_key: 'plain-admin-key' };
});

describe('admin key storage', () => {
	it('hashes with a per-key salt and verifies in constant time', () => {
		const a = hashAdminKey('k');
		expect(isHashedAdminKey(a)).toBe(true);
		expect(a).not.toContain('k$');
		expect(a).not.toBe(hashAdminKey('k'));
		expect(verifyAdminKey('k', a)).toEqual({ ok: true, needsRehash: false });
		expect(verifyAdminKey('x', a).ok).toBe(false);
	});

	it('accepts a legacy plaintext row and upgrades it to a hash on first use', async () => {
		const res = await post(VALID, 'plain-admin-key');
		expect(res.statusCode).toBe(200);
		expect(isHashedAdminKey(row.admin_key)).toBe(true);
		const again = await post(VALID, 'plain-admin-key');
		expect(again.statusCode).toBe(200);
		expect((await post(VALID, 'wrong')).statusCode).toBe(403);
	});

	it('does not rehash on a wrong key', async () => {
		await post(VALID, 'wrong');
		expect(row.admin_key).toBe('plain-admin-key');
		expect(writes).toHaveLength(0);
	});
});

describe('logo_url scheme', () => {
	for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://example.com/a.png']) {
		it(`rejects ${bad}`, async () => {
			const res = await post({ ...VALID, logo_url: bad }, 'plain-admin-key');
			expect(res.statusCode).toBe(400);
		});
	}
	it('accepts https', async () => {
		const res = await post({ ...VALID, logo_url: 'https://three.ws/logo.png' }, 'plain-admin-key');
		expect(res.statusCode).toBe(200);
	});
});
