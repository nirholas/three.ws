// pq-allow-file: the post-quantum scanner's own rule table and fixtures; these strings are detection patterns, not cryptography this code performs
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pqRows, pqSecuritySection, upsertPqSection, PQ_START, PQ_END } from '../scripts/lib/pq-security-section.mjs';
import { securityMd } from '../scripts/lib/repo-growth-kit.mjs';

let dir;
const write = (rel, text) => {
	const p = path.join(dir, rel);
	fs.mkdirSync(path.dirname(p), { recursive: true });
	fs.writeFileSync(p, text);
};
const areas = (d) => pqRows(d).map((r) => r[0]);

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-section-'));
});
afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

describe('pqRows', () => {
	it('states the Node engines range and that the tree holds no key code', () => {
		write('package.json', JSON.stringify({ name: 'x', engines: { node: '^22.20.0 || >=24.5.0' } }));
		write('src/index.js', 'export const add = (a, b) => a + b;\n');
		const rows = pqRows(dir);
		expect(rows.map((r) => r[0])).toEqual(['Transport (Node.js)', 'Keys and signatures']);
		expect(rows[0][1]).toContain('`^22.20.0 || >=24.5.0`');
	});

	it('maps Solana keys, tweetnacl signatures and wallet seeds to their own rows', () => {
		write('package.json', '{"name":"x"}');
		write('src/sign.js', "import nacl from 'tweetnacl';\nimport { Connection } from '@solana/web3.js';\nimport { mnemonicToSeedSync } from '@scure/bip39';\nexport const s = (m, k) => nacl.sign.detached(m, k);\n");
		const a = areas(dir);
		expect(a).toContain('Solana keys');
		expect(a).toContain('Application signatures');
		expect(a).toContain('Wallet seeds');
		expect(a).not.toContain('Keys and signatures');
	});

	it('names Go, Python and broken symmetric crypto', () => {
		write('go.mod', 'module x\n\ngo 1.24\n');
		write('tool/requirements.txt', 'requests\n');
		write('app.js', "crypto.createCipheriv('aes-128-gcm', key, iv);\n");
		const rows = pqRows(dir);
		expect(rows.find((r) => r[0] === 'Transport (Go)')[1]).toContain('Go 1.24');
		expect(rows.map((r) => r[0])).toEqual(expect.arrayContaining(['Transport (Python)', 'Symmetric crypto']));
	});

	it('describes verify-only code, post-quantum code and EVM typed-data signing', () => {
		write('src/verify.js', "import { createPublicKey, verify as cryptoVerify } from 'node:crypto';\n");
		write('src/pq.js', 'const ok = ml_dsa87.verify(pub, msg, sig);\n');
		write('src/wallet.js', "await provider.request({ method: 'eth_signTypedData_v4', params });\n");
		const rows = pqRows(dir);
		expect(rows.find((r) => r[0] === 'Signature verification')[1]).toContain('`src/verify.js`');
		expect(rows.find((r) => r[0] === 'Post-quantum algorithms')[1]).toContain('`src/pq.js`');
		expect(rows.map((r) => r[0])).toContain('EVM keys');
		expect(rows.map((r) => r[0])).not.toContain('Keys and signatures');
	});

	it('does not count a key pair made in a test fixture as shipped signing', () => {
		write('test/delegation.test.js', "const { privateKey } = generateKeyPairSync('ed25519');\n");
		expect(areas(dir)).toEqual(['Keys and signatures']);
	});

	it('ignores a documented pq-allow exception', () => {
		write('seal.js', 'const s = x25519.getSharedSecret(a, b); // pq-allow: seals a wallet key\n');
		expect(areas(dir)).not.toContain('Key exchange in code');
	});
});

describe('upsertPqSection', () => {
	const section = `${PQ_START}\nnew\n${PQ_END}`;
	it('appends the section when the policy has none', () => {
		expect(upsertPqSection('# Security\n\nReport privately.\n', section)).toBe(`# Security\n\nReport privately.\n\n${section}\n`);
	});
	it('keeps a hand-written section unless asked to replace it', () => {
		const text = `# Security\n\n${PQ_START}\nhand\n${PQ_END}\n`;
		expect(upsertPqSection(text, section)).toBe(text);
		expect(upsertPqSection(text, section, { replace: true })).toBe(`# Security\n\n${section}\n`);
	});
	it('preserves CRLF line endings', () => {
		const out = upsertPqSection('# Security\r\n\r\nReport.\r\n', section);
		expect(out).toContain(`${PQ_START}\r\nnew\r\n${PQ_END}\r\n`);
		expect(out.replace(/\r\n/g, '')).not.toContain('\n');
	});
});

describe('securityMd', () => {
	it('carries the generated section when given the checkout', () => {
		write('package.json', '{"name":"x"}');
		const md = securityMd({ name: 'x', dir });
		expect(md).toContain('github.com/nirholas/x/security/advisories/new');
		expect(md).toContain(pqSecuritySection(dir));
	});
	it('stays the plain policy without a checkout', () => {
		expect(securityMd({ name: 'x' })).not.toContain(PQ_START);
	});
});
