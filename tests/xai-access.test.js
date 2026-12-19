// hostXaiAllowed: the platform's xAI key runs only for internal (admin)
// accounts until the owner has tested every Grok feature (owner rule
// 2026-12-19). The users table is the boundary replaced here; the admin rule
// itself is the real api/_lib/admin.js.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ users: new Map(), wallets: new Map(), queries: [] }));

vi.mock('../api/_lib/db.js', () => ({
	sql: async (strings, ...values) => {
		const text = strings.join('?');
		db.queries.push(text);
		if (/from users/.test(text)) {
			const row = db.users.get(values[0]);
			return row ? [row] : [];
		}
		if (/from user_wallets/.test(text)) return (db.wallets.get(values[0]) || []).map((address) => ({ address }));
		throw new Error(`unexpected query ${text}`);
	},
}));

const { hostXaiAllowed } = await import('../api/_lib/xai-access.js');

const ADMIN = '11111111-1111-4111-8111-111111111111';
const OWNER_WALLET = '33333333-3333-4333-8333-333333333333';
const PERSON = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
	delete process.env.ADMIN_ADDRESSES;
	db.queries.length = 0;
	db.users = new Map([
		[ADMIN, { id: ADMIN, wallet_address: null, is_admin: true }],
		[OWNER_WALLET, { id: OWNER_WALLET, wallet_address: null, is_admin: false }],
		[PERSON, { id: PERSON, wallet_address: 'PersonWallet1111111111111111111111111111111', is_admin: false }],
	]);
	db.wallets = new Map([[OWNER_WALLET, ['9MjzHaTB6Jko4YKo9mDzJSaGnktzhbebgsnqPpYWnXC7']]]);
});

describe('hostXaiAllowed', () => {
	it('lets an is_admin account spend the platform key', async () => {
		expect(await hostXaiAllowed(ADMIN)).toBe(true);
	});

	it('lets an account holding an admin wallet spend it', async () => {
		expect(await hostXaiAllowed(OWNER_WALLET)).toBe(true);
	});

	it('refuses every other signed-in account', async () => {
		expect(await hostXaiAllowed(PERSON)).toBe(false);
	});

	it('refuses an id with no live account', async () => {
		expect(await hostXaiAllowed('44444444-4444-4444-8444-444444444444')).toBe(false);
	});

	it('refuses a signed-out caller without touching the database', async () => {
		expect(await hostXaiAllowed(null)).toBe(false);
		expect(await hostXaiAllowed(undefined)).toBe(false);
		expect(db.queries).toHaveLength(0);
	});
});
