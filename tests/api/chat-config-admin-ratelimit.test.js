// POST /api/chat/config authenticates with a single static admin key and, until
// now, answered every wrong guess with a bare 403 and no per-IP budget, so the
// key could be guessed at wire speed. Wrong guesses must run out of budget.

import { describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';

vi.mock('../../api/_lib/db.js', () => ({
	sql: vi.fn(async () => [{ admin_key: 'the-real-admin-key', default_model: 'm' }]),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../../api/_lib/env.js', () => ({
	env: { APP_ORIGIN: 'http://localhost:3000', CHAT_ADMIN_KEY: '' },
}));
vi.mock('../../api/_lib/openrouter-free.js', () => ({
	isLiveFreeModel: async () => true,
	pickDefaultFreeModel: async () => 'm',
}));
vi.mock('../../api/_lib/sentry.js', () => ({ captureException: vi.fn() }));
vi.mock('../../api/_lib/zauth.js', () => ({
	instrument: vi.fn(() => null),
	drain: vi.fn(async () => {}),
}));

const { default: handler } = await import('../../api/chat/config.js');

function guess(ip, key) {
	const req = Readable.from([]);
	req.method = 'POST';
	req.url = '/api/chat/config';
	req.headers = { host: 'localhost', 'x-forwarded-for': ip, 'x-admin-key': key };
	const res = {
		statusCode: 200,
		headers: {},
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		end() {
			this.writableEnded = true;
		},
		write() {},
	};
	return handler(req, res).then(() => res.statusCode);
}

describe('POST /api/chat/config admin key guesses', () => {
	it('stops answering after a per-IP budget of wrong keys', async () => {
		const codes = [];
		for (let i = 0; i < 120; i++) codes.push(await guess('198.51.100.7', `wrong-${i}`));
		expect(codes).toContain(429);
		expect(codes[0]).toBe(403);
	});

	it('does not spend one address budget on another', async () => {
		expect(await guess('203.0.113.99', 'wrong')).toBe(403);
	});
});
