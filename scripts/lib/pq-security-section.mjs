// Generate the "Cryptography and post-quantum readiness" section of a
// repository's SECURITY.md from a pq-scan of its tree, and splice it into an
// existing SECURITY.md between `<!-- pq-crypto:start -->` and
// `<!-- pq-crypto:end -->` markers.
//
// Used by the standalone mirror sync (scripts/sync-standalone-repos.mjs) so a
// mirror's SECURITY.md always carries the section, and by the repo growth kit
// (scripts/lib/repo-growth-kit.mjs) when it writes a SECURITY.md that is
// missing. A hand-written section (markers already present) always wins over
// the generated one.

import fs from 'node:fs';
import path from 'node:path';
import { scanRepo } from './pq-scan.mjs';

export const PQ_START = '<!-- pq-crypto:start -->';
export const PQ_END = '<!-- pq-crypto:end -->';
const SECTION_RE = /<!-- pq-crypto:start -->[\s\S]*?<!-- pq-crypto:end -->/;

const SKIP = new Set(['node_modules', 'dist', 'build', '.git', 'vendor', '.next', 'out', 'coverage', 'target', 'venv', '.venv', 'fixtures', 'testdata']);

/** Which toolchains a tree uses, from its manifests (depth-limited walk). */
export function detectStacks(dir) {
	const found = { pkg: false, go: [], py: false, rust: false };
	const walk = (d, depth) => {
		if (depth > 4) return;
		let entries;
		try {
			entries = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (e.isSymbolicLink()) continue;
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(p, depth + 1);
				continue;
			}
			if (e.name === 'package.json') found.pkg = true;
			else if (e.name === 'go.mod') found.go.push(p);
			else if (/^(pyproject\.toml|requirements[\w.-]*\.txt|setup\.py)$/.test(e.name)) found.py = true;
			else if (e.name === 'Cargo.toml') found.rust = true;
		}
	};
	walk(dir, 0);
	return found;
}

const esc = (s) => s.replace(/\|/g, '\\|');

