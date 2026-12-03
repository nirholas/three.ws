// /api/microsoft-365/connect/callback binds a connector only to a tenant the
// account has proven it belongs to.
//
// The bug this pins: Microsoft's admin consent redirect is not signed. `tenant`
// and `admin_consent=True` are bare query parameters, and the state cookie only
// proves the same browser started the flow. A signed-in user could start the
// flow, skip Microsoft, and open the callback with another organization's
// tenant id. If that organization had consented to the three.ws app for its own
// account, the app-only token worked, and the attacker's connector created a
// Graph connection in that tenant and pushed their own items into its Microsoft
// Search and Copilot, visible to every member. The callback now requires an
// id_token-verified Microsoft identity (`<tid>:<oid>`) on the account in the
// consented tenant before it stores or provisions anything.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const OWN_TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const OTHER_TENANT = '99999999-8888-4777-8666-555555555555';
const OID = '12345678-1234-4123-8123-123456789abc';

const h = vi.hoisted(() => ({ subjects: [], saved: [], provisioned: [] }));

vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: async () => ({ id: ACCOUNT }) }));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});
vi.mock('../api/_lib/identities.js', () => ({
	signIdentityPayload: async () => 'signed',
	unsignIdentityPayload: async (t) => (t === 'signed' ? { u: ACCOUNT, n: 'nonce-1' } : null),
	readCookie: () => 'signed',
	cookie: () => 'c=1',
	clearCookie: () => 'c=; Max-Age=0',
}));
vi.mock('../api/_lib/m365-connector.js', async (importOriginal) => {
	const actual = await importOriginal();
	return {
		...actual,
		ownerIdentity: async () => ({ name: 'Owner', subjects: h.subjects }),
		saveConsent: async (userId, tenantId) => h.saved.push({ userId, tenantId }),
		provisionConnection: async (userId) => {
			h.provisioned.push(userId);
			return { status: 'schema_pending' };
		},
	};
});

const { default: handler } = await import('../api/microsoft-365/[action].js');

function callback(tenant) {
	const qs = new URLSearchParams({ action: 'connect-callback', admin_consent: 'True', tenant, state: 'nonce-1' });
	const req = { method: 'GET', url: `/api/microsoft-365/connect/callback?${qs}`, headers: { host: 'three.ws' }, on() {}, off() {} };
	const headers = {};
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => (headers[k.toLowerCase()] = v),
		getHeader: (k) => headers[k.toLowerCase()],
		removeHeader: (k) => delete headers[k.toLowerCase()],
		writeHead(status) { this.statusCode = status; return this; },
		write() {},
		end() { this.writableEnded = true; this.headersSent = true; },
	};
	return Promise.resolve(handler(req, res)).then(() => ({ status: res.statusCode, location: headers.location || '' }));
}

beforeEach(() => {
	h.subjects = [];
	h.saved = [];
	h.provisioned = [];
});

describe('M365 consent callback tenant binding', () => {
	it('refuses a tenant the account has no verified Microsoft identity in, and provisions nothing', async () => {
		h.subjects = [`${OWN_TENANT}:${OID}`];
		const r = await callback(OTHER_TENANT);
		expect(r.status).toBe(302);
		expect(r.location).toContain('error=tenant_not_linked');
		expect(h.saved).toEqual([]);
		expect(h.provisioned).toEqual([]);
	});

	it('refuses an account with no Microsoft identity at all', async () => {
		const r = await callback(OTHER_TENANT);
		expect(r.location).toContain('error=tenant_not_linked');
		expect(h.saved).toEqual([]);
	});

	it('connects the tenant the account signed in to with Microsoft', async () => {
		h.subjects = [`${OWN_TENANT}:${OID}`];
		const r = await callback(OWN_TENANT);
		expect(r.location).toContain('connected=1');
		expect(h.saved).toEqual([{ userId: ACCOUNT, tenantId: OWN_TENANT }]);
		expect(h.provisioned).toEqual([ACCOUNT]);
	});
});
