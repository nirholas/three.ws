/**
 * Acting for X users (api/_lib/acting-for.js): who may send x-three-acting-for,
 * what a malformed value gets, how the gate on every creation surface
 * (requireCreator) answers, and the per-subject daily bucket with its refunds.
 *
 * Only the credential lookup is replaced (getRequestUser names the caller); the
 * rate limiter is the real one, running on its in-memory fallback because no
 * Redis or database is configured here, which is the documented degraded path.
 */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SERVICE = '0f8c2b6e-4a1d-4c3e-9b7a-1d2e3f4a5b6c';
const OTHER_SERVICE = '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d';
const HUMAN = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

const who = vi.hoisted(() => ({ user: null }));
vi.mock('../api/_lib/auth.js', async (importActual) => ({
	...(await importActual()),
	getRequestUser: async () => who.user,
}));

delete process.env.DATABASE_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const actingFor = await import('../api/_lib/acting-for.js');
const { requireCreator, forwardCreatorAuth } = await import('../api/_lib/creator-account.js');
const { forgeCaller } = await import('../api/_lib/forge-idempotency.js');
const { requestScope } = await import('../api/_lib/forge-request-identity.js');
const { refundUnlessServed } = await import('../api/_lib/rate-limit.js');
const ledger = await import('../api/_lib/forge-charge-ledger.js');

function req(headers = {}) {
	return { method: 'POST', url: '/api/forge', headers: { host: 'three.ws', ...headers }, socket: { remoteAddress: '203.0.113.7' } };
}

function res() {
	const r = new EventEmitter();
	const headers = {};
	Object.assign(r, {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		body: null,
		headers,
		setHeader(k, v) {
			headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return headers[String(k).toLowerCase()];
		},
		removeHeader(k) {
			delete headers[String(k).toLowerCase()];
		},
		end(out) {
			r.body = out ? JSON.parse(String(out)) : null;
			r.headersSent = true;
			r.writableEnded = true;
			r.emit('finish');
		},
	});
	return r;
}

const bearer = (id) => ({ id, source: 'bearer', scope: '' });
const session = (id) => ({ id, email: 'person@example.test' });

beforeEach(() => {
	process.env.FORGE_SERVICE_ACCOUNT_IDS = `${SERVICE}, ${OTHER_SERVICE.toUpperCase()},not-a-uuid`;
	delete process.env.FORGE_X_SUBJECT_DAILY;
	who.user = null;
});

afterEach(() => {
	delete process.env.FORGE_SERVICE_ACCOUNT_IDS;
});

describe('service account allowlist', () => {
	it('reads uuids only, case-insensitively, ignoring anything else', () => {
		expect([...actingFor.serviceAccountIds()].sort()).toEqual([SERVICE, OTHER_SERVICE].sort());
		expect(actingFor.isServiceAccount(OTHER_SERVICE)).toBe(true);
		expect(actingFor.isServiceAccount(HUMAN)).toBe(false);
		expect(actingFor.isServiceAccount('not-a-uuid')).toBe(false);
	});

	it('is empty when the env is unset, so nobody may act for anyone', () => {
		delete process.env.FORGE_SERVICE_ACCOUNT_IDS;
		expect(actingFor.serviceAccountIds().size).toBe(0);
		expect(actingFor.isServiceCaller({ user: bearer(SERVICE) })).toBe(false);
	});
});

