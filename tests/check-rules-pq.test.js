// pq-allow-file: the post-quantum scanner's own rule table and fixtures; these strings are detection patterns, not cryptography this code performs
// check-rules also refuses changes that weaken post-quantum protection: a line
// added to the repo that turns on legacy TLS, pins key exchange to classical
// groups, moves a container to a runtime without ML-KEM, picks a sub-256-bit or
// broken cipher, or performs classical key establishment in code. The rules
// themselves are pq-scan's (tests/pq-scan.test.js); this pins the diff guard:
// which classes block, the pq-allow escape hatch, and the exempt paths.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPTS = path.resolve(import.meta.dirname, '..', 'scripts');

let repo;
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const run = (...args) => spawnSync(process.execPath, ['scripts/check-rules.mjs', ...args], { cwd: repo, encoding: 'utf8' });
const write = (rel, body) => {
	mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
	writeFileSync(path.join(repo, rel), body);
};

beforeEach(() => {
	repo = mkdtempSync(path.join(tmpdir(), 'check-rules-pq-'));
	git('init', '-q');
	git('config', 'user.email', 'test@example.invalid');
	git('config', 'user.name', 'test');
	mkdirSync(path.join(repo, 'scripts', 'lib'), { recursive: true });
	copyFileSync(path.join(SCRIPTS, 'check-rules.mjs'), path.join(repo, 'scripts', 'check-rules.mjs'));
	copyFileSync(path.join(SCRIPTS, 'lib', 'pq-scan.mjs'), path.join(repo, 'scripts', 'lib', 'pq-scan.mjs'));
	write('Dockerfile', 'FROM node:24-slim\n');
	write('server.js', "import https from 'node:https';\n");
	git('add', '.');
	git('commit', '-q', '-m', 'test: seed repository');
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('check-rules post-quantum downgrade guard', () => {
	it('blocks a container moved to a Node runtime without ML-KEM', () => {
		write('Dockerfile', 'FROM node:20-slim\n');
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/Dockerfile:1\s+\[pq-downgrade\]/);
		expect(r.stderr).toMatch(/runtime\.node-image/);
	});

	it('blocks legacy TLS and key exchange pinned to classical groups', () => {
		write('server.js', "import https from 'node:https';\nexport const opts = { minVersion: 'TLSv1', ecdhCurve: 'X25519:P-256' };\n");
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/tls\.legacy-version/);
		expect(r.stderr).toMatch(/tls\.curves-pinned/);
	});

	it('blocks new classical key establishment and sub-256-bit ciphers in code', () => {
		write('crypto.js', "export const s = (a, b) => a.getSharedSecret(b);\nexport const c = (k, iv) => createCipheriv('aes-128-gcm', k, iv);\n");
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toMatch(/kex\.shared-secret/);
		expect(r.stderr).toMatch(/sym\.aes128/);
	});

	it('accepts a deliberate exception marked pq-allow on the line or the line above', () => {
		write('crypto.js', "// pq-allow: wraps a Solana key whose public half is already on-chain\nexport const s = (a, b) => a.getSharedSecret(b);\nexport const t = (a, b) => a.getSharedSecret(b); // pq-allow: same carrier\n");
		const r = run();
		expect(r.stderr).not.toMatch(/pq-downgrade/);
		expect(r.status).toBe(0);
	});

	it('does not count a bare pq-allow with no reason', () => {
		write('crypto.js', 'export const s = (a, b) => a.getSharedSecret(b); // pq-allow:\n');
		expect(run().status).toBe(1);
	});

	it('leaves prose about ECIES, vendor HMAC-SHA1, ML-KEM-capable runtimes and tests alone', () => {
		write('vault.js', '// The unlock key is delivered with ECIES over secp256k1.\nexport const sig = createHmac(\'sha1\', token);\n');
		write('Dockerfile', 'FROM node:22-bookworm-slim\n');
		write('tests/tls.test.js', "export const legacy = { minVersion: 'TLSv1' };\n");
		const r = run();
		expect(r.stderr).not.toMatch(/pq-downgrade/);
		expect(r.status).toBe(0);
	});
});
