// TLS posture probe for the public three.ws edge.
//
// Measures what a host actually negotiates, not what a config file claims:
//   * TLS 1.0 and 1.1 must be refused (NSA CSA "Immediate Actions to Push
//     Toward Post-Quantum", Dec 2026, section 2; RFC 8996).
//   * TLS 1.2 must be accepted, and only with AEAD ciphers (AES-GCM or
//     ChaCha20-Poly1305): a CBC-only offer must be refused.
//   * TLS 1.3 must negotiate the hybrid post-quantum group X25519MLKEM768
//     when the client offers it first, as every current browser does.
//   * The leaf certificate's key type, size and remaining validity are
//     reported. Signatures cannot be harvested now and broken later, so an
//     RSA-2048 leaf is informational, not a failure.
//   * No CA in the served chain may hold an ECDSA P-256 key. Chrome (Chrome
//     Root Program, 2026-12-03), Edge (2026-12-04) and Apple (Apple Root
//     Program policy v2.1, 2026-12-10, every iOS and macOS client) stop
//     trusting any chain through a P-256 CA from 2027-03-15. A P-256 leaf is
//     still allowed.
//
// probeTlsPosture() does the network work; evaluateTlsPosture() is pure so
// tests/tls-posture.test.js can pin the verdicts. Used by
// scripts/check-tls-posture.mjs (npm run check:tls) and the deep sweep in
// scripts/gcp-triage.mjs.

import tls from 'node:tls';

export const PQ_GROUP = 'X25519MLKEM768';
export const P256_CA_CUTOFF = '2027-03-15';
const P256 = new Set(['prime256v1', 'P-256', 'secp256r1']);
// Offering the legacy protocols needs OpenSSL security level 0 on the client;
// without it Node refuses to even send the ClientHello and every probe would
// look "refused" for the wrong reason.
const LEGACY_CIPHERS = 'DEFAULT:@SECLEVEL=0';
const CBC_ONLY_TLS12 = [
	'ECDHE-ECDSA-AES128-SHA', 'ECDHE-RSA-AES128-SHA', 'ECDHE-ECDSA-AES256-SHA', 'ECDHE-RSA-AES256-SHA',
	'ECDHE-ECDSA-AES128-SHA256', 'ECDHE-RSA-AES128-SHA256', 'ECDHE-ECDSA-AES256-SHA384', 'ECDHE-RSA-AES256-SHA384',
	'AES128-SHA', 'AES256-SHA', 'AES128-SHA256', 'AES256-SHA256',
].join(':') + ':@SECLEVEL=0';
const AEAD = /GCM|CHACHA20|POLY1305/i;

function keyOf(cert) {
	const curve = cert.asn1Curve || cert.nistCurve || null;
	return { keyType: curve ? 'EC' : cert.modulus ? 'RSA' : 'unknown', curve, bits: cert.bits || null };
}

// The CA certificates above the leaf, in chain order, as OpenSSL built the
// path (served intermediates, then the trust anchor when one is found). A
// self-issued leaf has no CAs.
function caChain(leaf) {
	const out = [];
	const seen = new Set([leaf.fingerprint256]);
	for (let c = leaf.issuerCertificate; c && !seen.has(c.fingerprint256); c = c.issuerCertificate) {
		seen.add(c.fingerprint256);
		const { keyType, curve, bits } = keyOf(c);
		out.push({ subject: c.subject?.CN || c.subject?.O || null, keyType, curve, bits });
	}
	return out;
}

/**
 * One handshake. Resolves (never rejects) with what was negotiated.
 * @param {object} o
 * @param {string} o.servername SNI and certificate host
 * @param {string} [o.connectTo] address to dial instead of servername (an LB IP)
 * @param {number} [o.port]
 */
export function handshake({ servername, connectTo, port = 443, timeoutMs = 10000, ...tlsOpts }) {
	return new Promise((resolve) => {
		let settled = false;
		const done = (r) => { if (!settled) { settled = true; resolve(r); } };
		const sock = tls.connect({ host: connectTo || servername, port, servername, rejectUnauthorized: false, ...tlsOpts }, () => {
			const eph = sock.getEphemeralKeyInfo() || {};
			const cert = sock.getPeerCertificate(true) || {};
			done({
				ok: true,
				protocol: sock.getProtocol(),
				cipher: sock.getCipher()?.name || null,
				group: eph.name || eph.type || null,
				chain: cert.valid_to ? caChain(cert) : [],
				cert: cert.valid_to ? {
					...keyOf(cert),
					validTo: cert.valid_to,
					issuer: cert.issuer?.CN || cert.issuer?.O || null,
					issuerOrg: cert.issuer?.O || null,
					wildcard: String(cert.subjectaltname || '').includes('DNS:*.'),
				} : null,
			});
			sock.end();
		});
		sock.setTimeout(timeoutMs, () => { sock.destroy(); done({ ok: false, error: 'timeout' }); });
		sock.on('error', (err) => done({ ok: false, error: err.code || err.message }));
	});
}

/**
 * Run every posture probe against one host.
 * @param {string} host
 * @param {{ connectTo?: string, port?: number, timeoutMs?: number }} [opts]
 */
