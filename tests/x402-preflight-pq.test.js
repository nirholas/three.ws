// x402 Preflight post-quantum co-signatures (three.ws/pq-cosign/v1, purpose
// "x402-preflight").
//
// An x402 preflight is what a buyer reads before signing an irreversible
// payment, so a forged "payable" attestation steers real money. ed25519 alone
// is forgeable by anyone who can break the curve; the ML-DSA-87 co-signature
// keeps the attestation unforgeable while either scheme holds. The properties a
// buyer relies on:
//   * a co-signed envelope verifies under the pinned key, in the server lib and
//     in the SDK, byte for byte
//   * a stripped co-signature fails only where one is required (the downgrade)
//   * a co-signature moved onto another envelope, or under an unpinned key,
//     always fails
//   * the SDK without a policy says plainly that it did not check
//   * the endpoint refuses a malformed seed instead of signing classical-only
//   * the MCP tool requires the co-signature only from the platform's own issuer

import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';

vi.mock('../api/_lib/ops/x402-settle-health.js', () => ({
	gatherX402SettleHealth: async () => ({ status: 'ok', metrics: { rate: 1, attempts: 40, windowHours: 3 } }),
}));
vi.mock('../api/_lib/x402/self-facilitator.js', () => ({
	SPONSOR_SOL_FLOOR_LAMPORTS: 20_000_000,
	sponsorKnownBelowFloor: () => false,
	refreshSponsorFloorState: () => {},
}));
const served = { body: null };
vi.mock('../api/_lib/ssrf-guard.js', () => ({
	fetchSafePublicUrl: async () => new Response(JSON.stringify(served.body), { status: 200 }),
}));

const { buildPreflightReport, decideNetworkPayability, signPreflight, verifyPreflight, PREFLIGHT_PQ_PURPOSE } =
	await import('../api/_lib/x402/preflight.js');
const { verifyPreflight: sdkVerify, PREFLIGHT_PQ_PURPOSE: SDK_PQ_PURPOSE } = await import(
	'../packages/x402-preflight/src/verify.js'
);
const { preflight, clearPreflightCache, PreflightError } = await import('../packages/x402-preflight/src/index.js');
const { pqSignerFromSeed, _resetPqAttesterForTests } = await import('../api/_lib/pq-attester.js');
const { toBase64url, PQ_COSIGN_ALG } = await import('../src/shared/pq-cosign.js');
const { default: handler } = await import('../api/x402/preflight.js');
const { toolDefs } = await import('../api/_mcp3d/tools/preflight.js');

const ORIGIN = 'https://three.ws';
const SOLANA = 'solana:mainnet';
const SIGNER = Keypair.generate();
const SEED = new Uint8Array(32).fill(11);
const PQ = pqSignerFromSeed(SEED);
const STRANGER = pqSignerFromSeed(new Uint8Array(32).fill(12));
const KEYS = [{ alg: PQ_COSIGN_ALG, kid: PQ.kid, publicKey: toBase64url(PQ.publicKey) }];

function report(subject = ORIGIN) {
	return buildPreflightReport({
		subject,
		networks: {
			[SOLANA]: decideNetworkPayability({ configured: true, settleStatus: 'ok', settleRate: 0.99, attempts: 200, windowHours: 3 }),
		},
	});
}

function sign({ pq = PQ, subject = ORIGIN, signer = SIGNER } = {}) {
	return signPreflight(report(subject), signer.secretKey, { pq });
}

describe('vendored co-sign core', () => {
	it('is byte-identical to src/shared/pq-cosign.js, so the SDK and the server cannot drift', () => {
		const shared = readFileSync(new URL('../src/shared/pq-cosign.js', import.meta.url));
		const vendored = readFileSync(new URL('../packages/x402-preflight/src/pq-cosign.js', import.meta.url));
		expect(vendored.equals(shared)).toBe(true);
	});

	it('pins the @noble/post-quantum version the root verifies with', () => {
		const root = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
		const pkg = JSON.parse(readFileSync(new URL('../packages/x402-preflight/package.json', import.meta.url), 'utf8'));
		expect(pkg.dependencies['@noble/post-quantum']).toBe(root.dependencies['@noble/post-quantum']);
		expect(SDK_PQ_PURPOSE).toBe(PREFLIGHT_PQ_PURPOSE);
	});
});