// Patterns pq-scan does not classify because they are not findings, but that
// change what the section has to say about a tree.
const VERIFY_RE = /import\s*\{[^}]*\bverify\b[^}]*\}\s*from\s*['"](?:node:)?crypto['"]|\b(?:ed25519|ed448|secp256k1|p256|p384)\.verify\s*\(|nacl\.sign\.detached\.verify\s*\(|\bcrypto\.verify\s*\(|createVerify\s*\(|\bjwtVerify\s*\(|\bjwt\.verify\s*\(|\bverifyMessage\s*\(|\bverifyTypedData\s*\(|\becrecover\s*\(|SignatureChecker\.isValidSignatureNow/;
const PQ_RE = /\bml_dsa(?:44|65|87)\b|\bml_kem(?:512|768|1024)\b|\bslh_dsa_|['"]ml-dsa-(?:44|65|87)['"]|['"]ml-kem-(?:512|768|1024)['"]|['"]ML-DSA-(?:44|65|87)['"]|['"]ML-KEM-(?:512|768|1024)['"]/;
const KEY_RE = /tweetnacl|@noble\/(?:ed25519|curves|secp256k1)|\bed25519\b|secp256k1|bip39|jsonwebtoken|from ['"]jose['"]|generateKeyPair/i;
const EVM_SIGN_RE = /eth_signTypedData(?:_v4)?|\bsignTypedData\s*\(/;
const SRC_RE = /\.(?:m?[jt]sx?|cjs|py|go|rs|sol)$/;

/** First file (relative) whose source matches each pattern, skipping tests, minified and vendored code. */
export function findCryptoUse(dir) {
	const found = { verify: null, pq: null, key: null, evm: null };
	const walk = (d, depth) => {
		if (depth > 8 || (found.verify && found.pq && found.key && found.evm)) return;
		let entries;
		try {
			entries = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (e.isSymbolicLink()) continue;
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				if (!SKIP.has(e.name) && !e.name.startsWith('.') && !/^(tests?|__tests__|spec)$/.test(e.name)) walk(p, depth + 1);
				continue;
			}
			if (!SRC_RE.test(e.name) || /\.(test|spec)\.|\.min\.|\.d\.ts$/.test(e.name)) continue;
			let text;
			try {
				if (fs.statSync(p).size > 1_000_000) continue;
				text = fs.readFileSync(p, 'utf8');
			} catch {
				continue;
			}
			const rel = path.relative(dir, p).split(path.sep).join('/');
			for (const line of text.split('\n')) {
				if (line.length > 1000) continue;
				if (!found.verify && VERIFY_RE.test(line)) found.verify = rel;
				if (!found.pq && PQ_RE.test(line)) found.pq = rel;
				if (!found.key && KEY_RE.test(line)) found.key = rel;
				if (!found.evm && EVM_SIGN_RE.test(line)) found.evm = rel;
			}
		}
	};
	walk(dir, 0);
	return found;
}

/**
 * Build the table rows for a tree. Pure apart from reading the tree.
 * @param {string} dir
 * @param {{ hits?: { rule: string, allowed?: boolean }[] }} [opts] pass hits to skip the scan
 * @returns {[string, string, string][]}
 */
export function pqRows(dir, { hits } = {}) {
	const scanned = hits ?? scanRepo(dir).hits;
	// Test files hold fixtures (a throwaway key pair, a sample JWT); they say
	// nothing about what the shipped code does.
	const shipped = scanned.filter((h) => !h.allowed && !(h.file && /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(h.file)));
	const rules = new Set(shipped.map((h) => h.rule));
	const stacks = detectStacks(dir);
	let engines = null;
	try {
		engines = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))?.engines?.node ?? null;
	} catch {
		engines = null;
	}
	const rows = [];
	if (stacks.pkg) {
		rows.push([
			'Transport (Node.js)',
			engines
				? `TLS comes from the OpenSSL bundled with Node. \`engines.node\` is \`${engines}\`.`
				: 'TLS comes from the OpenSSL bundled with Node. Run it on Node 24 LTS, or Node 22.20 or later.',
			'Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and bundle OpenSSL 3.0, which cannot negotiate it.',
		]);
	}
	if (stacks.go.length) {
		const minors = stacks.go
			.map((f) => fs.readFileSync(f, 'utf8').match(/^go 1\.(\d+)/m)?.[1])
			.filter(Boolean)
			.map(Number);
		rows.push([
			'Transport (Go)',
			minors.length ? `\`crypto/tls\` from the Go toolchain. \`go.mod\` declares Go 1.${Math.min(...minors)}.` : '`crypto/tls` from the Go toolchain.',
			'Go 1.24 and later enable X25519MLKEM768 by default.',
		]);
	}
	if (stacks.py) {
		rows.push([
			'Transport (Python)',
			"Python's `ssl` module uses the OpenSSL it was built against.",
			'X25519MLKEM768 needs OpenSSL 3.5 or later: Debian trixie (the current `python:*-slim` base) or Alpine 3.22+. Bookworm-based images ship OpenSSL 3.0 and cannot negotiate it.',
		]);
	}
	if (stacks.rust) {
		rows.push([
			'Transport (Rust)',
			'TLS from the crates in `Cargo.toml`.',
			'Current rustls 0.23 releases with the aws-lc-rs provider offer X25519MLKEM768 by default; native-tls follows the system OpenSSL (3.5+ needed).',
		]);
	}
	if (rules.has('chain.solana')) {
		rows.push([
			'Solana keys',
			'Solana accounts and transactions are signed with Ed25519.',
			'Quantum-vulnerable. NIST IR 8547 deprecates EdDSA after 2030 and disallows it after 2035. Account keys can only move to a post-quantum scheme through a Solana protocol change; this repository will follow one when it ships.',
		]);
	}
	const use = findCryptoUse(dir);
	if (rules.has('chain.evm') || use.evm) {
		rows.push([
			'EVM keys',
			'EVM accounts and transactions are signed with secp256k1 ECDSA.',
			'Quantum-vulnerable, on the same IR 8547 dates as ECDSA. Only an EVM chain protocol change (for example account abstraction with a post-quantum verifier) can move account keys.',
		]);
	}
	if (rules.has('chain.hd-wallet')) {
		rows.push([
			'Wallet seeds',
			'BIP-39 mnemonics and BIP-32 / SLIP-10 derivation produce the wallet keys.',
			'The seed itself is symmetric-strength material and stays sound; the Ed25519 or secp256k1 keys derived from it are quantum-vulnerable on the IR 8547 dates and move only with their chain.',
		]);
	}
	if (rules.has('sig.jwt-asym') || rules.has('sig.node-sign') || rules.has('sig.lib-sign')) {
		rows.push([
			'Application signatures',
			'Asymmetric signatures (RSA, ECDSA or EdDSA) over tokens or payloads.',
			'Quantum-vulnerable. The migration target is ML-DSA (FIPS 204), added beside the classical signature first so existing verifiers keep working.',
		]);
	}
	if ([...rules].some((r) => r.startsWith('kex.'))) {
		rows.push([
			'Key exchange in code',
			'Application-level Diffie-Hellman or public-key encryption.',
			'Quantum-vulnerable to harvest-now, decrypt-later. The target is ML-KEM (FIPS 203) in a hybrid with X25519.',
		]);
	}
	if ([...rules].some((r) => r.startsWith('sym.'))) {
		rows.push([
			'Symmetric crypto',
			'A cipher or MAC below the 256-bit level, or a broken one (see `pq-scan` output).',
			'NIST IR 8547 disallows 112-bit symmetric ciphers in 2030. AES-256-GCM and HMAC-SHA-256 keep their margin against quantum search.',
		]);
	}

	const signs = rows.some((r) => r[0] === 'Application signatures');
	if (use.verify && !signs) {
		rows.push([
			'Signature verification',
			`Verifies classical signatures (Ed25519, ECDSA or RSA) made by another party, for example in \`${use.verify}\`.`,
			'Quantum-vulnerable on the signer side. Verification moves when the signer adds ML-DSA (FIPS 204); nothing here issues a classical signature.',
		]);
	}
	if (use.pq) {
		rows.push([
			'Post-quantum algorithms',
			`ML-DSA / ML-KEM / SLH-DSA (FIPS 203, 204, 205) are already in use, for example in \`${use.pq}\`.`,
			'Quantum-resistant. Where they sit beside a classical algorithm, the pair stays secure while either half holds.',
		]);
	}
	if (!rows.some((r) => /keys|seeds|signatures|Signature|Key exchange|Symmetric|Post-quantum/.test(r[0]))) {
		rows.push(
			use.key
				? [
						'Keys and signatures',
						`No key exchange, signing or wallet key code. \`${use.key}\` names key or signature types (for example an address format or a schema field) without performing the operation.`,
						'Nothing to migrate beyond the transport above.',
					]
				: [
						'Keys and signatures',
						'A scan with three.ws `pq-scan` finds no key exchange, signature or wallet key code in this repository.',
						'Nothing to migrate beyond the transport above.',
					],
		);
	}
	return rows;
}

/** The full marked section for a tree. */
export function pqSecuritySection(dir, opts) {
	const rows = pqRows(dir, opts);
	return `${PQ_START}
## Cryptography and post-quantum readiness

Mapped against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
${rows.map((r) => `| ${r.map(esc).join(' | ')} |`).join('\n')}

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: \`node scripts/pq-scan.mjs <path-to-this-repo>\` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
${PQ_END}`;
}

/**
 * Put `section` into a SECURITY.md text. A section that is already there is
 * left untouched unless `replace` is set (hand-written sections win).
 * Line endings of the input are preserved.
 */
export function upsertPqSection(text, section, { replace = false } = {}) {
	const crlf = text.includes('\r\n');
	let t = crlf ? text.replace(/\r\n/g, '\n') : text;
	if (SECTION_RE.test(t)) {
		if (!replace) return text;
		t = t.replace(SECTION_RE, () => section);
	} else {
		t = t.replace(/\s*$/, `\n\n${section}\n`);
	}
	return crlf ? t.replace(/\n/g, '\r\n') : t;
}
