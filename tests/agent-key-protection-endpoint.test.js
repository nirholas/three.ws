// The owner endpoint for per-agent HSM sealing
// (api/agents/solana-wallet.js, GET/POST /api/agents/:id/solana/key-protection),
// driven through the real dispatcher against a real in-process Postgres (PGlite)
// and the real agent-key-seal + secret-box code. Only KMS itself is an
// in-process stand-in (it unwraps only under the key name a data key was
// wrapped with), plus auth, CSRF and rate limits.
//
// The contract: the owner sees where each key is held, sealing lifts them into
// KMS envelopes and is audited, a stranger can neither read nor seal, a KMS
// outage answers 503 with a retryable code and changes nothing, and a service
// without WALLET_KMS_KEY says sealing is unavailable instead of pretending.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Keypair } from '@solana/web3.js';
import { Wallet } from 'ethers';
import { createPgliteSql } from './_helpers/pglite-sql.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'jwt-secret-for-key-protection-endpoint-0123456789';

const ENV_KEY = 'key-protection-endpoint-env-key-0123456789-abcdefgh';
const KMS_KEY = 'projects/p/locations/us-central1/keyRings/custody/cryptoKeys/secret-box';
const AGENT = 'agent-1';

const holder = vi.hoisted(() => ({ db: null, session: { id: 'user-1' }, csrf: true, audits: [] }));
vi.mock('../api/_lib/db.js', async (importActual) => ({ ...(await importActual()), sql: (...args) => holder.db.sql(...args) }));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: async () => holder.session,
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));
vi.mock('../api/_lib/csrf.js', () => ({
	requireCsrf: async (_req, res) => {
		if (holder.csrf) return true;
		res.statusCode = 403;
		res.end(JSON.stringify({ error: 'csrf_invalid' }));
		return false;
	},
	issueCsrf: async () => ({ token: 'test-csrf', expiresIn: 3600 }),
}));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});
vi.mock('../api/_lib/audit.js', () => ({ logAudit: (entry) => holder.audits.push(entry) }));

const kms = { down: false, status: 503 };
const masters = new Map();
async function masterFor(name) {
	if (!masters.has(name)) {
		const raw = webcrypto.getRandomValues(new Uint8Array(32));
		masters.set(name, await webcrypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
	}
	return masters.get(name);
}
vi.mock('../api/_lib/kms-envelope.js', async (importOriginal) => ({
	...(await importOriginal()),
	kmsWrap: async (dek, keyName) => {
		if (kms.down) throw new Error(`KMS encrypt failed (${kms.status}): unavailable`);
		const iv = webcrypto.getRandomValues(new Uint8Array(12));
		const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, await masterFor(keyName), dek));
		return Buffer.concat([iv, ct]).toString('base64');
	},
	kmsUnwrap: async (wrapped, keyName) => {
		if (kms.down) throw new Error(`KMS decrypt failed (${kms.status}): unavailable`);
		const raw = Buffer.from(wrapped, 'base64');
		return new Uint8Array(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await masterFor(keyName), raw.subarray(12)));
	},
}));
vi.mock('../api/_lib/gcp-auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getRuntimeAccessToken: async () => 'runtime-token',
}));

let handler;
let box;
let pg;

function mockReq(method) {
	return {
		method,
		url: `/api/agents/${AGENT}/solana/key-protection`,
		headers: { host: 'localhost', 'content-type': 'application/json' },
		on(evt, cb) {
			if (evt === 'data') queueMicrotask(() => cb(Buffer.from('{}')));
			if (evt === 'end') queueMicrotask(() => cb());
		},
		destroy() {},
	};
}
function mockRes() {
	return {
		statusCode: 200, headers: {}, body: undefined,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(b) { this.body = b; },
	};
}
async function call(method) {
	const res = mockRes();
	await handler(mockReq(method), res, AGENT, 'key-protection');
	return { status: res.statusCode, body: JSON.parse(res.body) };
}
const meta = async () => (await pg.query('SELECT meta FROM agent_identities WHERE id = $1', [AGENT])).rows[0].meta;

beforeAll(async () => {
	process.env.NODE_ENV = 'test';
	delete process.env.VERCEL_ENV;
	process.env.WALLET_ENCRYPTION_KEY = ENV_KEY;
	box = await import('../api/_lib/secret-box.js');
	({ default: handler } = await import('../api/agents/solana-wallet.js'));
});

