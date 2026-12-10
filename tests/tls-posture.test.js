// TLS posture contract (scripts/lib/tls-posture.mjs). The evaluator decides
// whether `npm run check:tls` and the gcp-triage deep sweep flag the edge, so its
// verdicts are pinned here, and the probe itself is exercised end to end against
// two real local TLS servers: one configured like Google's default COMPATIBLE
// profile (what three.ws served until the RESTRICTED policy) and one configured
// like the RESTRICTED + TLS 1.2 policy with the hybrid ML-KEM group.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PQ_GROUP, evaluateTlsPosture, probeTlsPosture } from '../scripts/lib/tls-posture.mjs';

const NOW = Date.parse('2026-12-03T00:00:00Z');
const cert = { keyType: 'RSA', bits: 2048, curve: null, validTo: 'Jan 20 00:00:00 2027 GMT', issuer: 'WR3' };
const refused = { ok: false, error: 'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION' };
const good = {
	tls10: refused,
	tls11: refused,
	tls12Cbc: { ok: false, error: 'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE' },
	tls12: { ok: true, protocol: 'TLSv1.2', cipher: 'ECDHE-RSA-AES128-GCM-SHA256', group: 'X25519', cert },
	tls13: { ok: true, protocol: 'TLSv1.3', cipher: 'TLS_AES_256_GCM_SHA384', group: PQ_GROUP, cert },
};
const fails = (r) => evaluateTlsPosture(r, { now: NOW }).findings.filter((f) => f.level === 'fail').map((f) => f.check);

describe('evaluateTlsPosture', () => {
	it('passes a RESTRICTED TLS 1.2 floor with hybrid PQ on TLS 1.3, reporting the leaf as info', () => {
		const v = evaluateTlsPosture(good, { now: NOW });
		expect(v.pass).toBe(true);
		expect(v.findings).toEqual([expect.objectContaining({ level: 'info', check: 'cert', message: expect.stringContaining('RSA 2048, 48 days left') })]);
	});

	it('fails the Google default COMPATIBLE profile that three.ws served on 2026-12-03', () => {
		const cbc = { ok: true, protocol: 'TLSv1', cipher: 'ECDHE-RSA-AES128-SHA', group: 'X25519' };
		const r = { ...good, tls10: cbc, tls11: { ...cbc, protocol: 'TLSv1.1' }, tls12Cbc: { ...cbc, protocol: 'TLSv1.2' } };
		expect(evaluateTlsPosture(r, { now: NOW }).pass).toBe(false);
		expect(fails(r)).toEqual(['tls10', 'tls11', 'tls12Cbc']);
	});

	it('fails a TLS 1.3 handshake that falls back to a classical group', () => {
		expect(fails({ ...good, tls13: { ...good.tls13, group: 'X25519' } })).toEqual(['tls13']);
	});

	it('fails when TLS 1.2 is refused outright or negotiates a non-AEAD cipher', () => {
		expect(fails({ ...good, tls12: refused })).toEqual(['tls12']);
		expect(fails({ ...good, tls12: { ...good.tls12, cipher: 'ECDHE-RSA-AES256-SHA384' } })).toEqual(['tls12']);
	});

	it('fails a chain that runs through a P-256 CA, which Chrome, Edge and Apple block from 2027-03-15', () => {
		const chain = [
			{ subject: 'WE1', keyType: 'EC', curve: 'prime256v1', bits: 256 },
			{ subject: 'GTS Root R4', keyType: 'EC', curve: 'secp384r1', bits: 384 },
		];
		const r = { ...good, tls13: { ...good.tls13, chain } };
		expect(fails(r)).toEqual(['chain']);
		const f = evaluateTlsPosture(r, { now: NOW }).findings.find((x) => x.check === 'chain' && x.level === 'fail');
		expect(f.message).toContain('WE1');
		expect(f.message).toContain('2027-03-15');
	});

	it('passes RSA and P-384 CA chains and lists them as info', () => {
		const chain = [
			{ subject: 'WR3', keyType: 'RSA', curve: null, bits: 2048 },
			{ subject: 'GTS Root R1', keyType: 'RSA', curve: null, bits: 4096 },
		];
		const v = evaluateTlsPosture({ ...good, tls13: { ...good.tls13, chain } }, { now: NOW });
		expect(v.pass).toBe(true);
		expect(v.findings).toContainEqual(expect.objectContaining({ level: 'info', check: 'chain', message: 'CA chain WR3 (RSA 2048) > GTS Root R1 (RSA 4096)' }));
	});

	it('warns, without failing, when the certificate is close to expiry', () => {
		const soon = { ...cert, validTo: 'Dec 10 00:00:00 2026 GMT' };
		const v = evaluateTlsPosture({ ...good, tls13: { ...good.tls13, cert: soon } }, { now: NOW });
		expect(v.pass).toBe(true);
		expect(v.findings.some((f) => f.level === 'warn' && f.check === 'cert')).toBe(true);
	});
});