describe('actingForVerdict', () => {
	const verdict = (headers, user, extra = {}) => actingFor.actingForVerdict(req(headers), { user, platform: false, ...extra });

	it('no header: no subject, no error, whoever calls', () => {
		expect(verdict({}, session(HUMAN))).toEqual({ subject: null });
		expect(verdict({}, bearer(SERVICE))).toEqual({ subject: null });
	});

	it("accepts a well-formed subject from an allowlisted service account's bearer", () => {
		expect(verdict({ 'x-three-acting-for': 'x:44196397' }, bearer(SERVICE))).toEqual({ subject: 'x:44196397' });
		expect(verdict({ 'x-three-acting-for': 'x:18446744073709551615' }, bearer(SERVICE))).toEqual({ subject: 'x:18446744073709551615' });
	});

	it('refuses the header from a bearer that is not allowlisted with 403', () => {
		const v = verdict({ 'x-three-acting-for': 'x:1' }, bearer(HUMAN));
		expect(v.error).toMatchObject({ status: 403, code: 'acting_for_not_allowed' });
	});

	it("refuses a cookie session, even the allowlisted account's own", () => {
		expect(verdict({ 'x-three-acting-for': 'x:1' }, session(SERVICE)).error).toMatchObject({ status: 403, code: 'acting_for_not_allowed' });
	});

	it('refuses a platform job naming a person, and an anonymous caller', () => {
		expect(verdict({ 'x-three-acting-for': 'x:1' }, { id: SERVICE, source: 'platform' }, { platform: true }).error.status).toBe(403);
		expect(verdict({ 'x-three-acting-for': 'x:1' }, null).error.status).toBe(403);
	});

	it('answers 400 for malformed values from an allowlisted caller', () => {
		for (const bad of ['', 'x:', 'x:abc', 'X:1', 'x:-1', 'x:1.5', 'x:123456789012345678901', 'twitter:1', 'x:1, x:2', 'x:١٢٣']) {
			const v = verdict({ 'x-three-acting-for': bad }, bearer(SERVICE));
			expect(v.error, bad).toMatchObject({ status: 400, code: 'invalid_acting_for' });
		}
		expect(verdict({ 'x-three-acting-for': ['x:1', 'x:2'] }, bearer(SERVICE)).error.status).toBe(400);
	});

	it('checks the caller before the format, so a stranger learns nothing about it', () => {
		expect(verdict({ 'x-three-acting-for': 'garbage' }, bearer(HUMAN)).error.status).toBe(403);
	});

	it('caches the decision on the request', () => {
		const r = req({ 'x-three-acting-for': 'x:7' });
		expect(actingFor.actingForVerdict(r, { user: bearer(SERVICE) })).toEqual({ subject: 'x:7' });
		expect(actingFor.actingForOf(r)).toBe('x:7');
		expect(actingFor.actingForVerdict(r, { user: bearer(HUMAN) })).toEqual({ subject: 'x:7' });
	});
});

describe('requireCreator: the gate on every creation surface', () => {
	it('passes a service account acting for a subject and remembers the subject', async () => {
		who.user = bearer(SERVICE);
		const r = req({ authorization: 'Bearer sk_live_service', 'x-three-acting-for': 'x:12' });
		const out = res();
		const caller = await requireCreator(r, out);
		expect(caller.user.id).toBe(SERVICE);
		expect(out.body).toBeNull();
		expect(actingFor.actingForOf(r)).toBe('x:12');
	});

	it('answers 403 acting_for_not_allowed to a person sending the header', async () => {
		who.user = session(HUMAN);
		const out = res();
		expect(await requireCreator(req({ cookie: '__Host-sid=abc', 'x-three-acting-for': 'x:12' }), out)).toBeNull();
		expect(out.statusCode).toBe(403);
		expect(out.body.error).toBe('acting_for_not_allowed');
	});

	it('answers 400 invalid_acting_for to a service account with a malformed value', async () => {
		who.user = bearer(SERVICE);
		const out = res();
		expect(await requireCreator(req({ 'x-three-acting-for': 'x:not-digits' }), out)).toBeNull();
		expect(out.statusCode).toBe(400);
		expect(out.body.error).toBe('invalid_acting_for');
	});

	it('still answers 401 sign_in_required before looking at the header', async () => {
		const out = res();
		expect(await requireCreator(req({ 'x-three-acting-for': 'x:12' }), out)).toBeNull();
		expect(out.statusCode).toBe(401);
		expect(out.body.error).toBe('sign_in_required');
	});

	it('forwards an accepted subject with the credential to an inner self-call, and only then', async () => {
		who.user = bearer(SERVICE);
		const ok = req({ authorization: 'Bearer sk_live_service', 'x-three-acting-for': 'x:12' });
		await requireCreator(ok, res());
		expect(forwardCreatorAuth(ok)).toMatchObject({ authorization: 'Bearer sk_live_service', 'x-three-acting-for': 'x:12' });

		who.user = bearer(SERVICE);
		const none = req({ authorization: 'Bearer sk_live_service' });
		await requireCreator(none, res());
		expect(forwardCreatorAuth(none)['x-three-acting-for']).toBeUndefined();
	});
});

describe('subjects never share idempotency keys, cached results or coalesced jobs', () => {
	it('scopes the idempotency caller to the subject', async () => {
		who.user = bearer(SERVICE);
		const a = req({ 'x-three-acting-for': 'x:1' });
		const b = req({ 'x-three-acting-for': 'x:2' });
		const plain = req({});
		for (const r of [a, b, plain]) await requireCreator(r, res());
		expect(await forgeCaller(a)).toBe(`user:${SERVICE}|for:x:1`);
		expect(await forgeCaller(b)).toBe(`user:${SERVICE}|for:x:2`);
		expect(await forgeCaller(plain)).toBe(`user:${SERVICE}`);
	});

	it('gives each subject its own cache and coalescing scope, even when public was asked', () => {
		expect(requestScope({ userId: SERVICE, actingFor: 'x:1' })).toBe(`u:${SERVICE}|x:1`);
		expect(requestScope({ userId: SERVICE, actingFor: 'x:2', visibility: 'public' })).toBe(`u:${SERVICE}|x:2`);
		expect(requestScope({ userId: SERVICE })).toBe(`u:${SERVICE}`);
		expect(requestScope({ userId: SERVICE, visibility: 'public' })).toBe('public');
	});
});

