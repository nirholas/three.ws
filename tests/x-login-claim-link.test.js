/**
 * The one-tap claim link the "Forge in X Chat" bot sends
 * (/api/auth/x/login?next=/x/claim?from=xchat) must land on the claim page and
 * must never become an open redirect. Sign in with X keeps `next` in the
 * HMAC-signed state cookie it sets before leaving for X; this drives the real
 * start handler and reads that cookie back, and checks the callback refuses a
 * state cookie someone rewrote.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, limits: { ...actual.limits, authIp: async () => ({ success: true }) } };
});

Object.assign(process.env, {
	X_OAUTH_CLIENT_ID: 'test-client',
	X_OAUTH_CLIENT_SECRET: 'test-secret',
	JWT_SECRET: 'test-jwt-secret-for-x-login-0123456789abcdef',
	APP_ORIGIN: 'https://three.ws',
	PUBLIC_APP_ORIGIN: 'https://three.ws',
});

let handler;
let CLAIM_LINK_PATH;

beforeAll(async () => {
	handler = (await import('../api/auth/x/[action].js')).default;
	({ CLAIM_LINK_PATH } = await import('../api/forge/claim-x.js'));
});

function call(url, headers = {}) {
	return new Promise((resolve, reject) => {
		const sent = {};
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader(k, v) {
				sent[k.toLowerCase()] = v;
			},
			getHeader(k) {
				return sent[k.toLowerCase()];
			},
			removeHeader(k) {
				delete sent[k.toLowerCase()];
			},
			end(out) {
				this.headersSent = true;
				resolve({ status: this.statusCode, headers: sent, body: out ? String(out) : '' });
			},
		};
		const action = new URL(url, 'https://three.ws').pathname.split('/').pop();
		Promise.resolve(
			handler({ method: 'GET', url, query: { action }, headers: { host: 'three.ws', ...headers }, socket: { remoteAddress: '127.0.0.1' } }, res),
		).catch(reject);
	});
}

function statePayload(res) {
	const cookie = [].concat(res.headers['set-cookie'] || []).find((c) => c.startsWith('__Host-xoa='));
	const value = decodeURIComponent(cookie.split(';')[0].slice('__Host-xoa='.length));
	return JSON.parse(Buffer.from(value.split('.')[0], 'base64url').toString('utf8'));
}

async function nextFor(next) {
	const res = await call(`/api/auth/x/login?next=${encodeURIComponent(next)}`);
	expect(res.status).toBe(302);
	expect(new URL(res.headers.location).hostname).toBe('twitter.com');
	return statePayload(res).n;
}

describe('Sign in with X keeps the claim link on three.ws', () => {
	it('carries the bot link through to /x/claim?from=xchat', async () => {
		expect(CLAIM_LINK_PATH).toBe('/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat');
		const res = await call(CLAIM_LINK_PATH);
		expect(res.status).toBe(302);
		expect(statePayload(res).n).toBe('/x/claim?from=xchat');
	});

	it('replaces every off-site next with the dashboard', async () => {
		for (const evil of [
			'//evil.example',
			'https://evil.example/x/claim',
			'/\\evil.example',
			'\\\\evil.example',
			'javascript:alert(1)',
			'\t//evil.example',
			'/\n/evil.example',
			'x/claim',
		]) {
			expect(await nextFor(evil), JSON.stringify(evil)).toBe('/dashboard');
		}
	});

	it('refuses a state cookie whose next was rewritten after signing', async () => {
		const res = await call(CLAIM_LINK_PATH);
		const cookie = [].concat(res.headers['set-cookie']).find((c) => c.startsWith('__Host-xoa='));
		const [body, sig] = decodeURIComponent(cookie.split(';')[0].slice('__Host-xoa='.length)).split('.');
		const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
		const forged = Buffer.from(JSON.stringify({ ...payload, n: '//evil.example' }), 'utf8').toString('base64url');
		const back = await call(`/api/auth/x/callback?state=${encodeURIComponent(payload.s)}&code=c`, {
			cookie: `__Host-xoa=${encodeURIComponent(`${forged}.${sig}`)}`,
		});
		expect(back.status).toBe(400);
		expect(back.headers.location).toBeUndefined();
		expect(JSON.parse(back.body).error).toBe('invalid_state');
	});
});
