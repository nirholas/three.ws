#!/usr/bin/env node
// Checksums and detached signatures for the hosted CLI scripts (public/cli/*.sh),
// so anyone piping them to a shell can verify first. Two independent signatures:
// ed25519 (every verifier has it) and ML-DSA-87 (FIPS 204, the CNSA 2.0
// post-quantum signature), so the scripts stay verifiable if either scheme falls.
//
//   node scripts/sign-cli-scripts.mjs --init [--out <dir>]      make the ed25519 keypair; public half: public/cli/signing-key.pem
//   node scripts/sign-cli-scripts.mjs --init-pq [--out <dir>]   make the ML-DSA-87 keypair; public half: public/cli/signing-key-mldsa87.pem
//   node scripts/sign-cli-scripts.mjs                           sign every script with both keys
//   node scripts/sign-cli-scripts.mjs --check                   verify checksums and signatures against the committed public keys (no secret needed)
//   node scripts/sign-cli-scripts.mjs --sign-pq-only            add ML-DSA-87 signatures to scripts whose ed25519 signatures already verify
//
// Keys: THREE_WS_CLI_SIGNING_KEY / --key <file> (ed25519 PEM) and
// THREE_WS_CLI_SIGNING_KEY_MLDSA87 / --pq-key <file> (ML-DSA-87 PEM).
//
// For each public/cli/<name>.sh this writes <name>.sh.sha256 (sha256sum format),
// <name>.sh.sig (raw 64-byte ed25519 signature of the file's exact bytes) and,
// once signing-key-mldsa87.pem is committed, <name>.sh.sig.mldsa87 (raw 4627-byte
// pure ML-DSA-87 signature, empty context, verifiable with OpenSSL 3.5+). When
// the ML-DSA-87 public key is committed, --check requires both signatures, so the
// post-quantum one can never silently go stale. Private keys never live in the
// repo; keep them in Secret Manager or on the release machine.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'public', 'cli');
const PUB = path.join(DIR, 'signing-key.pem');
const PQ_PUB_NAME = 'signing-key-mldsa87.pem';
const PQ_SIG_EXT = '.sig.mldsa87';
const PQ_ALG = 'ml-dsa-87';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

const scripts = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.sh')).sort();
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function fingerprint(pubPem) {
	const der = crypto.createPublicKey(pubPem).export({ type: 'spki', format: 'der' });
	return sha256(der);
}

function init({ alg, pubName, keyName }) {
	const outDir = path.resolve(value('--out') || path.join(process.env.HOME || '.', '.config', 'three-ws-release'));
	const keyFile = path.join(outDir, keyName);
	const pubFile = path.join(DIR, pubName);
	if (fs.existsSync(keyFile) || fs.existsSync(pubFile)) {
		console.error(`refusing to replace an existing key (${fs.existsSync(keyFile) ? keyFile : pubFile}); rotate on purpose by deleting it first`);
		return 1;
	}
	const { publicKey, privateKey } = crypto.generateKeyPairSync(alg);
	fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
	fs.writeFileSync(pubFile, publicKey.export({ type: 'spki', format: 'pem' }));
	console.log(`private key: ${keyFile} (keep it out of the repo)\npublic key:  ${path.relative(ROOT, pubFile)}\nfingerprint: ${fingerprint(fs.readFileSync(pubFile, 'utf8'))}`);
	return 0;
}

const readKeyPem = (envName, flagName) => process.env[envName] || (value(flagName) && fs.readFileSync(value(flagName), 'utf8')) || null;

/**
 * Load a private key and prove it is the one whose public half is committed.
 * @returns {crypto.KeyObject}
 */
