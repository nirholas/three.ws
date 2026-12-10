// pq-allow-file: the post-quantum scanner's own rule table and fixtures; these strings are detection patterns, not cryptography this code performs
// Post-quantum source scanner.
//
// Finds the cryptography a code base controls and sorts it by what a quantum
// (or, under the stricter reading of NSA PP-26-4956, a classical) attack on
// 256-bit curves does to it. The classes follow docs/security/crypto-inventory.md:
//
//   kex      Classical key establishment or public-key encryption the code
//            performs itself (ECDH, X25519, nacl.box, sealed boxes, RSA-OAEP,
//            ECIES). Ciphertext recorded today can be decrypted later
//            ("harvest now, decrypt later"), so these are the urgent fixes:
//            move to hybrid X25519 + ML-KEM-768.
//   tls      TLS settings that hold back post-quantum key exchange: legacy
//            protocol versions, or a curve list pinned to classical groups
//            only (which silently disables X25519MLKEM768).
//   runtime  A pinned runtime whose TLS stack cannot negotiate ML-KEM at all
//            (Node before 22.20 / 24.5, and all of 23, bundle OpenSSL 3.0; Go
//            below 1.24 has no X25519MLKEM768 default; non-Node images on
//            Debian bookworm, Ubuntu noble and older carry OpenSSL 3.0). Every outbound
//            connection from it is classical.
//   sym      Symmetric choices below the 256-bit level that Grover leaves at
//            128 bits (AES-128) or that are broken outright (DES, RC4,
//            createCipher without an IV).
//   sig      Signatures the application issues itself (JWTs on RS/ES/PS/EdDSA,
//            node:crypto sign). Not harvestable, so a planned migration to
//            ML-DSA or an ML-DSA co-signature, not an emergency.
//   chain    Wallet and transaction signatures fixed by a blockchain protocol
//            (Solana ed25519, EVM secp256k1). Reported so nobody pretends an
//            application can fix them; only the chain can.
//
// The per-file text scan is pure, so tests/pq-scan.test.js pins every rule;
// the repo walk covers a whole checkout. The CLI is scripts/pq-scan.mjs.

import fs from 'node:fs';
import path from 'node:path';

// First release of each Node line that bundles OpenSSL 3.5 (ML-KEM), measured
// with process.versions.openssl in the official images on 2026-12-05:
// 22.19.0 ships 3.0.17 and 22.20.0 ships 3.5.2; 24.4.1 ships 3.0.16 and 24.5.0
// ships 3.5.1; 23 never moved off 3.0. Lines from 25 on start at 3.5. Official
// Node binaries link their own OpenSSL, so the image's distro does not matter.
export const NODE_PQ_FIRST = { 22: 20, 24: 5 };
export const NODE_PQ_MIN_MAJOR = 25;
export const GO_PQ_MINOR = 24; // Go 1.24 offers X25519MLKEM768 by default

/**
 * Whether a Node version bundles an OpenSSL that negotiates ML-KEM. A bare
 * major (a floating tag such as node:22-slim, or an .nvmrc of "22") resolves to
 * the newest release of that line, so only the major decides it.
 * @param {number} major
 * @param {number} [minor]
 */
export function nodeHasMlkem(major, minor) {
	if (major >= NODE_PQ_MIN_MAJOR) return true;
	const first = NODE_PQ_FIRST[major];
	if (first === undefined) return false;
	return minor === undefined || Number.isNaN(minor) || minor >= first;
}
// Playwright's images install Node from NodeSource (a bundled-OpenSSL build) and
// drive Chromium (BoringSSL), so the distro's OpenSSL serves only apt and curl.
// v1.60.0-jammy measured Node 24.15.0 / OpenSSL 3.5.5 completing an
// X25519MLKEM768-only handshake; earlier tags are not assumed to.
export const PLAYWRIGHT_PQ_MIN = [1, 60];
function playwrightBundlesMlkem(line) {
	const m = line.match(/playwright:v(\d+)\.(\d+)/);
	if (!m) return false;
	const [maj, min] = [Number(m[1]), Number(m[2])];
	return maj > PLAYWRIGHT_PQ_MIN[0] || (maj === PLAYWRIGHT_PQ_MIN[0] && min >= PLAYWRIGHT_PQ_MIN[1]);
}
const nodeVersionLacksMlkem = (major, minor) => !nodeHasMlkem(Number(major), minor === undefined ? undefined : Number(minor));