describe('signPreflight with a co-signer', () => {
	it('adds an ML-DSA-87 co-signature without changing the ed25519 signature or digest', () => {
		const body = report();
		const plain = signPreflight(body, SIGNER.secretKey);
		const dual = signPreflight(body, SIGNER.secretKey, { pq: PQ });
		expect(plain.pq).toBeUndefined();
		expect(dual.pq).toMatchObject({ v: 1, alg: 'ML-DSA-87', kid: PQ.kid });
		expect(dual.digest).toBe(plain.digest);
		expect(dual.signature).toBe(plain.signature);
	});
});

describe('server verifyPreflight under a post-quantum policy', () => {
	it('verifies a co-signed envelope under the pinned key', () => {
		const v = verifyPreflight(sign(), { subject: ORIGIN, pq: { keys: KEYS, require: true } });
		expect(v.valid).toBe(true);
		expect(v.pq).toMatchObject({ ok: true, present: true, verified: true, kid: PQ.kid });
	});

	it('fails a stripped co-signature only when one is required', () => {
		const { pq: _dropped, ...stripped } = sign();
		expect(verifyPreflight(stripped, { pq: { keys: KEYS } }).valid).toBe(true);
		const required = verifyPreflight(stripped, { pq: { keys: KEYS, require: true } });
		expect(required).toMatchObject({ valid: false, reason: 'pq_required' });
	});

	it('fails a co-signature moved onto another envelope, even a validly signed one', () => {
		const donor = sign();
		const target = sign({ pq: null, subject: 'https://example.com' });
		const v = verifyPreflight({ ...target, pq: donor.pq }, { pq: { keys: KEYS } });
		expect(v).toMatchObject({ valid: false, reason: 'pq_signature_invalid' });
	});

	it('fails a co-signature under a key that is not pinned, required or not', () => {
		const v = verifyPreflight(sign({ pq: STRANGER }), { pq: { keys: KEYS } });
		expect(v).toMatchObject({ valid: false, reason: 'pq_key_unknown' });
	});

	it('fails a co-signature from a key relabelled with the pinned kid', () => {
		const env = sign({ pq: STRANGER });
		const v = verifyPreflight({ ...env, pq: { ...env.pq, kid: PQ.kid } }, { pq: { keys: KEYS } });
		expect(v).toMatchObject({ valid: false, reason: 'pq_signature_invalid' });
	});

	it('still reports an ed25519 forgery as a bad signature first', () => {
		const env = JSON.parse(JSON.stringify(sign()));
		env.report.networks[SOLANA].payable = false;
		expect(verifyPreflight(env, { pq: { keys: KEYS } }).valid).toBe(false);
	});
});