beforeEach(async () => {
	kms.down = false;
	kms.status = 503;
	holder.session = { id: 'user-1' };
	holder.csrf = true;
	holder.audits = [];
	process.env.WALLET_ENCRYPTION_KEY = ENV_KEY;
	process.env.WALLET_KMS_KEY = KMS_KEY;
	delete process.env.WALLET_KMS_WRITES;
	box.resetSecretBoxKmsCache();
	pg = new PGlite();
	await pg.exec(`
		CREATE TABLE agent_identities (id text PRIMARY KEY, user_id text, wallet_address text, meta jsonb, deleted_at timestamptz);
		CREATE TABLE agent_signers (agent_id text PRIMARY KEY, session_pubkey text, session_secret_enc text, updated_at timestamptz);
	`);
	holder.db = createPgliteSql({ pg });
	const sol = Keypair.generate();
	const evm = Wallet.createRandom();
	await pg.query('INSERT INTO agent_identities (id, user_id, wallet_address, meta) VALUES ($1, $2, $3, $4)', [AGENT, 'user-1', evm.address, JSON.stringify({
		solana_address: sol.publicKey.toBase58(),
		encrypted_solana_secret: await box.encryptSecret(Buffer.from(sol.secretKey).toString('base64')),
		encrypted_wallet_key: await box.encryptSecret(evm.privateKey),
	})]);
});

afterEach(async () => {
	await pg.close();
	delete process.env.WALLET_KMS_KEY;
});

describe('GET /api/agents/:id/solana/key-protection', () => {
	it('tells the owner each key is server-held until they seal it', async () => {
		const { status, body } = await call('GET');
		expect(status).toBe(200);
		expect(body.data).toMatchObject({ available: true, mode: 'opt-in', all_sealed: false });
		expect(body.data.keys.map((k) => [k.id, k.protection])).toEqual([['solana', 'server'], ['evm', 'server']]);
	});

	it('refuses a caller who does not own the agent', async () => {
		holder.session = { id: 'someone-else' };
		const { status, body } = await call('GET');
		expect(status).toBe(403);
		expect(body.error).toBe('forbidden');
	});
});

describe('POST /api/agents/:id/solana/key-protection', () => {
	it('seals every key under KMS, reports it, and writes an audit entry', async () => {
		const { status, body } = await call('POST');
		expect(status).toBe(200);
		expect(body.data.sealed.sort()).toEqual(['evm', 'solana']);
		expect(body.data.protection.all_sealed).toBe(true);
		const m = await meta();
		expect(box.isKmsSecret(m.encrypted_solana_secret)).toBe(true);
		expect(box.isKmsSecret(m.encrypted_wallet_key)).toBe(true);
		expect(holder.audits).toEqual([expect.objectContaining({ action: 'custody.keys_sealed', resourceId: AGENT, userId: 'user-1' })]);
	});

	it('a stranger cannot seal someone else\'s agent', async () => {
		holder.session = { id: 'someone-else' };
		const before = await meta();
		const { status } = await call('POST');
		expect(status).toBe(403);
		expect(await meta()).toEqual(before);
	});

	it('requires a CSRF token before sealing', async () => {
		holder.csrf = false;
		const before = await meta();
		const { status } = await call('POST');
		expect(status).toBe(403);
		expect(await meta()).toEqual(before);
	});

	it('answers a KMS outage with a retryable 503 and changes nothing', async () => {
		kms.down = true;
		const before = await meta();
		const { status, body } = await call('POST');
		expect(status).toBe(503);
		expect(body.error).toBe('key_service_unavailable');
		expect(await meta()).toEqual(before);
		expect(holder.audits).toEqual([]);
	});

	// A 403 or 404 from KMS is a missing grant or a wrong key name: waiting a
	// minute will not fix it, so the owner is not told to retry.
	it('answers a KMS permission fault as a configuration problem, not an outage', async () => {
		kms.down = true;
		kms.status = 403;
		const before = await meta();
		const { status, body } = await call('POST');
		expect(status).toBe(503);
		expect(body.error).toBe('key_sealing_unavailable');
		expect(await meta()).toEqual(before);
	});

	it('says sealing is unavailable on a service with no WALLET_KMS_KEY', async () => {
		delete process.env.WALLET_KMS_KEY;
		const { status, body } = await call('POST');
		expect(status).toBe(503);
		expect(body.error).toBe('key_sealing_unavailable');
	});
});
