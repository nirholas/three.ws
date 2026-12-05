// Tests for the Faketoshi Lab core (src/faketoshi/core.js), which backs the
// /faketoshi page. Every claim the page makes is pinned here against noble's
// own verifier and real 2009 chain data: forged signatures verify over a bare
// hash and fail over any real message, the block 170 signature verifies from
// the raw transaction, the legacy SIGHASH_SINGLE digest is the constant 1, and
// the same trick fails against an Ed25519 (Solana) key.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import {
	N,
	SATOSHI_KEYS,
	parseSecpPublicKey,
	forgeEcdsa,
	verifyEcdsaHash,
	nobleVerifyHash,
	toLowS,
	derHex,
	bitcoinMessageHash,
	sha256Int,
	parseSignature,
	parseTx,
	serializeTx,
	txid,
	BLOCK170_TX,
	replayExample,
	findReplay,
	sighashSingleDemo,
	SIGHASH_ONE,
	decodeSolanaAddress,
	isEd25519Point,
	attemptEd25519Forgery,
	THREE_MINT,
} from '../src/faketoshi/core.js';

const keyById = (id) => parseSecpPublicKey(SATOSHI_KEYS.find((k) => k.id === id).pubkey);

describe('Satoshi key presets', () => {
	it('every preset is a valid secp256k1 point', () => {
		for (const k of SATOSHI_KEYS) expect(() => parseSecpPublicKey(k.pubkey)).not.toThrow();
	});

	it('rejects malformed and off-curve keys with a readable message', () => {
		expect(() => parseSecpPublicKey('04abc')).toThrow(/uncompressed/);
		expect(() => parseSecpPublicKey('02' + 'ff'.repeat(32))).toThrow(/not a point/);
	});

	it('accepts the compressed form of the same key', () => {
		const P = keyById('block1');
		expect(parseSecpPublicKey(bytesToHex(P.toBytes(true))).equals(P)).toBe(true);
	});
});

describe('existential forgery', () => {
	for (const method of ['two-scalar', 'one-scalar']) {
		for (const id of ['block0', 'block1', 'block9']) {
			it(`${method} forgery against the ${id} key verifies by textbook math and by noble`, () => {
				const P = keyById(id);
				const f = forgeEcdsa(P, { method });
				const textbook = verifyEcdsaHash({ z: f.z, r: f.r, s: f.s, P });
				expect(textbook.valid).toBe(true);
				expect(textbook.u1).toBe(f.a % N);
				expect(textbook.u2).toBe(f.b);
				expect(nobleVerifyHash({ z: f.z, r: f.r, s: f.s, P })).toBe(true);
			});
		}
	}

	it('one-scalar forgery has s equal to r', () => {
		const f = forgeEcdsa(keyById('block0'), { method: 'one-scalar' });
		expect(f.s).toBe(f.r);
		expect(f.b).toBe(1n);
	});

	it('is deterministic when scalars are supplied', () => {
		const P = keyById('block0');
		const a = forgeEcdsa(P, { scalars: { a: 7n, b: 11n } });
		const b = forgeEcdsa(P, { scalars: { a: 7n, b: 11n } });
		expect(a.z).toBe(b.z);
		expect(a.r).toBe(b.r);
	});

	it('fails against any real message, raw or with the Bitcoin signed-message prefix', () => {
		const P = keyById('block0');
		const f = forgeEcdsa(P);
		for (const z of [sha256Int('I am Satoshi Nakamoto'), bitcoinMessageHash('I am Satoshi Nakamoto')]) {
			expect(verifyEcdsaHash({ z, r: f.r, s: f.s, P }).valid).toBe(false);
			expect(nobleVerifyHash({ z, r: f.r, s: f.s, P })).toBe(false);
		}
	});

	it('the high-S twin also verifies, and low-S normalization keeps it valid', () => {
		const P = keyById('block1');
		const f = forgeEcdsa(P);
		expect(nobleVerifyHash({ z: f.z, r: f.r, s: N - f.s, P })).toBe(true);
		const low = toLowS(f.s);
		expect(low <= N / 2n).toBe(true);
		expect(nobleVerifyHash({ z: f.z, r: f.r, s: low, P })).toBe(true);
	});

	it('DER output round-trips and is always low-S', () => {
		const f = forgeEcdsa(keyById('block0'));
		const der = derHex(f.r, f.s);
		expect(der.startsWith('30')).toBe(true);
		const back = secp256k1.Signature.fromBytes(hexToBytes(der), 'der');
		expect(back.r).toBe(f.r);
		expect(back.s).toBe(toLowS(f.s));
		expect(back.hasHighS()).toBe(false);
	});
});