describe('SDK verifyPreflight', () => {
	it('verifies the server envelope under the pinned key, matching the server verdict', () => {
		const env = sign();
		const theirs = sdkVerify(env, { subject: ORIGIN, pq: { keys: KEYS, require: true } });
		expect(theirs.valid).toBe(true);
		expect(theirs.pq).toEqual({ checked: true, present: true, verified: true, reason: 'ok', kid: PQ.kid });
		expect(theirs.digest).toBe(verifyPreflight(env).digest);
	});

	it('accepts the published key document shape, not only a bare array', () => {
		const doc = { scheme: 'three.ws/pq-cosign/v1', alg: 'ML-DSA-87', keys: KEYS };
		expect(sdkVerify(sign(), { pq: { keys: doc } }).pq.verified).toBe(true);
	});

	it('without the option reports checked:false and whether a co-signature was present', () => {
		expect(sdkVerify(sign()).pq).toEqual({ checked: false, present: true });
		expect(sdkVerify(sign({ pq: null })).pq).toEqual({ checked: false, present: false });
		expect(sdkVerify(sign()).valid).toBe(true);
	});

	it('fails stripped only when required, and moved or unpinned always', () => {
		const { pq: _dropped, ...stripped } = sign();
		expect(sdkVerify(stripped, { pq: { keys: KEYS } })).toMatchObject({ valid: true, pq: { checked: true, present: false } });
		expect(sdkVerify(stripped, { pq: { keys: KEYS, require: true } }).reason).toBe('pq_required');
		expect(sdkVerify(sign({ pq: STRANGER }), { pq: { keys: KEYS } }).reason).toBe('pq_key_unknown');
		const moved = { ...sign({ pq: null, subject: 'https://example.com' }), pq: sign().pq };
		expect(sdkVerify(moved, { pq: { keys: KEYS } }).reason).toBe('pq_signature_invalid');
	});

	it('fails a present co-signature under an empty pin list rather than ignoring it', () => {
		expect(sdkVerify(sign(), { pq: { keys: [] } })).toMatchObject({ valid: false, reason: 'pq_key_unknown' });
	});
});

describe('SDK preflight() passes the policy through, cache included', () => {
	const fetchServing = (envelope) => async () => ({
		ok: true,
		status: 200,
		headers: { get: () => null },
		json: async () => envelope,
	});

	it('verifies the co-signature on a fetched attestation', async () => {
		clearPreflightCache();
		const { verification } = await preflight(ORIGIN, { fetch: fetchServing(sign()), cache: false, pq: { keys: KEYS, require: true } });
		expect(verification.pq.verified).toBe(true);
	});

	it('rejects a fetched attestation without a required co-signature', async () => {
		clearPreflightCache();
		const err = await preflight(ORIGIN, { fetch: fetchServing(sign({ pq: null })), cache: false, pq: { keys: KEYS, require: true } }).catch((e) => e);
		expect(err).toBeInstanceOf(PreflightError);
		expect(err.reason).toBe('pq_required');
	});

	it('does not let an entry cached by an unpinned caller satisfy one that requires the co-signature', async () => {
		clearPreflightCache();
		const classical = sign({ pq: null });
		await preflight(ORIGIN, { fetch: fetchServing(classical) });
		const err = await preflight(ORIGIN, { fetch: fetchServing(classical), pq: { keys: KEYS, require: true } }).catch((e) => e);
		expect(err).toBeInstanceOf(PreflightError);
		expect(err.reason).toBe('pq_required');
		clearPreflightCache();
	});
});