const CODE = /\.(m?[jt]sx?|cjs|cts|mts|py|rs|go|sol|sh|rb|java|kt|php|cs)$/i;
const CONFIG = /(^|\/)(Dockerfile[^/]*|[^/]*\.dockerfile|\.nvmrc|\.node-version|\.tool-versions|go\.mod|nginx[^/]*\.conf|Caddyfile|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml)$/i;

const SKIP_DIRS = new Set([
	'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vercel',
	'.output', 'coverage', 'vendor', 'third_party', 'target', '__pycache__', '.venv', 'venv', 'bower_components',
	'.cache', '.parcel-cache', 'artifacts', 'cache', 'typechain-types', 'lib',
]);
// Solidity and Foundry keep dependencies under lib/; JS projects sometimes keep
// their own source there. lib/ is skipped only when it looks vendored.
const LIB_VENDOR_MARKERS = ['forge-std', 'openzeppelin-contracts', 'solmate', 'ds-test'];

const MAX_BYTES = 1_000_000;

/** @typedef {{ id: string, cls: 'kex'|'tls'|'runtime'|'sym'|'sig'|'chain', re: RegExp, files?: RegExp, note: string, check?: (m: RegExpMatchArray, line: string) => boolean }} Rule */

/** @type {Rule[]} */
export const RULES = [
	// ── kex: harvest-now-decrypt-later ────────────────────────────────────────
	{ id: 'kex.nacl-box', cls: 'kex', re: /\bnacl\.box\b|\bbox\.keyPair\b|\bbox\.before\b|\bbox\.open\b|from\s+['"]tweetnacl['"][^\n]*\bbox\b/, files: /\.(m?[jt]sx?|cjs)$/, note: 'nacl.box (X25519 + XSalsa20-Poly1305) is classical public-key encryption' },
	{ id: 'kex.sealed-box', cls: 'kex', re: /crypto_box_seal|sealedbox|SealedBox|sealed_box|sealedBox/, note: 'sealed boxes are X25519 public-key encryption' },
	{ id: 'kex.sodium-box', cls: 'kex', re: /crypto_box_(easy|keypair|beforenm|detached|open)|crypto_kx_|crypto_scalarmult\b/, note: 'libsodium box / kx / scalarmult are classical key agreement' },
	{ id: 'kex.node-ecdh', cls: 'kex', re: /createECDH\s*\(|crypto\.diffieHellman\s*\(|\bdiffieHellman\s*\(\s*\{|createDiffieHellman\s*\(|getDiffieHellman\s*\(/, note: 'node:crypto ECDH / DH key agreement' },
	{ id: 'kex.shared-secret', cls: 'kex', re: /\.getSharedSecret\s*\(|\bsharedKey\s*\(\s*[\w.]+\s*,|\bscalarMult\s*\(|x25519\s*\.\s*(scalarMult|getSharedSecret)/, note: 'elliptic-curve shared-secret derivation (ECDH)' },
	{ id: 'kex.webcrypto-ecdh', cls: 'kex', re: /name\s*:\s*['"](ECDH|X25519)['"]/, note: 'WebCrypto ECDH / X25519 key agreement' },
	{ id: 'kex.rsa-encrypt', cls: 'kex', re: /publicEncrypt\s*\(|['"]RSA-OAEP(-256)?['"]|RSA_PKCS1_OAEP|PKCS1_OAEP|RSA_PKCS1_PADDING|rsa\.EncryptOAEP|rsa\.EncryptPKCS1v15|padding\.OAEP\s*\(/, note: 'RSA public-key encryption / key transport' },
	{ id: 'kex.ecies', cls: 'kex', re: /\becies\b|encryptWithPublicKey|eth-crypto|\beccrypto\b|ecies-geth|eciesjs|\bencryptECIES\b/i, note: 'ECIES is ECDH-based public-key encryption' },
	{ id: 'kex.py-ecdh', cls: 'kex', re: /X25519PrivateKey|X448PrivateKey|ec\.ECDH\s*\(|nacl\.public\.(Box|SealedBox|PrivateKey)|from\s+nacl\.public\s+import/, files: /\.py$/, note: 'Python X25519 / ECDH / PyNaCl public-key boxes' },
	{ id: 'kex.go-ecdh', cls: 'kex', re: /"crypto\/ecdh"|curve25519\.X25519\s*\(|box\.Seal\s*\(|box\.SealAnonymous\s*\(/, files: /\.go$/, note: 'Go ECDH / NaCl box' },
	{ id: 'kex.rust-ecdh', cls: 'kex', re: /x25519_dalek|\bcrypto_box::|\bp256::ecdh\b|\bk256::ecdh\b|diffie_hellman\s*\(/, files: /\.rs$/, note: 'Rust X25519 / ECDH' },
	{ id: 'kex.pgp', cls: 'kex', re: /from\s+['"]openpgp['"]|require\(\s*['"]openpgp['"]\s*\)|openpgp\.encrypt\s*\(/, note: 'OpenPGP public-key encryption (RSA / ECDH by default)' },

	// ── tls: settings that block ML-KEM ───────────────────────────────────────
	{ id: 'tls.legacy-version', cls: 'tls', re: /minVersion\s*:\s*['"]TLSv1(\.1)?['"]|secureProtocol\s*:\s*['"]TLSv1(_1)?_method['"]|PROTOCOL_TLSv1(_1)?\b|tls\.VersionTLS1[01]\b|ssl_protocols[^;\n]*TLSv1(\s|;|\.1)/, note: 'TLS 1.0 / 1.1 allowed' },
	{ id: 'tls.curves-pinned', cls: 'tls', re: /ecdhCurve\s*:\s*['"]([^'"]+)['"]|CurvePreferences\s*:\s*\[([^\]]*)\]|ssl_ecdh_curve\s+([^;\n]+)|set_ecdh_curve\s*\(\s*['"]([^'"]+)['"]/, note: 'TLS key-exchange groups pinned without X25519MLKEM768', check: (m) => !/MLKEM|mlkem|X25519MLKEM768|auto/i.test(m.slice(1).filter(Boolean).join(' ')) },

	// ── runtime: stacks that cannot speak ML-KEM ──────────────────────────────
	{ id: 'runtime.node-image', cls: 'runtime', re: /^\s*FROM\s+(?:--platform=\S+\s+)?(?:\S+\/)?node:(\d+)(?:\.(\d+))?/im, files: /(^|\/)(Dockerfile[^/]*|[^/]*\.dockerfile)$/i, note: 'Node base image that bundles OpenSSL 3.0 (no ML-KEM; needs 22.20+, 24.5+ or 25+)', check: (m) => nodeVersionLacksMlkem(m[1], m[2]) },
	{ id: 'runtime.node-pin', cls: 'runtime', re: /^\s*v?(\d+)(?:\.(\d+))?(?:\.\d+)*\s*$|^\s*(?:nodejs|node)\s+v?(\d+)(?:\.(\d+))?/m, files: /(^|\/)(\.nvmrc|\.node-version|\.tool-versions)$/, note: 'pinned Node version that bundles OpenSSL 3.0 (no ML-KEM; needs 22.20+, 24.5+ or 25+)', check: (m) => (m[1] ? nodeVersionLacksMlkem(m[1], m[2]) : nodeVersionLacksMlkem(m[3], m[4])) },
	{ id: 'runtime.go-version', cls: 'runtime', re: /^go\s+1\.(\d+)/m, files: /(^|\/)go\.mod$/, note: 'Go below 1.24 (no X25519MLKEM768 default)', check: (m) => Number(m[1]) < GO_PQ_MINOR },
	{ id: 'runtime.debian-old', cls: 'runtime', re: /^\s*FROM\s+(?:--platform=\S+\s+)?\S*[:-](bookworm|bullseye|buster|noble|jammy|focal|bionic)\b\S*/im, files: /(^|\/)(Dockerfile[^/]*|[^/]*\.dockerfile)$/i, note: 'base image distro ships OpenSSL 3.0 or older (no ML-KEM)', check: (m, line) => !/\bnode:\d/.test(line) && !playwrightBundlesMlkem(line) },

	// ── sym: below the 256-bit level, or broken ───────────────────────────────
	{ id: 'sym.aes128', cls: 'sym', re: /['"`]aes-?128-(gcm|cbc|ctr|cfb|ofb|ecb|ccm)['"`]|\bAES_128_|\bAES128GCM\b|length\s*:\s*128\s*[,}][^\n]*AES|AES[^\n]*length\s*:\s*128\b|algorithms\.AES128|\baes128gcm\b/i, note: 'AES-128 keeps 64-bit security against Grover; use AES-256' },
	// Cipher names are matched lower-case and without the bare two-letter
	// aliases ('bf', 'des'), which collide with country codes and other data.
	{ id: 'sym.broken-cipher', cls: 'sym', re: /['"`](des-ede3?|des-ede3?-cbc|des-cbc|des-ecb|rc4|rc4-40|rc2-cbc|bf-cbc|bf-ecb|blowfish)['"`]|\bcreateCipher\s*\(|\bcreateDecipher\s*\(/, note: 'DES / RC4 / Blowfish, or createCipher (no IV, MD5 key derivation)' },
	{ id: 'sym.weak-mac', cls: 'sym', re: /createHmac\s*\(\s*['"](md5|sha1)['"]|hmac\.new\([^)]*hashlib\.(md5|sha1)/i, note: 'HMAC over MD5 / SHA-1 (check it is not a vendor-mandated scheme)' },

	// ── sig: application-issued signatures (planned migration) ────────────────
	{ id: 'sig.jwt-asym', cls: 'sig', re: /algorithms?\s*:\s*\[?\s*['"](RS|ES|PS)(256|384|512)['"]|\balg\s*:\s*['"](RS|ES|PS)(256|384|512)|\balg\s*:\s*['"]EdDSA['"]|setProtectedHeader\(\s*\{\s*alg\s*:\s*['"](RS|ES|PS|Ed)/, note: 'JWT / JWS signed with RSA, ECDSA or EdDSA' },
	{ id: 'sig.lib-sign', cls: 'sig', re: /\bnacl\.sign(?:\.detached)?\s*\(|\b(?:ed25519|ed448|secp256k1|p256|p384|p521)\.sign(?:Async)?\s*\(/, files: /\.(m?[jt]sx?|cjs)$/, note: 'Ed25519 / ECDSA signature through tweetnacl or @noble/curves' },
	{ id: 'sig.node-sign', cls: 'sig', re: /crypto\.sign\s*\(\s*(null|undefined|['"])|createSign\s*\(|generateKeyPairSync\s*\(\s*['"](ed25519|ec|rsa)['"]|subtle\.sign\s*\(\s*\{?\s*(name\s*:\s*)?['"](ECDSA|Ed25519|RSASSA|RSA-PSS)/, note: 'application signature with ed25519 / ECDSA / RSA' },

	// ── chain: fixed by the protocol, not the app ─────────────────────────────
	{ id: 'chain.solana', cls: 'chain', re: /@solana\/web3\.js|@solana\/kit|solana_sdk|solana-sdk|anchor_lang|@coral-xyz\/anchor|^\s*from\s+solders[\s.]|\bKeypair\.(?:generate|fromSecretKey|fromSeed)\s*\(/, note: 'Solana ed25519 keys: post-quantum only through a Solana protocol change' },
	{ id: 'chain.evm', cls: 'chain', re: /from\s+['"](ethers|viem|web3)(\/[\w/-]+)?['"]|require\(\s*['"](ethers|viem|web3)(\/[\w/-]+)?['"]\s*\)|\bethers\.Wallet\b|privateKeyToAccount\s*\(|^\s*from\s+(eth_account|web3)\s+import\b/, note: 'EVM secp256k1 keys: post-quantum only through a protocol change' },
	{ id: 'chain.hd-wallet', cls: 'chain', re: /from\s+['"](bip39|@scure\/bip39|@scure\/bip32|bip32|ed25519-hd-key|micro-key-producer\/slip10\.js)['"]|require\(\s*['"](bip39|bip32|ed25519-hd-key)['"]\s*\)/, note: 'BIP-39 / BIP-32 / SLIP-10 wallet seed derivation for chain keys' },
];

// A deliberate, documented exception: `pq-allow: <reason>` on the line. The
// check-rules diff guard honours the same marker. Allowed hits are still
// reported, but they do not count toward a repo's verdict.
export const PQ_ALLOW = /pq-allow:\s*\S/;

// Each rule is matched line by line, so drop the g and m flags once and reuse
// the compiled pattern; the check-rules diff guard calls scanText per added line.
const LINE_RE = new WeakMap();
function lineRegex(rule) {
	let re = LINE_RE.get(rule);
	if (!re) {
		re = new RegExp(rule.re.source, rule.re.flags.replace('g', '').replace('m', ''));
		LINE_RE.set(rule, re);
	}
	return re;
}

/**
 * Scan one file's text. Pure.
 * @param {string} relPath path relative to the repo root (posix separators)
 * @param {string} text
 * @returns {{ rule: string, cls: string, line: number, text: string, note: string }[]}
 */
export function scanText(relPath, text) {
	const hits = [];
	const lines = text.split(/\r?\n/);
	for (const rule of RULES) {
		if (rule.files && !rule.files.test(relPath)) continue;
		if (!rule.files && !CODE.test(relPath) && !CONFIG.test(relPath)) continue;
		const re = lineRegex(rule);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			if (line.length > 2000) continue;
			const m = line.match(re);
			if (!m) continue;
			if (rule.check && !rule.check(m, line)) continue;
			hits.push({ rule: rule.id, cls: rule.cls, line: i + 1, text: line.trim().slice(0, 200), note: rule.note, allowed: PQ_ALLOW.test(line) });
		}
	}
	return hits;
}

function looksMinified(text) {
	const lines = text.split('\n');
	if (lines.length < 3 && text.length > 5000) return true;
	return text.length / Math.max(lines.length, 1) > 400;
}

function isVendoredLib(dir) {
	try {
		const entries = fs.readdirSync(dir);
		return entries.some((e) => LIB_VENDOR_MARKERS.includes(e)) || entries.length === 0;
	} catch {
		return true;
	}
}

/**
 * Walk a checkout and scan every source and config file.
 * @param {string} root
 * @returns {{ files: number, hits: (ReturnType<typeof scanText>[number] & { file: string })[] }}
 */
export function scanRepo(root) {
	const out = [];
	let files = 0;
	const walk = (dir) => {
		let entries;
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			const abs = path.join(dir, e.name);
			if (e.isSymbolicLink()) continue;
			if (e.isDirectory()) {
				if (SKIP_DIRS.has(e.name) && !(e.name === 'lib' && !isVendoredLib(abs))) continue;
				walk(abs);
				continue;
			}
			const rel = path.relative(root, abs).split(path.sep).join('/');
			if (!CODE.test(rel) && !CONFIG.test(rel)) continue;
			if (/\.min\.[cm]?js$|\.d\.ts$|\.map$|(^|\/)(package-lock|yarn\.lock|pnpm-lock)/.test(rel)) continue;
			let st;
			try {
				st = fs.statSync(abs);
			} catch {
				continue;
			}
			if (st.size > MAX_BYTES) continue;
			const text = fs.readFileSync(abs, 'utf8');
			if (CODE.test(rel) && looksMinified(text)) continue;
			files++;
			for (const h of scanText(rel, text)) out.push({ file: rel, ...h });
		}
	};
	walk(root);
	return { files, hits: out };
}

/**
 * Collapse hits into a per-class verdict for a repo.
 * `action` is what the repo needs: 'fix' when it controls classical key
 * establishment, a TLS setting or runtime that blocks ML-KEM, or sub-256-bit
 * symmetric crypto; 'plan' when it only issues classical signatures;
 * 'chain-only' when its only exposure is wallet keys; 'none' otherwise.
 * Hits marked pq-allow are counted under 'allowed' and never set the action.
 */
export function summarize(hits) {
	const by = {};
	for (const h of hits) (by[h.allowed ? 'allowed' : h.cls] ||= []).push(h);
	const counts = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length]));
	let action = 'none';
	if (by.kex || by.tls || by.runtime || by.sym) action = 'fix';
	else if (by.sig) action = 'plan';
	else if (by.chain) action = 'chain-only';
	return { action, counts };
}