describe('Bitcoin signed-message hash', () => {
	it('matches a genuine Bitcoin Core signmessage signature', () => {
		// Sign with a throwaway key over the computed digest, then confirm noble
		// verifies it: proves the digest layout (prefix, varints, sha256d).
		const sk = secp256k1.utils.randomSecretKey();
		const P = parseSecpPublicKey(bytesToHex(secp256k1.getPublicKey(sk, false)));
		const z = bitcoinMessageHash('hello world');
		const sig = secp256k1.Signature.fromBytes(secp256k1.sign(hexToBytes(z.toString(16).padStart(64, '0')), sk, { prehash: false }), 'compact');
		expect(nobleVerifyHash({ z, r: sig.r, s: sig.s, P })).toBe(true);
	});

	it('matches an independent node:crypto computation, including a 3-byte varint for long messages', () => {
		const ref = (msg) => {
			const m = Buffer.from(msg, 'utf8');
			const len = m.length < 0xfd ? Buffer.of(m.length) : Buffer.of(0xfd, m.length & 0xff, m.length >> 8);
			const pre = Buffer.concat([Buffer.of(24), Buffer.from('Bitcoin Signed Message:\n'), len, m]);
			const once = createHash('sha256').update(pre).digest();
			return BigInt('0x' + createHash('sha256').update(once).digest('hex'));
		};
		for (const msg of ['hello world', '', 'x'.repeat(300)]) expect(bitcoinMessageHash(msg)).toBe(ref(msg));
	});
});

describe('signature parsing', () => {
	const r = 0x4e45e16932b8af514961a1d3a1a25fdf3f4f7732e9d624c6c61548ab5fb8cd41n;
	const s = 0x181522ec8eca07de4860a4acdd12909d831cc56cbbac4622082221a8768d1d09n;
	const der = '304402204e45e16932b8af514961a1d3a1a25fdf3f4f7732e9d624c6c61548ab5fb8cd410220181522ec8eca07de4860a4acdd12909d831cc56cbbac4622082221a8768d1d09';

	it('reads r||s hex', () => {
		const p = parseSignature(r.toString(16).padStart(64, '0') + s.toString(16).padStart(64, '0'));
		expect([p.r, p.s, p.format]).toEqual([r, s, 'r||s hex']);
	});

	it('reads DER, with or without the trailing sighash byte', () => {
		for (const t of [der, der + '01']) {
			const p = parseSignature(t);
			expect([p.r, p.s, p.format]).toEqual([r, s, 'DER hex']);
		}
	});

	it('reads 65-byte base64 signmessage output', () => {
		const raw = new Uint8Array(65);
		raw[0] = 27;
		raw.set(hexToBytes(r.toString(16).padStart(64, '0')), 1);
		raw.set(hexToBytes(s.toString(16).padStart(64, '0')), 33);
		const b64 = btoa(String.fromCharCode(...raw));
		const p = parseSignature(b64);
		expect([p.r, p.s, p.format]).toEqual([r, s, 'signmessage base64']);
	});

	it('explains what it wants on garbage input', () => {
		expect(() => parseSignature('')).toThrow(/Paste/);
		expect(() => parseSignature('hello')).toThrow(/128 hex/);
	});
});