export function matchingPrivateKey(pem, pubPem, alg) {
	const key = crypto.createPrivateKey(pem);
	if (key.asymmetricKeyType !== alg) throw new Error(`expected an ${alg} private key, got ${key.asymmetricKeyType}`);
	if (fingerprint(crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' })) !== fingerprint(pubPem)) {
		throw new Error(`that ${alg} private key does not match the committed public key`);
	}
	return key;
}

/**
 * Write checksums and signatures for every script in dir. ed25519Key may be
 * null only with pqOnly, which refuses any script whose existing ed25519
 * signature or checksum does not verify (the bytes must be the signed ones).
 */
export function signDir(dir, { ed25519Key, mldsaKey, pqOnly = false }) {
	const names = fs.readdirSync(dir).filter((f) => f.endsWith('.sh')).sort();
	if (pqOnly) {
		const stale = verifyAll(dir, { requirePq: false });
		if (stale.length) throw new Error(`ed25519 signatures must verify before adding ML-DSA-87 ones:\n  ${stale.join('\n  ')}`);
	}
	for (const name of names) {
		const bytes = fs.readFileSync(path.join(dir, name));
		if (!pqOnly) {
			fs.writeFileSync(path.join(dir, `${name}.sha256`), `${sha256(bytes)}  ${name}\n`);
			fs.writeFileSync(path.join(dir, `${name}.sig`), crypto.sign(null, bytes, ed25519Key));
		}
		if (mldsaKey) fs.writeFileSync(path.join(dir, `${name}${PQ_SIG_EXT}`), crypto.sign(null, bytes, mldsaKey));
	}
	return names;
}

function sign({ pqOnly }) {
	const pqPubFile = path.join(DIR, PQ_PUB_NAME);
	const hasPq = fs.existsSync(pqPubFile);
	const edPem = readKeyPem('THREE_WS_CLI_SIGNING_KEY', '--key');
	const pqPem = readKeyPem('THREE_WS_CLI_SIGNING_KEY_MLDSA87', '--pq-key');
	if (!pqOnly && !edPem) {
		console.error('no ed25519 signing key: set THREE_WS_CLI_SIGNING_KEY to the PEM text, or pass --key <file>');
		return 1;
	}
	if (hasPq && !pqPem) {
		console.error(`${PQ_PUB_NAME} is committed, so every signing run must also produce the ML-DSA-87 signature: set THREE_WS_CLI_SIGNING_KEY_MLDSA87, or pass --pq-key <file>`);
		return 1;
	}
	if (pqOnly && !hasPq) {
		console.error(`--sign-pq-only needs public/cli/${PQ_PUB_NAME}; make it with --init-pq`);
		return 1;
	}
	let names;
	try {
		const ed25519Key = edPem ? matchingPrivateKey(edPem, fs.readFileSync(PUB, 'utf8'), 'ed25519') : null;
		const mldsaKey = hasPq ? matchingPrivateKey(pqPem, fs.readFileSync(pqPubFile, 'utf8'), PQ_ALG) : null;
		names = signDir(DIR, { ed25519Key, mldsaKey, pqOnly });
	} catch (err) {
		console.error(err.message);
		return 1;
	}
	for (const name of names) console.log(`signed ${name}${pqOnly ? ' (ML-DSA-87 added)' : hasPq ? ' (ed25519 + ML-DSA-87)' : ' (ed25519)'}`);
	return 0;
}

/**
 * Problems with the committed checksums and signatures; an empty list means all
 * good. ML-DSA-87 signatures are required whenever its public key is committed
 * (requirePq: false is only for --sign-pq-only, which checks ed25519 first).
 */
export function verifyAll(dir = DIR, { requirePq = true } = {}) {
	const problems = [];
	let pub;
	try {
		pub = crypto.createPublicKey(fs.readFileSync(path.join(dir, 'signing-key.pem')));
	} catch (err) {
		return [`cannot read signing-key.pem: ${err.message}`];
	}
	let pqPub = null;
	const pqPubFile = path.join(dir, PQ_PUB_NAME);
	if (requirePq && fs.existsSync(pqPubFile)) {
		try {
			pqPub = crypto.createPublicKey(fs.readFileSync(pqPubFile));
		} catch (err) {
			return [`cannot read ${PQ_PUB_NAME}: ${err.message}`];
		}
		if (pqPub.asymmetricKeyType !== PQ_ALG) return [`${PQ_PUB_NAME} holds a ${pqPub.asymmetricKeyType} key, not ${PQ_ALG}`];
	}
	const names = fs.readdirSync(dir).filter((f) => f.endsWith('.sh')).sort();
	if (!names.length) problems.push('no scripts found');
	for (const name of names) {
		const bytes = fs.readFileSync(path.join(dir, name));
		let sum = '';
		try { sum = fs.readFileSync(path.join(dir, `${name}.sha256`), 'utf8').trim(); } catch { problems.push(`${name}.sha256 is missing`); }
		if (sum && sum !== `${sha256(bytes)}  ${name}`) problems.push(`${name}.sha256 does not match the file; re-run npm run sign:cli`);
		let sig = null;
		try { sig = fs.readFileSync(path.join(dir, `${name}.sig`)); } catch { problems.push(`${name}.sig is missing`); }
		if (sig && !crypto.verify(null, bytes, pub, sig)) problems.push(`${name}.sig is not a valid signature of the file; re-run npm run sign:cli`);
		if (pqPub) {
			let pqSig = null;
			try { pqSig = fs.readFileSync(path.join(dir, `${name}${PQ_SIG_EXT}`)); } catch { problems.push(`${name}${PQ_SIG_EXT} is missing`); }
			if (pqSig && !crypto.verify(null, bytes, pqPub, pqSig)) problems.push(`${name}${PQ_SIG_EXT} is not a valid ML-DSA-87 signature of the file; re-run npm run sign:cli`);
		}
	}
	return problems;
}

function check() {
	const problems = verifyAll();
	for (const p of problems) console.error(p);
	if (!problems.length) {
		const pqPubFile = path.join(DIR, PQ_PUB_NAME);
		const pq = fs.existsSync(pqPubFile) ? ` + ML-DSA-87 key ${fingerprint(fs.readFileSync(pqPubFile, 'utf8')).slice(0, 16)}` : '';
		console.log(`${scripts().length} script(s) verified, ed25519 key ${fingerprint(fs.readFileSync(PUB, 'utf8')).slice(0, 16)}${pq}`);
	}
	return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = flag('--init')
		? init({ alg: 'ed25519', pubName: 'signing-key.pem', keyName: 'cli-signing-key.pem' })
		: flag('--init-pq')
			? init({ alg: PQ_ALG, pubName: PQ_PUB_NAME, keyName: 'cli-signing-key-mldsa87.pem' })
			: flag('--check')
				? check()
				: sign({ pqOnly: flag('--sign-pq-only') });
}
