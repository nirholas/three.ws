// /api/notifications/teams: the link code is an account-linking credential.
//
// The bug this pins: the route resolved the caller with getRequestUser and never
// checked the scope, so any bearer token (a read-only API key, a connector's
// OAuth grant) could mint a Teams link code. Redeeming that code binds the
// redeemer's Teams identity to the account, and teams-approvals then treats that
// identity as the owner, so it can approve pending spend requests. Unlinking
// (DELETE) cuts the owner's approval channel the same way. Both now need the
// signed-in browser session; bearer callers keep read access to the row.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const holder = vi.hoisted(() => ({ user: null, linkCodes: [], unlinked: [] }));

vi.mock('../api/_lib/auth.js', () => ({ getRequestUser: async () => holder.user }));
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});
vi.mock('../api/_lib/notify-prefs.js', () => ({ readStoredPrefs: async () => ({}) }));
vi.mock('../api/_lib/teams-identity.js', () => ({
	createLinkCode: async (userId) => {
		holder.linkCodes.push(userId);
		return { code: 'ABCD1234', display: 'ABCD-1234', expiresInSeconds: 600 };
	},
	identitiesForUser: async () => [],
	recordFailure: async () => {},
	recordSent: async () => {},
	unlinkUser: async (userId) => holder.unlinked.push(userId),
}));

const { default: handler } = await import('../api/notifications/teams.js');

function call(method, body) {
	const req = {
		method,
		url: '/api/notifications/teams',
		headers: { 'content-type': 'application/json', host: 'three.ws' },
		body,
		on() {},
		off() {},
	};
	const headers = {};
	let payload = '';
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => (headers[k.toLowerCase()] = v),
		getHeader: (k) => headers[k.toLowerCase()],
		removeHeader: (k) => delete headers[k.toLowerCase()],
		writeHead(status, h = {}) {
			this.statusCode = status;
			for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
			return this;
		},
		write: (chunk) => (payload += chunk),
		end(chunk) {
			if (chunk) payload += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
	return handler(req, res).then(() => ({ status: res.statusCode, body: payload ? JSON.parse(payload) : null }));
}

const SESSION = { id: 'user-1', email: 'owner@example.test' };
const BEARER = { id: 'user-1', source: 'bearer', scope: 'profile avatars:read' };

beforeEach(() => {
	holder.user = null;
	holder.linkCodes = [];
	holder.unlinked = [];
});

describe('Teams link code and unlink need the browser session', () => {
	it('mints a link code for the signed-in session', async () => {
		holder.user = SESSION;
		const r = await call('POST', { action: 'link-code' });
		expect(r.status).toBe(200);
		expect(r.body.code).toBe('ABCD1234');
		expect(holder.linkCodes).toEqual(['user-1']);
	});

	it('refuses a bearer token and mints nothing', async () => {
		holder.user = BEARER;
		const r = await call('POST', { action: 'link-code' });
		expect(r.status).toBe(403);
		expect(r.body.error).toBe('session_required');
		expect(holder.linkCodes).toEqual([]);
	});

	it('refuses a bearer unlink and leaves the identities linked', async () => {
		holder.user = BEARER;
		const r = await call('DELETE');
		expect(r.status).toBe(403);
		expect(holder.unlinked).toEqual([]);
	});

	it('lets the session unlink', async () => {
		holder.user = SESSION;
		const r = await call('DELETE');
		expect(r.status).toBe(200);
		expect(holder.unlinked).toEqual(['user-1']);
	});

	it('still serves the read to a bearer token', async () => {
		holder.user = BEARER;
		const r = await call('GET');
		expect(r.status).toBe(200);
		expect(Array.isArray(r.body.events)).toBe(true);
	});
});
