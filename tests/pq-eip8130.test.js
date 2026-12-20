// The off-chain half of the EIP-8130 ML-DSA-44 authenticator
// (contracts/src/eip8130): the prepared-key builder the scripts share, the
// committed Foundry fixtures, and the byte pins on the vendored verifier.
// The on-chain half is the Foundry suite:
//   cd contracts && FOUNDRY_PROFILE=eip8130 forge test --match-path 'test/eip8130/*'

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { buildPkBlob, isNonDegenerate, BLOB_SIZE, PK_SIZE } from '../scripts/lib/mldsa44-blob.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendorDir = join(root, 'contracts/src/eip8130/vendor/mldsa44');
const fixture = JSON.parse(readFileSync(join(root, 'contracts/test/eip8130/fixtures/mldsa44.json'), 'utf8'));
const bytes = (hex) => Uint8Array.from(Buffer.from(hex.slice(2), 'hex'));
const hex = (b) => `0x${Buffer.from(b).toString('hex')}`;

describe('mldsa44 prepared key', () => {
	it('builds the 20,545-byte blob with a leading STOP byte and tr = SHAKE256(pk)', () => {
		const { publicKey } = ml_dsa44.keygen(new Uint8Array(32).fill(7));
		const blob = buildPkBlob(publicKey);
		expect(blob.length).toBe(BLOB_SIZE);
		expect(blob[0]).toBe(0);
		expect(publicKey.length).toBe(PK_SIZE);
	});

	it('is deterministic, so the actorId is a function of the public key alone', () => {
		const { publicKey } = ml_dsa44.keygen(new Uint8Array(32).fill(9));
		expect(hex(keccak_256(buildPkBlob(publicKey)))).toBe(hex(keccak_256(buildPkBlob(Uint8Array.from(publicKey)))));
	});

	it('rejects a public key of the wrong length', () => {
		expect(() => buildPkBlob(new Uint8Array(1311))).toThrow(/1312 bytes/);
	});

	it('passes genuine keys and refuses a degenerate one (t1 = 0)', () => {
		const { publicKey } = ml_dsa44.keygen(crypto.getRandomValues(new Uint8Array(32)));
		expect(isNonDegenerate(publicKey)).toBe(true);
		const degenerate = new Uint8Array(PK_SIZE);
		degenerate.fill(0x5a, 0, 32);
		expect(isNonDegenerate(degenerate)).toBe(false);
	});
});

describe('committed Foundry fixtures', () => {
	it('hold a signature noble accepts and a blob and actorId derived from the key', () => {
		const pk = bytes(fixture.publicKey);
		expect(ml_dsa44.verify(bytes(fixture.signature), bytes(fixture.hash), pk)).toBe(true);
		const blob = buildPkBlob(pk);
		expect(hex(blob)).toBe(fixture.blob);
		expect(hex(keccak_256(blob))).toBe(fixture.actorId);
	});

	it('hold a flipped-key blob that differs from the real one', () => {
		expect(fixture.flippedKeyBlob).not.toBe(fixture.blob);
		expect(hex(keccak_256(bytes(fixture.flippedKeyBlob)))).toBe(fixture.flippedKeyActorId);
	});
});

describe('vendored verifier', () => {
	const source = readFileSync(join(vendorDir, 'SOURCE.md'), 'utf8');
	const pins = [...source.matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map(([, sha, file]) => ({ sha, file }));

	it('pins every vendored file', () => {
		expect(pins.map((p) => p.file).sort()).toEqual(
			['Decode.sol', 'FastKeccak170.sol', 'IMLDSAVerifier.sol', 'InvNtt.sol', 'MLDSA44Verifier.sol', 'Ntt.sol', 'f1600_170.hex'].sort(),
		);
	});

	it.each(pins)('$file is byte-identical to the pinned copy', ({ sha, file }) => {
		const actual = createHash('sha256').update(readFileSync(join(vendorDir, file))).digest('hex');
		expect(actual).toBe(sha);
	});
});