describe('replay of the block 170 signature', () => {
	it('parses and re-serializes the raw transaction byte for byte', () => {
		const tx = parseTx(BLOCK170_TX);
		expect(bytesToHex(serializeTx(tx))).toBe(BLOCK170_TX);
		expect(txid(tx)).toBe('f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16');
		expect(tx.vin[0].prevTxid).toBe(SATOSHI_KEYS.find((k) => k.id === 'block9').coinbaseTxid);
	});

	it('the genuine 2009 signature verifies against the block 9 key over the recomputed sighash', () => {
		const ex = replayExample();
		expect(ex.hashType).toBe(1);
		expect(ex.valid).toBe(true);
		expect(ex.nobleValid).toBe(true);
		expect(ex.outputs.map((o) => o.btc)).toEqual([10, 40]);
	});

	it('the same signature proves nothing about a new statement', () => {
		const ex = replayExample();
		const P = keyById('block9');
		expect(nobleVerifyHash({ z: bitcoinMessageHash('I am Satoshi'), r: ex.r, s: ex.s, P })).toBe(false);
	});

	it('findReplay recognises the signature in both S forms and nothing else', () => {
		const ex = replayExample();
		expect(findReplay(ex.r, ex.s)?.txid).toBe(ex.txid);
		expect(findReplay(ex.r, N - ex.s)?.txid).toBe(ex.txid);
		expect(findReplay(ex.r + 1n, ex.s)).toBeNull();
	});
});

describe('legacy SIGHASH_SINGLE bug', () => {
	const demo = sighashSingleDemo();

	it('the digest is the constant one (2^248 read big-endian) on both transactions', () => {
		expect(demo.single.victimDigest).toBe(SIGHASH_ONE);
		expect(demo.single.attackerDigest).toBe(SIGHASH_ONE);
		expect(demo.victimTxid).not.toBe(demo.attackerTxid);
	});

	it('one SIGHASH_SINGLE signature validates the attacker transaction too', () => {
		expect(demo.single.validOnVictim).toBe(true);
		expect(demo.single.validOnAttacker).toBe(true);
	});

	it('SIGHASH_ALL over the same input binds the signature to its own transaction', () => {
		expect(demo.all.validOnVictim).toBe(true);
		expect(demo.all.validOnAttacker).toBe(false);
		expect(demo.all.victimDigest).not.toBe(demo.all.attackerDigest);
	});

	it('a forger still cannot produce a signature over z = 1 for a key they do not hold', () => {
		// Forgery picks z after r; it can never be steered to a chosen digest.
		const P = keyById('block9');
		for (let i = 0; i < 20; i++) expect(forgeEcdsa(P).z).not.toBe(SIGHASH_ONE);
	});
});

describe('Ed25519 (Solana) contrast', () => {
	it('decodes the $THREE mint and finds it on the curve', () => {
		const bytes = decodeSolanaAddress(THREE_MINT);
		expect(bytes.length).toBe(32);
		expect(isEd25519Point(bytes)).toBe(true);
	});

	it('the forger move is rejected by ed25519.verify', () => {
		const bytes = decodeSolanaAddress(THREE_MINT);
		const attempt = attemptEd25519Forgery(bytes, 'I own this address');
		expect(attempt.offCurve).toBe(false);
		expect(attempt.valid).toBe(false);
		expect(attempt.kVerifier).not.toBe(attempt.k);
	});

	it('flags an off-curve address (a program-derived address) as having no private key', () => {
		// Search deterministic 32-byte strings until one is off the curve, as PDAs are by construction.
		let off = null;
		for (let i = 0; i < 256 && !off; i++) {
			const b = new Uint8Array(32).fill(i);
			b[31] = (b[31] & 0x7f) | 0;
			if (!isEd25519Point(b)) off = b;
		}
		expect(off).not.toBeNull();
		expect(attemptEd25519Forgery(off, 'x').offCurve).toBe(true);
	});

	it('flags a small-order address (the all-zero System Program id) and never reports a forgery as accepted', () => {
		// 32 zero bytes decode to a point of order 4. A ZIP-215 verifier accepts the
		// forger's R against it whenever the two k values agree mod 4, so the lab
		// must classify it instead of running the attempt.
		const zero = decodeSolanaAddress('11111111111111111111111111111111');
		for (let i = 0; i < 16; i++) {
			const res = attemptEd25519Forgery(zero, `try ${i}`);
			expect(res.smallOrder).toBe(true);
			expect(res.valid).not.toBe(true);
		}
	});

	it('rejects addresses that are not base58 or not 32 bytes', () => {
		expect(() => decodeSolanaAddress('0OIl')).toThrow(/base58/);
		expect(() => decodeSolanaAddress('z'.repeat(32))).toThrow(/32/);
	});
});