describe('the /.well-known/x402-preflight endpoint', () => {
	const saved = { seed: process.env.PQ_ATTEST_SEED, attester: process.env.ATTEST_AGENT_SECRET_KEY };
	let ttl = 30;

	function mkReq() {
		ttl -= 1; // a distinct ttl per request keeps the handler's envelope cache out of the way
		return { method: 'GET', url: `/.well-known/x402-preflight?ttl=${ttl}`, headers: { host: 'three.ws', 'x-forwarded-proto': 'https' } };
	}
	function mkRes() {
		return {
			statusCode: 200,
			headers: {},
			body: undefined,
			writableEnded: false,
			setHeader(k, v) {
				this.headers[k.toLowerCase()] = v;
			},
			getHeader(k) {
				return this.headers[k.toLowerCase()];
			},
			end(b) {
				this.body = b;
				this.writableEnded = true;
			},
		};
	}

	beforeEach(() => {
		process.env.ATTEST_AGENT_SECRET_KEY = JSON.stringify(Array.from(SIGNER.secretKey));
		_resetPqAttesterForTests();
	});
	afterEach(() => {
		for (const [name, value] of [['PQ_ATTEST_SEED', saved.seed], ['ATTEST_AGENT_SECRET_KEY', saved.attester]]) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		_resetPqAttesterForTests();
	});

	it('co-signs with the configured seed, and the result verifies under that key', async () => {
		process.env.PQ_ATTEST_SEED = toBase64url(SEED);
		const res = mkRes();
		await handler(mkReq(), res);
		expect(res.statusCode).toBe(200);
		const env = JSON.parse(res.body);
		expect(env.pq.kid).toBe(PQ.kid);
		expect(sdkVerify(env, { subject: ORIGIN, pq: { keys: KEYS, require: true } }).valid).toBe(true);
	});

	it('signs ed25519-only when no seed is configured', async () => {
		delete process.env.PQ_ATTEST_SEED;
		const res = mkRes();
		await handler(mkReq(), res);
		expect(res.statusCode).toBe(200);
		expect(JSON.parse(res.body).pq).toBeUndefined();
	});

	it('refuses with a 500 on a malformed seed instead of handing out a classical-only attestation', async () => {
		process.env.PQ_ATTEST_SEED = 'not/base64url+';
		const res = mkRes();
		await handler(mkReq(), res);
		expect(res.statusCode).toBe(500);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('preflight_pq_key_invalid');
		expect(res.headers['cache-control']).toBe('no-store');
	});
});

describe('the x402_preflight MCP tool', () => {
	const saved = {
		seed: process.env.PQ_ATTEST_SEED,
		req: process.env.PQ_COSIGN_REQUIRED,
		attester: process.env.ATTEST_AGENT_SECRET_KEY,
	};
	const tool = toolDefs.find((t) => t.name === 'x402_preflight');

	beforeEach(() => {
		process.env.ATTEST_AGENT_SECRET_KEY = JSON.stringify(Array.from(SIGNER.secretKey));
		process.env.PQ_ATTEST_SEED = toBase64url(SEED);
		_resetPqAttesterForTests();
	});
	afterEach(() => {
		for (const [name, value] of [
			['PQ_ATTEST_SEED', saved.seed],
			['PQ_COSIGN_REQUIRED', saved.req],
			['ATTEST_AGENT_SECRET_KEY', saved.attester],
		]) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		_resetPqAttesterForTests();
	});

	it('surfaces a verified co-signature in structuredContent', async () => {
		served.body = sign();
		const out = await tool.handler({ origin: ORIGIN });
		expect(out.structuredContent.verified).toBe(true);
		expect(out.structuredContent.postQuantum).toMatchObject({ verified: true, kid: PQ.kid });
		expect(out.content[0].text).toMatch(/ML-DSA-87/);
	});

	it('rejects a co-signature under an unpinned key and says why', async () => {
		served.body = sign({ pq: STRANGER });
		const out = await tool.handler({ origin: ORIGIN });
		expect(out.structuredContent).toMatchObject({ verified: false, reason: 'pq_key_unknown' });
		expect(out.content[0].text).toMatch(/not in the pinned three\.ws key list/);
	});

	it('requires the co-signature from the platform issuer when PQ_COSIGN_REQUIRED is on', async () => {
		process.env.PQ_COSIGN_REQUIRED = '1';
		served.body = sign({ pq: null });
		const out = await tool.handler({ origin: ORIGIN });
		expect(out.structuredContent).toMatchObject({ verified: false, reason: 'pq_required' });
	});

	it('does not demand a three.ws co-signature from a third-party seller', async () => {
		process.env.PQ_COSIGN_REQUIRED = '1';
		served.body = sign({ pq: null, signer: Keypair.generate(), subject: 'https://example.com' });
		const out = await tool.handler({ origin: 'https://example.com' });
		expect(out.structuredContent.verified).toBe(true);
		expect(out.structuredContent.postQuantum).toMatchObject({ present: false, reason: 'pq_absent' });
	});
});
