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

const ownKeys = vi.hoisted(() => new Map());
vi.mock('../api/_lib/agent-grok-key.js', () => ({
	loadOwnerGrokKey: async (id) => {
		const key = ownKeys.get(id);
		if (key === 'throw') throw new Error('database unreachable');
		return key || null;
	},
}));

const { hostXaiAllowed, xaiKeyFor, xaiCallKey } = await import('../api/_lib/xai-access.js');

const ADMIN = '11111111-1111-4111-8111-111111111111';
const OWNER_WALLET = '33333333-3333-4333-8333-333333333333';
const PERSON = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
	delete process.env.ADMIN_ADDRESSES;
	db.queries.length = 0;
	ownKeys.clear();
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

describe('xaiKeyFor', () => {
	it("serves a caller's own saved key first, even for an admin and with no platform key", async () => {
		ownKeys.set(PERSON, 'xai-person-own');
		ownKeys.set(ADMIN, 'xai-admin-own');
		expect(await xaiKeyFor(PERSON, { platformConfigured: false })).toEqual({ source: 'byok', apiKey: 'xai-person-own' });
		expect(await xaiKeyFor(ADMIN, { platformConfigured: true })).toEqual({ source: 'byok', apiKey: 'xai-admin-own' });
	});

	it('serves the platform key to internal accounts only, and only when it is set', async () => {
		expect(await xaiKeyFor(ADMIN, { platformConfigured: true })).toEqual({ source: 'platform' });
		expect(await xaiKeyFor(ADMIN, { platformConfigured: false })).toBeNull();
		expect(await xaiKeyFor(PERSON, { platformConfigured: true })).toBeNull();
		expect(await xaiKeyFor(null, { platformConfigured: true })).toBeNull();
	});

	it('answers none, never the platform key, when the lookup fails', async () => {
		ownKeys.set('fail', 'throw');
		expect(await xaiKeyFor('fail', { platformConfigured: true })).toBeNull();
	});

	it('turns a grant into call options that carry only a BYOK key', () => {
		expect(xaiCallKey({ source: 'byok', apiKey: 'k' })).toEqual({ apiKey: 'k' });
		expect(xaiCallKey({ source: 'platform' })).toEqual({});
		expect(xaiCallKey(null)).toEqual({});
	});
});
