// DELETE /api/linear/installs revokes the agent's token at Linear and removes the
// install, so it needs the signed-in browser session.
//
// The bug this pins: the route resolved the caller with getRequestUser and never
// checked a scope, so any bearer token on the account (a read-only API key, a
// connector's OAuth grant) could uninstall the agent from every Linear workspace.
// requireCsrf passes bearer callers through by design, so it did not stop this.
// Only src/integrations-linear.js calls DELETE, with the cookie session. Bearer
// callers keep the read.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const ORG = '0b9a5c1e-5f9d-4c41-9a3e-1f2e3d4c5b6a';
const h = vi.hoisted(() => ({ user: null, removed: [] }));

vi.mock('../api/_lib/auth.js', () => ({ getRequestUser: async () => h.user }));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});
vi.mock('../api/_lib/linear-installs.js', () => ({
	listLinearInstalls: async () => [],
	disconnectLinearInstall: async (userId, org) => {
		h.removed.push({ userId, org });
		return true;
	},
}));

const { default: handler } = await import('../api/linear/installs.js');

function call(method) {
	const req = { method, url: `/api/linear/installs?org=${ORG}`, query: { org: ORG }, headers: { host: 'three.ws' }, on() {}, off() {} };
	const headers = {};
	let payload = '';
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => (headers[k.toLowerCase()] = v),
		getHeader: (k) => headers[k.toLowerCase()],
		removeHeader: (k) => delete headers[k.toLowerCase()],
		writeHead(status, hd = {}) {
			this.statusCode = status;
			for (const [k, v] of Object.entries(hd)) headers[k.toLowerCase()] = v;
			return this;
		},
		write: (c) => (payload += c),
		end(c) {
			if (c) payload += c;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
	return Promise.resolve(handler(req, res)).then(() => ({ status: res.statusCode, body: payload ? JSON.parse(payload) : null }));
}

beforeEach(() => {
	h.user = null;
	h.removed = [];
});

describe('Linear uninstall needs the browser session', () => {
	it('refuses a bearer token and removes nothing', async () => {
		h.user = { id: 'user-1', source: 'bearer', scope: 'profile' };
		const r = await call('DELETE');
		expect(r.status).toBe(403);
		expect(r.body.error).toBe('session_required');
		expect(h.removed).toEqual([]);
	});

	it('lets the signed-in session remove the install', async () => {
		h.user = { id: 'user-1', email: 'owner@example.test' };
		const r = await call('DELETE');
		expect(r.status).toBe(200);
		expect(h.removed).toEqual([{ userId: 'user-1', org: ORG }]);
	});

	it('still serves the list to a bearer token', async () => {
		h.user = { id: 'user-1', source: 'bearer', scope: 'profile' };
		const r = await call('GET');
		expect(r.status).toBe(200);
		expect(r.body.installs).toEqual([]);
	});
});