describe('per-subject daily bucket', () => {
	it('dates the bucket by UTC day and counts down to UTC midnight', () => {
		const t = Date.UTC(2026, 11, 18, 23, 59, 30);
		expect(actingFor.subjectBucketId('x:9', new Date(t))).toBe('x:9:2026-12-18');
		expect(actingFor.secondsUntilUtcMidnight(t)).toBe(30);
		expect(actingFor.secondsUntilUtcMidnight(Date.UTC(2026, 11, 19))).toBe(86_400);
	});

	it('defaults to 10 and reads FORGE_X_SUBJECT_DAILY', () => {
		expect(actingFor.subjectDailyLimit()).toBe(10);
		process.env.FORGE_X_SUBJECT_DAILY = '3';
		expect(actingFor.subjectDailyLimit()).toBe(3);
		process.env.FORGE_X_SUBJECT_DAILY = '0';
		expect(actingFor.subjectDailyLimit()).toBe(10);
	});

	it('allows the limit, refuses the next with the wait to midnight, and a refund reopens one', async () => {
		process.env.FORGE_X_SUBJECT_DAILY = '2';
		const subject = `x:${Date.now()}1`;
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(true);
		const second = await actingFor.chargeSubjectGeneration(subject);
		expect(second.ok).toBe(true);
		const third = await actingFor.chargeSubjectGeneration(subject);
		expect(third).toMatchObject({ ok: false, limit: 2 });
		expect(third.retryAfter).toBe(actingFor.secondsUntilUtcMidnight());

		await actingFor.refundSubjectGeneration(second.bucketId);
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(true);
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(false);

		// Another X user behind the same service is untouched.
		expect((await actingFor.chargeSubjectGeneration(`x:${Date.now()}2`)).ok).toBe(true);
	});

	it('answers 429 subject_quota_exceeded with Retry-After', () => {
		const out = res();
		actingFor.subjectQuotaExceeded(out, { subject: 'x:5', limit: 10, retryAfter: 120 });
		expect(out.statusCode).toBe(429);
		expect(out.headers['retry-after']).toBe('120');
		expect(out.body).toMatchObject({ error: 'subject_quota_exceeded', subject: 'x:5', limit: 10, retry_after: 120 });
		expect(Date.parse(out.body.resets_at)).toBeGreaterThan(Date.now());
	});

	it('hands the charge back when the request then delivers nothing (refundUnlessServed)', async () => {
		process.env.FORGE_X_SUBJECT_DAILY = '1';
		const subject = `x:${Date.now()}3`;
		const charged = await actingFor.chargeSubjectGeneration(subject);
		const out = res();
		refundUnlessServed(out, () => actingFor.refundSubjectGeneration(charged.bucketId));
		out.statusCode = 503;
		out.end(JSON.stringify({ error: 'provider_down' }));
		await new Promise((r) => setTimeout(r, 0));
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(true);
	});

	it('keeps the charge when the request was served', async () => {
		process.env.FORGE_X_SUBJECT_DAILY = '1';
		const subject = `x:${Date.now()}4`;
		const charged = await actingFor.chargeSubjectGeneration(subject);
		const out = res();
		refundUnlessServed(out, () => actingFor.refundSubjectGeneration(charged.bucketId));
		out.end(JSON.stringify({ job_id: 'j' }));
		await new Promise((r) => setTimeout(r, 0));
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(false);
	});

	it('refunds through the charge ledger when the job fails on a later poll', async () => {
		process.env.FORGE_X_SUBJECT_DAILY = '1';
		const subject = `x:${Date.now()}5`;
		const charged = await actingFor.chargeSubjectGeneration(subject);
		const out = res();
		ledger.noteGenerationCharge(out, { subject: charged.bucketId });
		ledger.bindChargeToJob(out, 200, { job_id: `job-${subject}`, status: 'queued' });
		await ledger.settleChargeWrites(out);
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(false);

		expect(await ledger.refundFailedGeneration(`job-${subject}`, 'lane failed')).toBe(1);
		expect((await actingFor.chargeSubjectGeneration(subject)).ok).toBe(true);
		// Exactly once: a second terminal poll refunds nothing.
		expect(await ledger.refundFailedGeneration(`job-${subject}`, 'lane failed')).toBe(0);
	});
});
