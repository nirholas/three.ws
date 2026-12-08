/**
 * One-click unsubscribe from category email (forge-hardening 74).
 *
 * Creation emails are on by default, so each one must be switchable off from
 * the email itself, without signing in: a signed link at the foot of the email
 * and an RFC 8058 List-Unsubscribe header that mail clients POST directly.
 * Pinned here: the token cannot be forged or widened, a GET (a mail scanner's
 * prefetch) changes nothing, a POST turns off only that category's email, and
 * a broken link explains what to do.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeReq, makeRes } from '../_helpers/monetization.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unsubscribe-links-0123456789';

const sqlCalls = [];
let sqlFails = false;
vi.mock('../../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings, ...values) => {
		if (sqlFails) throw new Error('connection reset');
		sqlCalls.push({ text: strings.join('?'), values });
		return [];
	}),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

vi.mock('../../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	return {
		...actual,
		limits: { ...actual.limits, newsletterConfirmIp: vi.fn(async () => ({ success: true })) },
	};
});

const { unsubscribeToken, verifyUnsubscribeToken, emailUnsubscribeUrl } = await import(
	'../../api/_lib/email-unsubscribe.js'
);
const { default: handler } = await import('../../api/notifications/unsubscribe.js');

const USER = '11111111-1111-4111-8111-111111111111';

async function call(method, token, body = null) {
	const qs = token === undefined ? '' : `?token=${encodeURIComponent(token)}`;
	const req = makeReq({
		method,
		url: `/api/notifications/unsubscribe${qs}`,
		headers: body ? { 'content-type': 'application/x-www-form-urlencoded' } : {},
		body,
	});
	const res = makeRes();
	await handler(req, res);
	return res;
}

beforeEach(() => {
	sqlCalls.length = 0;
	sqlFails = false;
});

describe('unsubscribe tokens', () => {
	it('round-trips the account and category', () => {
		expect(verifyUnsubscribeToken(unsubscribeToken(USER, 'creations'))).toEqual({ userId: USER, category: 'creations' });
	});

	it('rejects a token edited to name another account or category', () => {
		const token = unsubscribeToken(USER, 'creations');
		const [, sig] = token.split('.');
		const forged = Buffer.from(JSON.stringify({ u: 'someone-else', c: 'creations' })).toString('base64url');
		const widened = Buffer.from(JSON.stringify({ u: USER, c: 'account' })).toString('base64url');
		expect(verifyUnsubscribeToken(`${forged}.${sig}`)).toBeNull();
		expect(verifyUnsubscribeToken(`${widened}.${sig}`)).toBeNull();
		expect(verifyUnsubscribeToken(`${token}x`)).toBeNull();
		expect(verifyUnsubscribeToken('')).toBeNull();
		expect(verifyUnsubscribeToken(null)).toBeNull();
	});

	it('refuses to sign an unknown category', () => {
		expect(unsubscribeToken(USER, 'everything')).toBeNull();
		expect(emailUnsubscribeUrl(USER, 'everything')).toBeNull();
	});

	it('builds an absolute link to the unsubscribe endpoint', () => {
		expect(emailUnsubscribeUrl(USER, 'creations')).toMatch(/^https:\/\/three\.ws\/api\/notifications\/unsubscribe\?token=[\w-]+\.[\w-]+$/);
	});
});

describe('/api/notifications/unsubscribe', () => {
	it('shows a confirmation on GET and changes nothing', async () => {
		const token = unsubscribeToken(USER, 'creations');
		const res = await call('GET', token);
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toMatch(/text\/html/);
		expect(res.body).toContain('Stop creations emails?');
		expect(res.body).toContain('<form method="post"');
		expect(res.body).toContain(encodeURIComponent(token));
		expect(sqlCalls).toHaveLength(0);
	});

	it('turns off only the creations email on a one-click POST', async () => {
		const res = await call('POST', unsubscribeToken(USER, 'creations'), 'List-Unsubscribe=One-Click');
		expect(res.statusCode).toBe(200);
		expect(res.body).toContain('Unsubscribed');
		expect(sqlCalls).toHaveLength(1);
		const { text, values } = sqlCalls[0];
		expect(text).toMatch(/insert into notification_preferences/);
		expect(text).toMatch(/on conflict \(user_id\) do update/);
		expect(values[0]).toBe(USER);
		expect(JSON.parse(values[1])).toEqual({ categories: { creations: { email: false } } });
		expect(values.filter((v) => v === 'creations').length).toBeGreaterThanOrEqual(1);
	});

	it('explains a broken link and points at the settings page', async () => {
		const res = await call('POST', 'not-a-token');
		expect(res.statusCode).toBe(400);
		expect(res.body).toContain('This link does not work');
		expect(res.body).toContain('/dashboard/settings');
		expect(sqlCalls).toHaveLength(0);
		expect((await call('GET', undefined)).statusCode).toBe(400);
	});

	it('says nothing changed when the save fails, so the reader can try again', async () => {
		sqlFails = true;
		const res = await call('POST', unsubscribeToken(USER, 'creations'));
		expect(res.statusCode).toBe(503);
		expect(res.body).toContain('Nothing changed yet');
	});
});