describe('probeTlsPosture against real local servers', () => {
	let dir;
	const servers = [];
	const listen = (opts) => new Promise((resolve) => {
		const srv = tls.createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')), ...opts }, (s) => s.end());
		srv.on('tlsClientError', () => {});
		srv.listen(0, '127.0.0.1', () => { servers.push(srv); resolve(srv.address().port); });
	});

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'tls-posture-'));
		execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
			'-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
	});
	afterAll(() => {
		for (const s of servers) s.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it('flags a permissive server that still speaks TLS 1.0, 1.1 and CBC', async () => {
		const port = await listen({ minVersion: 'TLSv1', ciphers: 'DEFAULT:@SECLEVEL=0', ecdhCurve: 'X25519:P-256' }); // pq-allow: deliberately weak local server the probe must flag
		const r = await probeTlsPosture('localhost', { connectTo: '127.0.0.1', port, timeoutMs: 5000 });
		expect(r.tls10.ok).toBe(true);
		expect(r.tls12Cbc.ok).toBe(true);
		expect(r.tls13.group).toBe('X25519');
		const v = evaluateTlsPosture(r);
		expect(v.pass).toBe(false);
		expect(v.findings.filter((f) => f.level === 'fail').map((f) => f.check)).toEqual(['tls10', 'tls11', 'tls12Cbc', 'tls13']);
	});

	it('passes a server configured like the RESTRICTED policy with the hybrid ML-KEM group', async () => {
		const port = await listen({
			minVersion: 'TLSv1.2',
			ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-CHACHA20-POLY1305',
			ecdhCurve: `${PQ_GROUP}:X25519:P-256`,
		});
		const r = await probeTlsPosture('localhost', { connectTo: '127.0.0.1', port, timeoutMs: 5000 });
		expect(r.tls10.ok).toBe(false);
		expect(r.tls11.ok).toBe(false);
		expect(r.tls12Cbc.ok).toBe(false);
		expect(r.tls13.group).toBe(PQ_GROUP);
		expect(r.tls13.cert).toMatchObject({ keyType: 'RSA', bits: 2048 });
		expect(evaluateTlsPosture(r).pass).toBe(true);
	});

	it('reads the served CA chain and flags a P-256 intermediate', async () => {
		const ca = (f) => join(dir, f);
		execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2',
			'-subj', '/CN=Test P-256 CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
			'-keyout', ca('ca-key.pem'), '-out', ca('ca.pem')], { stdio: 'ignore' });
		execFileSync('openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost',
			'-keyout', ca('leaf-key.pem'), '-out', ca('leaf.csr')], { stdio: 'ignore' });
		execFileSync('openssl', ['x509', '-req', '-in', ca('leaf.csr'), '-CA', ca('ca.pem'), '-CAkey', ca('ca-key.pem'), '-CAcreateserial',
			'-days', '2', '-out', ca('leaf.pem')], { stdio: 'ignore' });
		const port = await listen({
			key: readFileSync(ca('leaf-key.pem')),
			cert: readFileSync(ca('leaf.pem'), 'utf8') + readFileSync(ca('ca.pem'), 'utf8'),
			minVersion: 'TLSv1.2',
			ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384',
			ecdhCurve: `${PQ_GROUP}:X25519`,
		});
		const r = await probeTlsPosture('localhost', { connectTo: '127.0.0.1', port, timeoutMs: 5000 });
		expect(r.tls13.chain).toEqual([{ subject: 'Test P-256 CA', keyType: 'EC', curve: 'prime256v1', bits: 256 }]);
		const v = evaluateTlsPosture(r);
		expect(v.findings.filter((f) => f.level === 'fail').map((f) => f.check)).toEqual(['chain']);
	});
});
