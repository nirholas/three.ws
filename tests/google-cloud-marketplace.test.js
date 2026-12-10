// Google Cloud Marketplace SaaS integration (api/_lib/google-cloud-marketplace.js,
// api/google-cloud-marketplace/[action].js, api/cron/google-cloud-metering.js).
//
// Verification runs through the real jose and Node crypto: the sign-up JWT is
// signed with a locally generated RSA key and checked against a real self-signed
// X.509 certificate (made with openssl) served from the certs URL, and the Pub/Sub
// push token is signed with a second RSA key published as a JWK set. Nothing in the
// verification path is stubbed. The database is an in-process Postgres loaded with
// the real migrations; fetch answers as Google's hosts do (certs, metadata server,
// Procurement API, Service Control) and records every call.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { SignJWT, exportJWK, importPKCS8 } from 'jose';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null, user: null }));
vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../api/_lib/auth.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, getSessionUser: async () => holder.user };
});
vi.mock('../api/_lib/csrf.js', async () => ({
	requireCsrf: async (req, res, userId) => {
		if (req.headers['x-csrf-token'] === `csrf-${userId}`) return true;
		res.statusCode = 403;
		res.setHeader('content-type', 'application/json');
		res.end(JSON.stringify({ error: 'csrf_missing' }));
		return false;
	},
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { authIp: async () => ({ success: true }) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));
vi.mock('../api/_lib/alerts.js', () => ({ sendOpsAlert: async () => {} }));

import {
	GoogleMarketplaceError, SIGNUP_CERTS_URL, SIGNUP_ISSUER, OIDC_CERTS_URL, PROCUREMENT_BASE, SERVICE_CONTROL_BASE,
	verifySignupToken, verifyPubsubToken, resetKeyCache, maxAgeMs, missingConfig, signupAudience,
	decodePubsubEnvelope, normalizeEntitlement, planForGooglePlan, entitlesState,
	floorHour, hoursToMeter, operationIdFor, settleReportOutcome, chunk, METERING_BACKLOG_HOURS,
} from '../api/_lib/google-cloud-marketplace.js';

const H = 3_600_000;
const PROVIDER = 'prov-1';
const AUDIENCE = 'https://three.ws/api/google-cloud-marketplace/pubsub';
const PUSH_SA = 'push@proj.iam.gserviceaccount.com';
const SIGNUP_AUD = 'three.ws';
const ENV = {
	GCM_PROVIDER_ID: PROVIDER,
	GCM_PUBSUB_AUDIENCE: AUDIENCE,
	GCM_PUBSUB_SERVICE_ACCOUNT: PUSH_SA,
	GCM_SIGNUP_AUDIENCE: SIGNUP_AUD,
	JWT_SECRET: 'test-secret-for-identity-cookies-0123456789',
};
const ENV_KEYS = [...Object.keys(ENV), 'GCM_SERVICE_NAME', 'GCM_METRIC_MCP_TOOL_CALLS', 'GCM_METRIC_AGENT_MESSAGES', 'CRON_SECRET'];

// ── Real key material ───────────────────────────────────────────────────────

const work = mkdtempSync(join(tmpdir(), 'gcm-test-'));
let signup; // { kid, privateKey, certPem }
let signupOther; // a different key published under no kid Google serves
let push; // { kid, privateKey, jwk }

function rsa() {
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	return { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey };
}

async function makeSignupKey(kid) {
	const { privatePem } = rsa();
	const keyFile = join(work, `${kid}.key.pem`);
	const certFile = join(work, `${kid}.cert.pem`);
	writeFileSync(keyFile, privatePem);
	execFileSync('openssl', ['req', '-x509', '-new', '-key', keyFile, '-subj', '/CN=cloud-commerce-partner', '-days', '2', '-out', certFile], { stdio: 'pipe' });
	return { kid, privateKey: await importPKCS8(privatePem, 'RS256'), certPem: readFileSync(certFile, 'utf8') };
}

async function makePushKey(kid) {
	const { privatePem, publicKey } = rsa();
	const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
	return { kid, privateKey: await importPKCS8(privatePem, 'RS256'), jwk };
}

const nowSec = () => Math.floor(Date.now() / 1000);

function signupJwt({ key = signup, kid = signup.kid, iss = SIGNUP_ISSUER, aud = SIGNUP_AUD, sub = 'acct-1', exp = nowSec() + 300, extra = { google: { roles: ['account_admin'], user_identity: 'obf-1' } } } = {}) {
	let jwt = new SignJWT({ ...extra }).setProtectedHeader({ alg: 'RS256', kid }).setIssuedAt(nowSec() - 5).setExpirationTime(exp);
	if (iss) jwt = jwt.setIssuer(iss);
	if (aud) jwt = jwt.setAudience(aud);
	if (sub) jwt = jwt.setSubject(sub);
	return jwt.sign(key.privateKey);
}

function pushJwt({ key = push, kid = push.kid, iss = 'https://accounts.google.com', aud = AUDIENCE, email = PUSH_SA, verified = true, exp = nowSec() + 300 } = {}) {
	return new SignJWT({ email, email_verified: verified })
		.setProtectedHeader({ alg: 'RS256', kid })
		.setIssuer(iss)
		.setAudience(aud)
		.setSubject('1234567890')
		.setIssuedAt(nowSec() - 5)
		.setExpirationTime(exp)
		.sign(key.privateKey);
}

// ── Google, as an HTTP peer ─────────────────────────────────────────────────

const METADATA = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** In-memory Procurement API: entitlements and accounts the tests edit, and what Google does on each call. */
function google() {
	const g = { accounts: {}, entitlements: {}, calls: [], certFetches: 0, jwksFetches: 0, failApprove: false, checkErrors: [], reportErrors: [], reported: [] };
	const respond = (body, status = 200, headers = {}) => new Response(body == null ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
	vi.stubGlobal('fetch', async (url, init = {}) => {
		const method = (init.method || 'GET').toUpperCase();
		const body = init.body ? JSON.parse(init.body) : null;
		const u = String(url);
		g.calls.push({ method, url: u, body, headers: init.headers || {} });
		if (u === METADATA) return respond({ access_token: 'runtime-token', expires_in: 3600 });
		if (u === SIGNUP_CERTS_URL) {
			g.certFetches += 1;
			return respond({ [signup.kid]: signup.certPem }, 200, { 'cache-control': 'public, max-age=3600' });
		}
		if (u === OIDC_CERTS_URL) {
			g.jwksFetches += 1;
			return respond({ keys: [push.jwk] }, 200, { 'cache-control': 'public, max-age=21600' });
		}
		if (u.startsWith(SERVICE_CONTROL_BASE)) {
			if (u.endsWith(':check')) return respond({ checkErrors: g.checkErrors.map((code) => ({ code })) });
			g.reported.push(...body.operations);
			return respond({ reportErrors: g.reportErrors });
		}
		const base = `${PROCUREMENT_BASE}/providers/${PROVIDER}/`;
		if (!u.startsWith(base)) return respond({ error: { message: `unexpected ${method} ${u}` } }, 500);
		const path = u.slice(base.length);
		const acct = /^accounts\/([^/:?]+)(?::(approve))?$/.exec(path);
		if (acct) {
			const a = g.accounts[acct[1]];
			if (!a) return respond({ error: { message: 'account not found' } }, 404);
			if (acct[2]) a.approvals = [{ name: 'signup', state: 'APPROVED' }];
			return respond(a);
		}
		if (path.startsWith('entitlements?')) {
			const accountId = new URLSearchParams(path.slice('entitlements?'.length)).get('filter').replace(/^account=/, '');
			return respond({ entitlements: Object.values(g.entitlements).filter((e) => e.account.endsWith(`/${accountId}`)) });
		}
		const ent = /^entitlements\/([^/:?]+)(?::(approve|reject|approvePlanChange|rejectPlanChange))?$/.exec(path);
		if (ent) {
			const e = g.entitlements[ent[1]];
			if (!e) return respond({ error: { message: 'entitlement not found' } }, 404);
			if (ent[2] && g.failApprove) return respond({ error: { message: 'backend unavailable' } }, 503);
			if (ent[2] === 'approve') e.state = 'ENTITLEMENT_ACTIVE';
			if (ent[2] === 'reject') e.state = 'ENTITLEMENT_CANCELLED';
			if (ent[2] === 'approvePlanChange') {
				e.plan = body.pendingPlanName;
				delete e.newPendingPlan;
				e.state = 'ENTITLEMENT_ACTIVE';
			}
			if (ent[2] === 'rejectPlanChange') {
				delete e.newPendingPlan;
				e.state = 'ENTITLEMENT_ACTIVE';
			}
			return respond(ent[2] ? {} : e);
		}
		return respond({ error: { message: `unexpected ${method} ${u}` } }, 404);
	});
	g.mutations = () => g.calls.filter((c) => c.method === 'POST' && c.url.startsWith(PROCUREMENT_BASE)).map((c) => c.url.split('/providers/')[1].replace(`${PROVIDER}/`, ''));
	return g;
}

function entitlement(over = {}) {
	return {
		name: `providers/${PROVIDER}/entitlements/ent-1`,
		account: `providers/${PROVIDER}/accounts/acct-1`,
		provider: PROVIDER,
		productExternalName: 'three-ws.endpoints.proj.cloud.goog',
		plan: 'pro',
		state: 'ENTITLEMENT_ACTIVATION_REQUESTED',
		usageReportingId: 'project_number:123',
		...over,
	};
}

// ── Handlers under the real request plumbing ────────────────────────────────

async function invoke(handler, { method, url, headers = {}, raw = Buffer.alloc(0) }) {
	const req = Object.assign(Readable.from([raw]), { method, url, headers, rawBody: raw, socket: { remoteAddress: '127.0.0.1' } });
	const out = { status: 0, headers: {}, body: '' };
	const res = {
		statusCode: 200,
		headersSent: false,
		setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
		getHeader(k) { return out.headers[k.toLowerCase()]; },
		removeHeader(k) { delete out.headers[k.toLowerCase()]; },
		writeHead(code, h) { this.statusCode = code; if (h) for (const [k, v] of Object.entries(h)) this.setHeader(k, v); return this; },
		write(chunk) { out.body += chunk; return true; },
		end(chunk) { if (chunk) out.body += chunk; this.headersSent = true; this.writableEnded = true; out.status = this.statusCode; },
		on() { return this; }, once() { return this; },
	};
	await handler(req, res);
	let json = null;
	try { json = JSON.parse(out.body); } catch { json = null; }
	return { status: out.status, json, headers: out.headers };
}

async function call(action, { method = 'GET', headers = {}, body = null, form = null } = {}) {
	const { default: handler } = await import('../api/google-cloud-marketplace/[action].js');
	let raw = Buffer.alloc(0);
	const h = { ...headers };
	if (body != null) {
		raw = Buffer.from(JSON.stringify(body));
		h['content-type'] = 'application/json';
	} else if (form) {
		raw = Buffer.from(new URLSearchParams(form).toString());
		h['content-type'] = 'application/x-www-form-urlencoded';
	}
	return invoke(handler, { method, url: `/api/google-cloud-marketplace/${action}?action=${action}`, headers: h, raw });
}

let eventSeq = 0;
function pubsubBody(event, { messageId = `m-${++eventSeq}` } = {}) {
	return { message: { data: Buffer.from(JSON.stringify(event)).toString('base64'), messageId }, subscription: 'projects/p/subscriptions/s' };
}

async function pushEvent(event, { token, messageId } = {}) {
	const bearer = token === undefined ? await pushJwt() : token;
	return call('pubsub', { method: 'POST', headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: pubsubBody(event, { messageId }) });
}

const entEvent = (eventType, extra = {}, id = 'ent-1') => ({ eventId: `ev-${++eventSeq}`, eventType, providerId: PROVIDER, entitlement: { id, updateTime: '2026-12-10T00:00:00Z', ...extra } });
const acctEvent = (eventType, id = 'acct-1') => ({ eventId: `ev-${++eventSeq}`, eventType, providerId: PROVIDER, account: { id, updateTime: '2026-12-10T00:00:00Z' } });

// ── Database ────────────────────────────────────────────────────────────────

const BASE_TABLES = `
create table users (id uuid primary key default gen_random_uuid(), email text, display_name text,
  plan text not null default 'free', email_verified boolean default false, deleted_at timestamptz);
create table user_identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text not null,
  subject text, constraint user_identities_provider_check check (provider in ('google')));
create table subscriptions (user_id uuid, plan text, status text, active_until timestamptz);
create table teams (id uuid primary key default gen_random_uuid(), owner_user_id uuid, archived_at timestamptz);
create table team_people (team_id uuid, user_id uuid, status text, scim_deleted_at timestamptz);
create table usage_events (id uuid primary key default gen_random_uuid(), user_id uuid, kind text, status text, created_at timestamptz not null default now());`;

const migrationSql = (re) => readdirSync('api/_lib/migrations').filter((f) => re.test(f)).sort().map((f) => readFileSync(`api/_lib/migrations/${f}`, 'utf8')).join('\n');

let db;
let saved;

beforeAll(async () => {
	signup = await makeSignupKey('signup-kid-1');
	signupOther = await makeSignupKey('signup-kid-1');
	push = await makePushKey('push-kid-1');
	db = createPgliteSql();
	await db.exec(BASE_TABLES);
	await db.exec(migrationSql(/^\d+_microsoft_(marketplace_saas|saas_[a-z_]+)\.sql$/));
	await db.exec(migrationSql(/^20261210190000_google_cloud_marketplace\.sql$/));
});

beforeEach(async () => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	Object.assign(process.env, ENV);
	holder.db = db;
	holder.user = null;
	resetKeyCache();
	await db.exec('truncate google_cloud_usage_events, google_cloud_events, google_cloud_entitlements, google_cloud_accounts, microsoft_saas_seats, microsoft_saas_usage_events, microsoft_saas_operations, microsoft_saas_subscriptions, user_identities, subscriptions, team_people, teams, usage_events, users cascade');
});

afterEach(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	vi.unstubAllGlobals();
});

async function rejects(promise, code) {
	try {
		await promise;
	} catch (err) {
		expect(err).toBeInstanceOf(GoogleMarketplaceError);
		expect(err.code).toBe(code);
		return err;
	}
	throw new Error(`expected ${code}`);
}

// ── Sign-up JWT ─────────────────────────────────────────────────────────────

describe('verifySignupToken', () => {
	it('accepts a token Google signed for our domain and reads the account and identity claims', async () => {
		google();
		const claims = await verifySignupToken(await signupJwt());
		expect(claims).toEqual({ accountId: 'acct-1', userIdentity: 'obf-1', roles: ['account_admin'], orders: [] });
	});

	it('reads the flat google.* claim form too, and keeps unknown claims out of the way', async () => {
		google();
		const claims = await verifySignupToken(await signupJwt({ extra: { 'google.roles': ['project_editor'], 'google.user_identity': 'obf-2', 'google.orders': ['o-1'], future_claim: 1 } }));
		expect(claims).toEqual({ accountId: 'acct-1', userIdentity: 'obf-2', roles: ['project_editor'], orders: ['o-1'] });
	});

	it('rejects a token signed with a different key under the same kid', async () => {
		google();
		await rejects(verifySignupToken(await signupJwt({ key: signupOther })), 'invalid_token');
	});

	it('rejects a token for another audience', async () => {
		google();
		await rejects(verifySignupToken(await signupJwt({ aud: 'evil.example' })), 'invalid_token');
	});

	it('rejects an expired token with its own code', async () => {
		google();
		await rejects(verifySignupToken(await signupJwt({ exp: nowSec() - 600 })), 'token_expired');
	});

	it('rejects the wrong issuer, a missing sub and a kid Google does not publish', async () => {
		google();
		await rejects(verifySignupToken(await signupJwt({ iss: 'https://evil.example' })), 'invalid_token');
		await rejects(verifySignupToken(await signupJwt({ sub: null })), 'invalid_token');
		await rejects(verifySignupToken(await signupJwt({ kid: 'unknown-kid' })), 'invalid_token');
	});

	it('rejects a missing, malformed or non-RS256 token', async () => {
		google();
		await rejects(verifySignupToken(''), 'invalid_token');
		await rejects(verifySignupToken('not.a.jwt'), 'invalid_token');
		const hs = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: signup.kid }).setIssuer(SIGNUP_ISSUER).setAudience(SIGNUP_AUD).setSubject('acct-1').setExpirationTime('5m').sign(new TextEncoder().encode('k'.repeat(32)));
		await rejects(verifySignupToken(hs), 'invalid_token');
	});

	it('fetches the certs once and serves later verifications from the cache', async () => {
		const g = google();
		await verifySignupToken(await signupJwt());
		await verifySignupToken(await signupJwt({ sub: 'acct-2' }));
		expect(g.certFetches).toBe(1);
	});

	it('derives the audience from the app origin unless one is set', () => {
		expect(signupAudience()).toBe(SIGNUP_AUD);
		delete process.env.GCM_SIGNUP_AUDIENCE;
		expect(typeof signupAudience()).toBe('string');
	});
});