export async function probeTlsPosture(host, { connectTo, port = 443, timeoutMs = 10000 } = {}) {
	const base = { servername: host, connectTo, port, timeoutMs };
	const [tls10, tls11, tls12Cbc, tls12, tls13] = await Promise.all([
		handshake({ ...base, minVersion: 'TLSv1', maxVersion: 'TLSv1', ciphers: LEGACY_CIPHERS }), // pq-allow: probe that checks whether a server still accepts TLS 1.0/1.1; it never serves or prefers them
		handshake({ ...base, minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1', ciphers: LEGACY_CIPHERS }), // pq-allow: probe that checks whether a server still accepts TLS 1.0/1.1; it never serves or prefers them
		handshake({ ...base, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: CBC_ONLY_TLS12 }),
		handshake({ ...base, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }),
		handshake({ ...base, minVersion: 'TLSv1.3', ecdhCurve: `${PQ_GROUP}:X25519:P-256:P-384` }),
	]);
	return { host, connectTo: connectTo || null, probedAt: new Date().toISOString(), tls10, tls11, tls12Cbc, tls12, tls13 };
}

/**
 * Turn a probe result into findings. Pure.
 * @returns {{ pass: boolean, findings: Array<{ level: 'fail'|'warn'|'info', check: string, message: string, action?: string }> }}
 */
export function evaluateTlsPosture(r, { now = Date.now() } = {}) {
	const findings = [];
	const legacyAction = 'Attach an SSL policy with --min-tls-version=1.2 --profile=RESTRICTED to the HTTPS proxy: scripts/gcp/tls-policy.sh (docs/ops/gcp-production.md, "TLS policy").';
	for (const [key, label] of [['tls10', 'TLS 1.0'], ['tls11', 'TLS 1.1']]) {
		if (r[key]?.ok) findings.push({ level: 'fail', check: key, message: `${label} accepted (${r[key].cipher})`, action: legacyAction });
	}
	if (r.tls12Cbc?.ok) findings.push({ level: 'fail', check: 'tls12Cbc', message: `TLS 1.2 accepted a CBC-only offer (${r.tls12Cbc.cipher})`, action: legacyAction });
	if (!r.tls12?.ok) {
		findings.push({ level: 'fail', check: 'tls12', message: `TLS 1.2 handshake failed (${r.tls12?.error || 'no result'})`, action: 'TLS 1.2 is the floor every client still needs. Check the SSL policy is not set to a TLS 1.3 minimum and the certificate is ACTIVE.' });
	} else if (!AEAD.test(r.tls12.cipher || '')) {
		findings.push({ level: 'fail', check: 'tls12', message: `TLS 1.2 default negotiated a non-AEAD cipher (${r.tls12.cipher})`, action: legacyAction });
	}
	if (!r.tls13?.ok) {
		findings.push({ level: 'fail', check: 'tls13', message: `TLS 1.3 handshake failed (${r.tls13?.error || 'no result'})` });
	} else if (r.tls13.group !== PQ_GROUP) {
		findings.push({ level: 'fail', check: 'tls13', message: `TLS 1.3 negotiated ${r.tls13.group || 'an unknown group'} instead of ${PQ_GROUP} when offered first`, action: 'Recorded traffic on this host is exposed to harvest-now-decrypt-later. Google Front End serves ML-KEM hybrids by default; a non-PQ result means a different terminator sits in front of the host.' });
	}
	const cert = r.tls13?.cert || r.tls12?.cert;
	if (cert) {
		const days = Math.floor((new Date(cert.validTo).getTime() - now) / 86400000);
		const desc = cert.keyType === 'EC' ? `EC ${cert.curve}` : `${cert.keyType} ${cert.bits || '?'}`;
		findings.push({ level: 'info', check: 'cert', message: `leaf ${desc}, ${days} days left, issuer ${cert.issuer || '?'}` });
		if (days < 21) findings.push({ level: 'warn', check: 'cert', message: `certificate expires in ${days} days`, action: 'Google-managed certs renew about 30 days out; under 21 days means renewal is stuck (domain authorization or DNS). gcloud compute ssl-certificates list.' });
	}
	const chain = r.tls13?.chain?.length ? r.tls13.chain : r.tls12?.chain || [];
	if (chain.length) {
		const desc = (c) => `${c.subject || '?'} (${c.keyType === 'EC' ? `EC ${c.curve}` : `${c.keyType} ${c.bits || '?'}`})`;
		findings.push({ level: 'info', check: 'chain', message: `CA chain ${chain.map(desc).join(' > ')}` });
		const weak = chain.filter((c) => c.keyType === 'EC' && P256.has(c.curve));
		if (weak.length) {
			findings.push({
				level: 'fail',
				check: 'chain',
				message: `chain runs through a P-256 CA (${weak.map((c) => c.subject || '?').join(', ')}); Chrome, Edge and Apple block it from ${P256_CA_CUTOFF}`,
				action: 'Reissue under a P-384 or RSA CA chain before the cutoff (Google Trust Services WR-series, Let\'s Encrypt YE/YR or E7+). For a Google-managed certificate, recreate it; for Cloudflare, pick a CA or chain with a P-384 or RSA intermediate.',
			});
		}
	}
	return { pass: !findings.some((f) => f.level === 'fail'), findings };
}