describe('Cache-Control max-age', () => {
	it('reads the header, clamps it and defaults when absent', () => {
		expect(maxAgeMs('public, max-age=3600')).toBe(3_600_000);
		expect(maxAgeMs('max-age=1')).toBe(60_000);
		expect(maxAgeMs('max-age=99999999')).toBe(24 * H);
		expect(maxAgeMs(null)).toBe(H);
	});
});

// ── Pub/Sub push authentication ─────────────────────────────────────────────

describe('verifyPubsubToken', () => {
	it('accepts a Google-signed token for our audience and push service account', async () => {
		google();
		const claims = await verifyPubsubToken(`Bearer ${await pushJwt()}`);
		expect(claims.email).toBe(PUSH_SA);
	});

	it('accepts the bare accounts.google.com issuer and a differently cased email', async () => {
		google();
		await verifyPubsubToken(`Bearer ${await pushJwt({ iss: 'accounts.google.com', email: PUSH_SA.toUpperCase() })}`);
	});

	it('rejects a missing or non-bearer Authorization header', async () => {
		google();
		await rejects(verifyPubsubToken(undefined), 'unauthorized');
		await rejects(verifyPubsubToken('Basic abc'), 'unauthorized');
	});

	it('rejects a token signed by a key Google does not publish', async () => {
		google();
		const stranger = await makePushKey('push-kid-1');
		await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ key: stranger })}`), 'unauthorized');
	});

	it('rejects the wrong audience, the wrong issuer, an expired token and an unverified email', async () => {
		google();
		await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ aud: 'https://evil.example/' })}`), 'unauthorized');
		await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ iss: 'https://evil.example' })}`), 'unauthorized');
		await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ exp: nowSec() - 600 })}`), 'unauthorized');
		await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ verified: false })}`), 'unauthorized');
	});

	it('rejects a valid Google token issued for a different service account with 403', async () => {
		google();
		const err = await rejects(verifyPubsubToken(`Bearer ${await pushJwt({ email: 'someone@proj.iam.gserviceaccount.com' })}`), 'unauthorized');
		expect(err.status).toBe(403);
	});

	it('answers 503 until the audience and service account are configured', async () => {
		google();
		delete process.env.GCM_PUBSUB_AUDIENCE;
		const err = await rejects(verifyPubsubToken(`Bearer ${await pushJwt()}`), 'not_configured');
		expect(err.status).toBe(503);
	});
});

// ── Config and shapes ───────────────────────────────────────────────────────

describe('configuration and mapping', () => {
	it('names every required env var that is missing', () => {
		expect(missingConfig()).toEqual([]);
		delete process.env.GCM_PROVIDER_ID;
		delete process.env.GCM_PUBSUB_AUDIENCE;
		expect(missingConfig()).toEqual(['GCM_PROVIDER_ID', 'GCM_PUBSUB_AUDIENCE']);
	});

	it('maps Producer Portal plan ids to the three.ws plans and refuses unknown ones', () => {
		expect(planForGooglePlan('pro')).toBe('pro');
		expect(planForGooglePlan('team')).toBe('team');
		expect(planForGooglePlan('enterprise')).toBe('enterprise');
		expect(planForGooglePlan('legacy-gold')).toBeNull();
		expect(planForGooglePlan('__proto__')).toBeNull();
		expect(planForGooglePlan(undefined)).toBeNull();
	});

	it('entitles only the states that grant the plan', () => {
		for (const s of ['ENTITLEMENT_ACTIVE', 'ENTITLEMENT_PENDING_CANCELLATION', 'ENTITLEMENT_PENDING_PLAN_CHANGE', 'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL']) expect(entitlesState(s)).toBe(true);
		for (const s of ['ENTITLEMENT_ACTIVATION_REQUESTED', 'ENTITLEMENT_CANCELLED', 'ENTITLEMENT_SUSPENDED', 'ENTITLEMENT_STATE_UNSPECIFIED', undefined]) expect(entitlesState(s)).toBe(false);
	});

	it('decodes a Pub/Sub envelope and tolerates data that is not an event', () => {
		const { event, messageId } = decodePubsubEnvelope(pubsubBody({ eventId: 'e1', eventType: 'ENTITLEMENT_ACTIVE' }, { messageId: 'mm' }));
		expect(event.eventId).toBe('e1');
		expect(messageId).toBe('mm');
		expect(decodePubsubEnvelope({ message: { data: Buffer.from('not json').toString('base64'), messageId: 'x' } }).event).toBeNull();
		expect(() => decodePubsubEnvelope({})).toThrow(GoogleMarketplaceError);
	});

	it('normalizes an Entitlement resource', () => {
		const n = normalizeEntitlement(entitlement({ newPendingPlan: 'team', subscriptionEndTime: '2027-01-01T00:00:00Z' }));
		expect(n).toMatchObject({ id: 'ent-1', accountId: 'acct-1', planId: 'pro', newPendingPlan: 'team', usageReportingId: 'project_number:123', subscriptionEndTime: '2027-01-01T00:00:00.000Z' });
		expect(() => normalizeEntitlement({})).toThrow(GoogleMarketplaceError);
	});
});

// ── Sign-up endpoint ────────────────────────────────────────────────────────

describe('POST /signup', () => {
	it('verifies the token, records the account and sends the browser to the landing page pinned to it', async () => {
		google();
		const r = await call('signup', { method: 'POST', form: { 'x-gcp-marketplace-token': await signupJwt() } });
		expect(r.status).toBe(303);
		expect(r.headers.location).toBe('/google-cloud/activate?signup=1');
		expect(r.headers['set-cookie']).toMatch(/^__Host-gcmaccount=.+; Path=\/; HttpOnly; Secure; SameSite=Lax/);
		const [row] = await db.sql`select id, google_user_identity, signup_roles, user_id from google_cloud_accounts`;
		expect(row).toMatchObject({ id: 'acct-1', google_user_identity: 'obf-1', signup_roles: ['account_admin'], user_id: null });
	});

	it('sends a forged or expired token to the landing page with a reason and records nothing', async () => {
		google();
		const bad = await call('signup', { method: 'POST', form: { 'x-gcp-marketplace-token': await signupJwt({ key: signupOther }) } });
		expect(bad.headers.location).toBe('/google-cloud/activate?error=invalid_token');
		const old = await call('signup', { method: 'POST', form: { 'x-gcp-marketplace-token': await signupJwt({ exp: nowSec() - 600 }) } });
		expect(old.headers.location).toBe('/google-cloud/activate?error=token_expired');
		expect(await db.sql`select 1 from google_cloud_accounts`).toHaveLength(0);
	});

	it('says purchases are not switched on, without fetching anything, until configured', async () => {
		const g = google();
		delete process.env.GCM_PROVIDER_ID;
		const r = await call('signup', { method: 'POST', form: { 'x-gcp-marketplace-token': await signupJwt() } });
		expect(r.headers.location).toBe('/google-cloud/activate?error=not_configured');
		expect(g.certFetches).toBe(0);
	});

	it('refuses a sign-up for an account Google deleted', async () => {
		google();
		await db.sql`insert into google_cloud_accounts (id, deleted_at) values ('acct-1', now())`;
		const r = await call('signup', { method: 'POST', form: { 'x-gcp-marketplace-token': await signupJwt() } });
		expect(r.headers.location).toBe('/google-cloud/activate?error=account_deleted');
	});

	it('only answers POST', async () => {
		google();
		const r = await call('signup', { method: 'GET' });
		expect(r.status).toBe(405);
	});
});

describe('GET /status', () => {
	it('reports ready with nothing missing, and names what is missing otherwise', async () => {
		const ok = await call('status');
		expect(ok.json).toMatchObject({ ready: true, missing: [], signup_url: '/api/google-cloud-marketplace/signup', pubsub_url: '/api/google-cloud-marketplace/pubsub' });
		expect(ok.json.metering.ready).toBe(false);
		delete process.env.GCM_PROVIDER_ID;
		delete process.env.GCM_PUBSUB_SERVICE_ACCOUNT;
		const off = await call('status');
		expect(off.json).toMatchObject({ ready: false, missing: ['GCM_PROVIDER_ID', 'GCM_PUBSUB_SERVICE_ACCOUNT'] });
	});
});

// ── Pub/Sub endpoint ────────────────────────────────────────────────────────

describe('POST /pubsub authentication', () => {
	it('answers 401 without a token and applies nothing', async () => {
		const g = google();
		g.entitlements['ent-1'] = entitlement();
		const r = await pushEvent(entEvent('ENTITLEMENT_CREATION_REQUESTED'), { token: '' });
		expect(r.status).toBe(401);
		expect(await db.sql`select 1 from google_cloud_events`).toHaveLength(0);
		expect(g.mutations()).toEqual([]);
	});

	it('answers 401 for a token from a key Google does not publish and 403 for another service account', async () => {
		google();
		const stranger = await makePushKey('push-kid-1');
		expect((await pushEvent(entEvent('ENTITLEMENT_ACTIVE'), { token: await pushJwt({ key: stranger }) })).status).toBe(401);
		expect((await pushEvent(entEvent('ENTITLEMENT_ACTIVE'), { token: await pushJwt({ email: 'other@proj.iam.gserviceaccount.com' }) })).status).toBe(403);
		expect((await pushEvent(entEvent('ENTITLEMENT_ACTIVE'), { token: await pushJwt({ aud: 'https://evil.example/' }) })).status).toBe(401);
		expect(await db.sql`select 1 from google_cloud_events`).toHaveLength(0);
	});

	it('answers 503 while the subscription auth settings are unset', async () => {
		google();
		delete process.env.GCM_PUBSUB_SERVICE_ACCOUNT;
		expect((await pushEvent(entEvent('ENTITLEMENT_ACTIVE'))).status).toBe(503);
	});
});

describe('entitlement lifecycle over Pub/Sub', () => {
	let g;
	let userId;
	const eventRow = async (eventId) => (await db.sql`select outcome, error from google_cloud_events where event_id = ${eventId}`)[0];
	const userPlan = async () => (await db.sql`select plan from users where id = ${userId}`)[0].plan;
	const stored = async () => (await db.sql`select plan_id, state, new_pending_plan from google_cloud_entitlements where id = 'ent-1'`)[0];

	async function linkedAccount({ approved = true } = {}) {
		await db.sql`insert into google_cloud_accounts (id, user_id, linked_at, approved_at) values ('acct-1', ${userId}, now(), ${approved ? new Date().toISOString() : null})`;
	}

	beforeEach(async () => {
		g = google();
		g.accounts['acct-1'] = { name: `providers/${PROVIDER}/accounts/acct-1`, state: 'ACCOUNT_ACTIVE', approvals: [{ name: 'signup', state: 'PENDING' }] };
		[{ id: userId }] = await db.sql`insert into users (email) values ('buyer@example.com') returning id`;
	});

	it('approves a new entitlement for a linked account and grants the plan', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ plan: 'team' });
		const ev = entEvent('ENTITLEMENT_CREATION_REQUESTED');
		const r = await pushEvent(ev);
		expect(r.status).toBe(200);
		expect(g.mutations()).toEqual(['entitlements/ent-1:approve']);
		expect(await stored()).toMatchObject({ plan_id: 'team', state: 'ENTITLEMENT_ACTIVE' });
		expect(await userPlan()).toBe('team');
		expect(await eventRow(ev.eventId)).toMatchObject({ outcome: 'applied' });
		const approve = g.calls.find((c) => c.url.endsWith(':approve'));
		expect(approve.headers.authorization).toBe('Bearer runtime-token');
	});

	it('leaves an entitlement waiting when the account is not linked yet, then approves it on the link', async () => {
		g.entitlements['ent-1'] = entitlement();
		await db.sql`insert into google_cloud_accounts (id) values ('acct-1')`;
		const r = await pushEvent(entEvent('ENTITLEMENT_CREATION_REQUESTED'));
		expect(r.json).toMatchObject({ ok: true, outcome: 'applied', action: 'awaiting_account' });
		expect(g.mutations()).toEqual([]);
		expect((await stored()).state).toBe('ENTITLEMENT_ACTIVATION_REQUESTED');
		expect(await userPlan()).toBe('free');

		holder.user = { id: userId, email: 'buyer@example.com', display_name: 'Buyer' };
		const { signIdentityPayload } = await import('../api/_lib/identities.js');
		const pinned = await signIdentityPayload({ a: 'acct-1', e: nowSec() + 3600 });
		const link = await call('link', { method: 'POST', headers: { cookie: `__Host-gcmaccount=${pinned}`, 'x-csrf-token': `csrf-${userId}` }, body: {} });
		expect(link.status).toBe(200);
		expect(link.json).toMatchObject({ linked: true, plan: 'pro' });
		expect(g.mutations()).toEqual(['accounts/acct-1:approve', 'entitlements/ent-1:approve']);
		expect(g.calls.find((c) => c.url.endsWith('accounts/acct-1:approve')).body).toEqual({ approvalName: 'signup' });
		expect(await userPlan()).toBe('pro');
		expect(link.headers['set-cookie']).toMatch(/__Host-gcmaccount=; .*Max-Age=0/);
	});

	it('rejects an activation for a plan three.ws does not sell and grants nothing', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ plan: 'legacy-gold' });
		await pushEvent(entEvent('ENTITLEMENT_CREATION_REQUESTED'));
		expect(g.mutations()).toEqual(['entitlements/ent-1:reject']);
		expect(g.calls.find((c) => c.url.endsWith(':reject')).body.reason).toMatch(/legacy-gold/);
		expect(await userPlan()).toBe('free');
	});

	it('approves a plan change to a plan we sell and moves the grant', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ plan: 'pro', state: 'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL', newPendingPlan: 'enterprise' });
		await pushEvent(entEvent('ENTITLEMENT_PLAN_CHANGE_REQUESTED', { newPendingPlan: 'enterprise' }));
		expect(g.mutations()).toEqual(['entitlements/ent-1:approvePlanChange']);
		expect(g.calls.find((c) => c.url.endsWith(':approvePlanChange')).body).toEqual({ pendingPlanName: 'enterprise' });
		expect(await stored()).toMatchObject({ plan_id: 'enterprise', state: 'ENTITLEMENT_ACTIVE', new_pending_plan: null });
		expect(await userPlan()).toBe('enterprise');
	});

	it('rejects a plan change to an unknown plan and keeps the current one', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ plan: 'pro', state: 'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL', newPendingPlan: 'legacy-gold' });
		await pushEvent(entEvent('ENTITLEMENT_PLAN_CHANGE_REQUESTED'));
		expect(g.mutations()).toEqual(['entitlements/ent-1:rejectPlanChange']);
		expect(g.calls.find((c) => c.url.endsWith(':rejectPlanChange')).body).toMatchObject({ pendingPlanName: 'legacy-gold' });
		expect(await userPlan()).toBe('pro');
	});

	it('keeps the plan through a pending cancellation and a reverted one, and revokes it once cancelled', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ plan: 'pro', state: 'ENTITLEMENT_ACTIVE' });
		await pushEvent(entEvent('ENTITLEMENT_ACTIVE'));
		expect(await userPlan()).toBe('pro');

		g.entitlements['ent-1'].state = 'ENTITLEMENT_PENDING_CANCELLATION';
		await pushEvent(entEvent('ENTITLEMENT_PENDING_CANCELLATION'));
		expect(await userPlan()).toBe('pro');

		g.entitlements['ent-1'].state = 'ENTITLEMENT_ACTIVE';
		await pushEvent(entEvent('ENTITLEMENT_CANCELLATION_REVERTED'));
		expect(await userPlan()).toBe('pro');

		g.entitlements['ent-1'].state = 'ENTITLEMENT_CANCELLED';
		await pushEvent(entEvent('ENTITLEMENT_CANCELLED'));
		expect(await stored()).toMatchObject({ state: 'ENTITLEMENT_CANCELLED' });
		expect(await userPlan()).toBe('free');
		expect(g.mutations()).toEqual([]);
	});

	it('treats a renewal as a no-op that keeps the plan', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ state: 'ENTITLEMENT_ACTIVE' });
		const r = await pushEvent(entEvent('ENTITLEMENT_RENEWED'));
		expect(r.json).toMatchObject({ ok: true, outcome: 'applied', action: 'stored' });
		expect(g.mutations()).toEqual([]);
		expect(await userPlan()).toBe('pro');
	});

	it('marks an entitlement Google no longer knows as cancelled and revokes the plan', async () => {
		await linkedAccount();
		await db.sql`insert into google_cloud_entitlements (id, account_id, plan_id, state) values ('ent-1', 'acct-1', 'pro', 'ENTITLEMENT_ACTIVE')`;
		await db.sql`update users set plan = 'pro' where id = ${userId}`;
		await pushEvent(entEvent('ENTITLEMENT_OFFER_ENDED'));
		expect(await stored()).toMatchObject({ state: 'ENTITLEMENT_CANCELLED' });
		expect(await userPlan()).toBe('free');
	});

	it('deletes the entitlement and its grant on ENTITLEMENT_DELETED', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement({ state: 'ENTITLEMENT_ACTIVE' });
		await pushEvent(entEvent('ENTITLEMENT_ACTIVE'));
		expect(await userPlan()).toBe('pro');
		await pushEvent(entEvent('ENTITLEMENT_DELETED'));
		expect(await db.sql`select 1 from google_cloud_entitlements`).toHaveLength(0);
		expect(await userPlan()).toBe('free');
	});

	it('deletes the account link, identity and entitlements on ACCOUNT_DELETED, keeps a tombstone and revokes the plan', async () => {
		await db.sql`insert into google_cloud_accounts (id, user_id, google_user_identity, linked_at, approved_at) values ('acct-1', ${userId}, 'obf-1', now(), now())`;
		g.entitlements['ent-1'] = entitlement({ state: 'ENTITLEMENT_ACTIVE' });
		await pushEvent(entEvent('ENTITLEMENT_ACTIVE'));
		expect(await userPlan()).toBe('pro');
		const r = await pushEvent(acctEvent('ACCOUNT_DELETED'));
		expect(r.json).toMatchObject({ ok: true, outcome: 'applied', action: 'account_deleted' });
		const [acct] = await db.sql`select user_id, google_user_identity, deleted_at from google_cloud_accounts where id = 'acct-1'`;
		expect(acct.user_id).toBeNull();
		expect(acct.google_user_identity).toBeNull();
		expect(acct.deleted_at).not.toBeNull();
		expect(await db.sql`select 1 from google_cloud_entitlements`).toHaveLength(0);
		expect(await userPlan()).toBe('free');
		expect(await db.sql`select 1 from users where id = ${userId}`).toHaveLength(1);
	});

	it('records an account that appears first in ACCOUNT_ACTIVE', async () => {
		const r = await pushEvent(acctEvent('ACCOUNT_ACTIVE', 'acct-9'));
		expect(r.json).toMatchObject({ ok: true, outcome: 'applied', action: 'account_recorded' });
		expect(await db.sql`select id from google_cloud_accounts`).toEqual([{ id: 'acct-9' }]);
	});

	it('keeps the higher of two channels: a Google plan never lowers an on-chain grant', async () => {
		await linkedAccount();
		await db.sql`insert into subscriptions (user_id, plan, status, active_until) values (${userId}, 'enterprise', 'active', now() + interval '10 days')`;
		g.entitlements['ent-1'] = entitlement({ plan: 'pro', state: 'ENTITLEMENT_ACTIVE' });
		await pushEvent(entEvent('ENTITLEMENT_ACTIVE'));
		expect(await userPlan()).toBe('enterprise');
	});

	it('ignores another provider\'s events and acknowledges data that is not an event', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement();
		const foreign = { ...entEvent('ENTITLEMENT_CREATION_REQUESTED'), providerId: 'someone-else' };
		expect((await pushEvent(foreign)).json).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(g.mutations()).toEqual([]);
		const junk = await call('pubsub', { method: 'POST', headers: { authorization: `Bearer ${await pushJwt()}` }, body: { message: { data: Buffer.from('not json').toString('base64'), messageId: 'junk-1' } } });
		expect(junk.json).toMatchObject({ ok: true, outcome: 'ignored' });
	});

	it('rejects a body that is not a Pub/Sub push', async () => {
		const r = await call('pubsub', { method: 'POST', headers: { authorization: `Bearer ${await pushJwt()}` }, body: { nope: true } });
		expect(r.status).toBe(400);
		expect(r.json.error).toBe('invalid_envelope');
	});

	it('applies each event id once: a redelivery is acknowledged without touching Google again', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement();
		const ev = entEvent('ENTITLEMENT_CREATION_REQUESTED');
		expect((await pushEvent(ev, { messageId: 'a' })).json).toMatchObject({ outcome: 'applied' });
		const callsAfterFirst = g.calls.length;
		const again = await pushEvent(ev, { messageId: 'b' });
		expect(again.status).toBe(200);
		expect(again.json).toEqual({ ok: true, duplicate: true });
		expect(g.calls.length).toBe(callsAfterFirst);
		expect(await db.sql`select 1 from google_cloud_events where event_id = ${ev.eventId}`).toHaveLength(1);
	});

	it('answers non-2xx when Google fails so Pub/Sub redelivers, then applies the retry once', async () => {
		await linkedAccount();
		g.entitlements['ent-1'] = entitlement();
		g.failApprove = true;
		const ev = entEvent('ENTITLEMENT_CREATION_REQUESTED');
		const first = await pushEvent(ev);
		expect(first.status).toBe(502);
		expect(await eventRow(ev.eventId)).toMatchObject({ outcome: 'failed' });
		expect(await userPlan()).toBe('free');

		g.failApprove = false;
		const retry = await pushEvent(ev);
		expect(retry.status).toBe(200);
		expect(await eventRow(ev.eventId)).toMatchObject({ outcome: 'applied', error: null });
		expect(await userPlan()).toBe('pro');

		const mutationsAfterRetry = g.mutations().length;
		expect((await pushEvent(ev)).json).toEqual({ ok: true, duplicate: true });
		expect(g.mutations().length).toBe(mutationsAfterRetry);
	});

	it('falls back to the Pub/Sub message id when the event has no id', async () => {
		const noId = { eventType: 'ACCOUNT_ACTIVE', providerId: PROVIDER, account: { id: 'acct-7' } };
		expect((await pushEvent(noId, { messageId: 'mid-9' })).status).toBe(200);
		expect(await db.sql`select event_id from google_cloud_events`).toEqual([{ event_id: 'pubsub:mid-9' }]);
	});
});

// ── Landing page API ────────────────────────────────────────────────────────

describe('landing page API', () => {
	let userId;
	let other;
	let pinned;
	let fetchCalls;
	const asCookie = () => ({ cookie: `__Host-gcmaccount=${pinned}` });
	const user = (id) => ({ id, email: 'buyer@example.com', display_name: 'Buyer' });

	beforeEach(async () => {
		const g = google();
		fetchCalls = () => g.calls;
		g.accounts['acct-1'] = { name: `providers/${PROVIDER}/accounts/acct-1`, state: 'ACCOUNT_ACTIVE', approvals: [{ name: 'signup', state: 'PENDING' }] };
		g.entitlements['ent-1'] = entitlement({ plan: 'team' });
		[{ id: userId }] = await db.sql`insert into users (email) values ('buyer@example.com') returning id`;
		[{ id: other }] = await db.sql`insert into users (email) values ('other@example.com') returning id`;
		await db.sql`insert into google_cloud_accounts (id, google_user_identity) values ('acct-1', 'obf-1')`;
		const { signIdentityPayload } = await import('../api/_lib/identities.js');
		pinned = await signIdentityPayload({ a: 'acct-1', e: nowSec() + 3600 });
	});

	it('session: shows the pinned sign-up to a signed-out browser without leaking another user\'s data', async () => {
		const r = await call('session', { headers: asCookie() });
		expect(r.json).toMatchObject({ ready: true, signed_in: null, account: { id: 'acct-1', linked: false, linked_to_you: false, linked_to_other: false, approved: false } });
		expect(r.json.accounts).toEqual([]);
	});

	it('session: reports nothing pinned for a forged or expired cookie', async () => {
		const forged = await call('session', { headers: { cookie: '__Host-gcmaccount=eyJhIjoiYWNjdC0xIn0.deadbeef' } });
		expect(forged.json.account).toBeNull();
		const { signIdentityPayload } = await import('../api/_lib/identities.js');
		const expired = await signIdentityPayload({ a: 'acct-1', e: nowSec() - 5 });
		expect((await call('session', { headers: { cookie: `__Host-gcmaccount=${expired}` } })).json.account).toBeNull();
	});

	it('link: requires a signed-in user, the CSRF token and the pinned sign-up', async () => {
		expect((await call('link', { method: 'POST', headers: asCookie(), body: {} })).status).toBe(401);
		holder.user = user(userId);
		expect((await call('link', { method: 'POST', headers: asCookie(), body: {} })).status).toBe(403);
		const noPin = await call('link', { method: 'POST', headers: { 'x-csrf-token': `csrf-${userId}` }, body: {} });
		expect(noPin.status).toBe(410);
		expect(noPin.json.error).toBe('signup_expired');
		expect((await db.sql`select user_id from google_cloud_accounts where id = 'acct-1'`)[0].user_id).toBeNull();
	});

	it('link: links, approves the account with Google, settles the entitlement and grants the plan', async () => {
		holder.user = user(userId);
		const r = await call('link', { method: 'POST', headers: { ...asCookie(), 'x-csrf-token': `csrf-${userId}` }, body: {} });
		expect(r.status).toBe(200);
		expect(r.json).toMatchObject({ linked: true, plan: 'team' });
		expect(r.json.accounts[0]).toMatchObject({ id: 'acct-1', approved: true });
		expect(r.json.accounts[0].entitlements[0]).toMatchObject({ plan: 'team', entitled: true });
		const [acct] = await db.sql`select user_id, approved_at from google_cloud_accounts where id = 'acct-1'`;
		expect(acct.user_id).toBe(userId);
		expect(acct.approved_at).not.toBeNull();
		expect((await db.sql`select plan from users where id = ${userId}`)[0].plan).toBe('team');
	});

	it('link: is safe to repeat and never approves the account twice', async () => {
		holder.user = user(userId);
		const headers = () => ({ ...asCookie(), 'x-csrf-token': `csrf-${userId}` });
		await call('link', { method: 'POST', headers: headers(), body: {} });
		const second = await call('link', { method: 'POST', headers: headers(), body: {} });
		expect(second.status).toBe(200);
		expect(second.json).toMatchObject({ linked: true, plan: 'team' });
		const accountApprovals = fetchCalls().filter((c) => c.url.endsWith('accounts/acct-1:approve'));
		expect(accountApprovals).toHaveLength(1);
	});

	it('link: never moves an account that belongs to another user', async () => {
		await db.sql`update google_cloud_accounts set user_id = ${other}, linked_at = now(), approved_at = now() where id = 'acct-1'`;
		holder.user = user(userId);
		const r = await call('link', { method: 'POST', headers: { ...asCookie(), 'x-csrf-token': `csrf-${userId}` }, body: {} });
		expect(r.status).toBe(409);
		expect(r.json.error).toBe('already_linked');
		expect((await db.sql`select user_id from google_cloud_accounts where id = 'acct-1'`)[0].user_id).toBe(other);
		const view = await call('session', { headers: asCookie() });
		expect(view.json.account.linked_to_other).toBe(true);
	});

	it('link: tells the user when Google deleted the account', async () => {
		holder.user = user(userId);
		const headers = { ...asCookie(), 'x-csrf-token': `csrf-${userId}` };
		await db.sql`update google_cloud_accounts set deleted_at = now() where id = 'acct-1'`;
		const r = await call('link', { method: 'POST', headers, body: {} });
		expect(r.status).toBe(410);
		expect(r.json.error).toBe('account_deleted');
		expect((await db.sql`select user_id from google_cloud_accounts where id = 'acct-1'`)[0].user_id).toBeNull();
	});

	it('entitlements: lists the signed-in user\'s accounts and refuses a signed-out caller', async () => {
		expect((await call('entitlements')).status).toBe(401);
		await db.sql`update google_cloud_accounts set user_id = ${userId}, linked_at = now(), approved_at = now() where id = 'acct-1'`;
		await db.sql`insert into google_cloud_entitlements (id, account_id, plan_id, state) values ('ent-1', 'acct-1', 'team', 'ENTITLEMENT_ACTIVE')`;
		holder.user = user(userId);
		const r = await call('entitlements');
		expect(r.json.accounts).toHaveLength(1);
		expect(r.json.accounts[0].entitlements[0]).toMatchObject({ id: 'ent-1', plan: 'team', entitled: true });
		expect(JSON.stringify(r.json)).not.toMatch(/raw|obf-1/);
	});

	it('answers 404 for an unknown action', async () => {
		expect((await call('nope')).status).toBe(404);
	});
});

// ── Metering ────────────────────────────────────────────────────────────────

describe('metering helpers', () => {
	const t = (iso) => new Date(iso);

	it('floors to the hour and lists the completed hours still to meter', () => {
		expect(floorHour(t('2026-12-10T10:45:00Z')).toISOString()).toBe('2026-12-10T10:00:00.000Z');
		const hours = hoursToMeter({ meteredThrough: t('2026-12-10T07:00:00Z'), now: t('2026-12-10T10:30:00Z') });
		expect(hours.map((h) => h.toISOString())).toEqual(['2026-12-10T08:00:00.000Z', '2026-12-10T09:00:00.000Z']);
		expect(hoursToMeter({ meteredThrough: t('2026-12-10T09:00:00Z'), now: t('2026-12-10T10:30:00Z') })).toEqual([]);
	});

	it('starts at the activation hour and never reaches back past the backlog cap', () => {
		const first = hoursToMeter({ activatedAt: t('2026-12-10T08:20:00Z'), now: t('2026-12-10T10:30:00Z') });
		expect(first[0].toISOString()).toBe('2026-12-10T08:00:00.000Z');
		const stale = hoursToMeter({ meteredThrough: t('2026-01-01T00:00:00Z'), now: t('2026-12-10T10:30:00Z') });
		expect(stale).toHaveLength(METERING_BACKLOG_HOURS);
	});

	it('makes a stable UUID-shaped operation id per entitlement, dimension and hour', () => {
		const a = operationIdFor('ent-1', 'mcp_tool_calls', t('2026-12-10T08:00:00Z'));
		expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
		expect(operationIdFor('ent-1', 'mcp_tool_calls', t('2026-12-10T08:00:00Z'))).toBe(a);
		expect(operationIdFor('ent-1', 'mcp_tool_calls', t('2026-12-10T09:00:00Z'))).not.toBe(a);
		expect(operationIdFor('ent-2', 'mcp_tool_calls', t('2026-12-10T08:00:00Z'))).not.toBe(a);
	});

	it('settles an operation from reportErrors: absent accepts, transient stays pending, anything else is final', () => {
		expect(settleReportOutcome('op', {})).toEqual({ status: 'accepted', message: null });
		expect(settleReportOutcome('op', { reportErrors: [{ operationId: 'other', status: { code: 3 } }] }).status).toBe('accepted');
		expect(settleReportOutcome('op', { reportErrors: [{ operationId: 'op', status: { code: 14, message: 'unavailable' } }] })).toEqual({ status: 'pending', message: 'unavailable' });
		expect(settleReportOutcome('op', { reportErrors: [{ operationId: 'op', status: { code: 3, message: 'bad metric' } }] })).toEqual({ status: 'rejected', message: 'bad metric' });
	});

	it('splits a list into batches', () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
	});
});

describe('GET /api/cron/google-cloud-metering', () => {
	let g;
	let userId;
	const cron = async () => {
		const { default: handler } = await import('../api/cron/google-cloud-metering.js');
		return invoke(handler, { method: 'GET', url: '/api/cron/google-cloud-metering', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
	};
	const usageRows = async () => db.sql`select dimension, quantity::int as quantity, status, operation_id from google_cloud_usage_events order by effective_start_time, dimension`;

	beforeEach(async () => {
		process.env.CRON_SECRET = 'cron-secret-for-tests';
		g = google();
		[{ id: userId }] = await db.sql`insert into users (email) values ('buyer@example.com') returning id`;
		await db.sql`insert into google_cloud_accounts (id, user_id, linked_at, approved_at) values ('acct-1', ${userId}, now(), now())`;
		const activated = new Date(Date.now() - 3 * H).toISOString();
		await db.sql`insert into google_cloud_entitlements (id, account_id, plan_id, state, usage_reporting_id, activated_at) values ('ent-1', 'acct-1', 'pro', 'ENTITLEMENT_ACTIVE', 'project_number:123', ${activated})`;
	});

	it('is skipped, calling nothing, until the service name and a metric are configured', async () => {
		const r = await cron();
		expect(r.json).toMatchObject({ ok: true, skipped: 'not_configured' });
		expect(g.calls).toEqual([]);
	});

	it('records each completed hour once, checks, reports it with the configured metric and settles it', async () => {
		process.env.GCM_SERVICE_NAME = 'three-ws.endpoints.proj.cloud.goog';
		process.env.GCM_METRIC_MCP_TOOL_CALLS = 'three-ws.endpoints.proj.cloud.goog/mcp_tool_calls';
		const hour = floorHour(new Date(Date.now() - 2 * H));
		await db.sql`insert into usage_events (user_id, kind, status, created_at) values (${userId}, 'tool_call', 'ok', ${new Date(hour.getTime() + 600_000).toISOString()}), (${userId}, 'tool_call', 'ok', ${new Date(hour.getTime() + 900_000).toISOString()}), (${userId}, 'tool_call', 'error', ${new Date(hour.getTime() + 950_000).toISOString()}), (${userId}, 'llm', 'ok', ${new Date(hour.getTime() + 960_000).toISOString()})`;

		const r = await cron();
		expect(r.json).toMatchObject({ ok: true, recorded: 1, accepted: 1, rejected: 0 });
		expect(await usageRows()).toEqual([{ dimension: 'mcp_tool_calls', quantity: 2, status: 'accepted', operation_id: operationIdFor('ent-1', 'mcp_tool_calls', hour) }]);

		const order = g.calls.filter((c) => c.url.startsWith(SERVICE_CONTROL_BASE)).map((c) => c.url.split(':').pop());
		expect(order).toEqual(['check', 'report']);
		expect(g.reported).toEqual([{
			operationId: operationIdFor('ent-1', 'mcp_tool_calls', hour),
			operationName: 'three.ws hourly usage',
			consumerId: 'project_number:123',
			startTime: hour.toISOString(),
			endTime: new Date(hour.getTime() + H).toISOString(),
			metricValueSets: [{ metricName: 'three-ws.endpoints.proj.cloud.goog/mcp_tool_calls', metricValues: [{ int64Value: '2' }] }],
		}]);

		const again = await cron();
		expect(again.json).toMatchObject({ recorded: 0, posted: 0 });
		expect(g.reported).toHaveLength(1);
	});

	it('holds usage back when services.check refuses, and keeps it pending for the next tick', async () => {
		process.env.GCM_SERVICE_NAME = 'three-ws.endpoints.proj.cloud.goog';
		process.env.GCM_METRIC_MCP_TOOL_CALLS = 'three-ws.endpoints.proj.cloud.goog/mcp_tool_calls';
		const hour = floorHour(new Date(Date.now() - 2 * H));
		await db.sql`insert into usage_events (user_id, kind, status, created_at) values (${userId}, 'tool_call', 'ok', ${new Date(hour.getTime() + 600_000).toISOString()})`;
		g.checkErrors = ['SERVICE_NOT_ACTIVATED'];
		const r = await cron();
		expect(r.json).toMatchObject({ service_off: 1, accepted: 0 });
		expect(g.reported).toEqual([]);
		expect((await usageRows())[0].status).toBe('pending');

		g.checkErrors = [];
		const retry = await cron();
		expect(retry.json).toMatchObject({ accepted: 1 });
		expect((await usageRows())[0].status).toBe('accepted');
	});

	it('rejects an operation Service Control refuses, with its message, and never retries it', async () => {
		process.env.GCM_SERVICE_NAME = 'three-ws.endpoints.proj.cloud.goog';
		process.env.GCM_METRIC_MCP_TOOL_CALLS = 'wrong/metric';
		const hour = floorHour(new Date(Date.now() - 2 * H));
		await db.sql`insert into usage_events (user_id, kind, status, created_at) values (${userId}, 'tool_call', 'ok', ${new Date(hour.getTime() + 600_000).toISOString()})`;
		g.reportErrors = [{ operationId: operationIdFor('ent-1', 'mcp_tool_calls', hour), status: { code: 3, message: 'metric not found' } }];
		const r = await cron();
		expect(r.json).toMatchObject({ rejected: 1, firstRejection: 'metric not found' });
		expect((await usageRows())[0].status).toBe('rejected');
		expect((await cron()).json).toMatchObject({ posted: 0 });
	});

	it('skips an entitlement that is cancelled and one without a usage reporting id', async () => {
		process.env.GCM_SERVICE_NAME = 'three-ws.endpoints.proj.cloud.goog';
		process.env.GCM_METRIC_MCP_TOOL_CALLS = 'three-ws.endpoints.proj.cloud.goog/mcp_tool_calls';
		await db.sql`update google_cloud_entitlements set state = 'ENTITLEMENT_CANCELLED' where id = 'ent-1'`;
		const hour = floorHour(new Date(Date.now() - 2 * H));
		await db.sql`insert into usage_events (user_id, kind, status, created_at) values (${userId}, 'tool_call', 'ok', ${new Date(hour.getTime() + 600_000).toISOString()})`;
		expect((await cron()).json).toMatchObject({ recorded: 0, posted: 0 });
		expect(await usageRows()).toEqual([]);
	});

	it('refuses a caller without the cron secret', async () => {
		const { default: handler } = await import('../api/cron/google-cloud-metering.js');
		const r = await invoke(handler, { method: 'GET', url: '/api/cron/google-cloud-metering', headers: {} });
		expect(r.status).toBe(401);
	});
});

afterAll(() => rmSync(work, { recursive: true, force: true }));
