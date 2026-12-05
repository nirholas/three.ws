/**
 * Faketoshi Lab core: every number the /faketoshi page shows comes from here.
 *
 * Pure functions over @noble/curves and @noble/hashes, no DOM, so the same
 * code runs in the page and in tests/faketoshi.test.js. Four ideas live here:
 *
 *  1. Existential forgery of ECDSA against a known public key when the
 *     verifier accepts a bare hash (two constructions: the two-scalar one from
 *     albacorelabs/FakeToshi and the one-scalar R = P + aG variant).
 *  2. Replay: a genuine 2009 Satoshi signature lifted from block 170, which
 *     verifies against the block 9 key because it signs a real transaction.
 *  3. The legacy SIGHASH_SINGLE bug, where the signed digest is the constant 1
 *     and one signature fits every transaction that triggers it.
 *  4. Why the same trick fails against an Ed25519 (Solana) key.
 *
 * Every verdict is double-checked by noble's own verifier, so the page never
 * rests on math it wrote itself.
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, concatBytes, utf8ToBytes, randomBytes } from '@noble/hashes/utils.js';
import bs58 from 'bs58';

const Point = secp256k1.Point;
const G = Point.BASE;
/** secp256k1 group order. */
export const N = Point.Fn.ORDER;
const EPoint = ed25519.Point;
/** Ed25519 prime-order subgroup order. */
export const L = EPoint.Fn.ORDER;

const mod = (a, m) => ((a % m) + m) % m;
const inv = (a, m) => {
	let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
	while (r1) {
		const q = r0 / r1;
		[r0, r1] = [r1, r0 - q * r1];
		[s0, s1] = [s1, s0 - q * s1];
	}
	if (r0 !== 1n) throw new Error('value has no inverse');
	return mod(s0, m);
};

/** 64-char lowercase hex of a non-negative bigint. */
export const toHex32 = (n) => n.toString(16).padStart(64, '0');
const intToBytes32 = (n) => hexToBytes(toHex32(n));
const bytesToInt = (b) => (b.length ? BigInt('0x' + bytesToHex(b)) : 0n);
const leBytesToInt = (b) => bytesToInt(Uint8Array.from(b).reverse());
const sha256d = (b) => sha256(sha256(b));

/** Uniform scalar in [1, n). Rejects 0; the 384-bit draw makes modulo bias negligible. */
export function randomScalar(n) {
	for (;;) {
		const v = bytesToInt(randomBytes(48)) % n;
		if (v > 0n) return v;
	}
}

// ── Satoshi's early keys (real chain data, coinbase output 0 of each block) ──

export const SATOSHI_KEYS = [
	{
		id: 'block0',
		label: 'Genesis block',
		height: 0,
		time: '2009-01-03T18:15:05Z',
		coinbaseTxid: '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
		pubkey: '04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f',
		status: 'Unspendable: the genesis coinbase was never added to the set of spendable outputs.',
	},
	{
		id: 'block1',
		label: 'Block 1',
		height: 1,
		time: '2009-01-09T02:54:25Z',
		coinbaseTxid: '0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098',
		pubkey: '0496b538e853519c726a2c91e61ec11600ae1390813a627c66fb8be7947be63c52da7589379515d4e0a604f8141781e62294721166bf621e73a82cbf2342c858ee',
		status: 'Never spent. Moving these 50 BTC would be real proof.',
	},
	{
		id: 'block9',
		label: 'Block 9',
		height: 9,
		time: '2009-01-09T03:54:39Z',
		coinbaseTxid: '0437cd7f8525ceed2324359c2d0ba26006d92d856a9c20fa0241106ee5a597c9',
		pubkey: '0411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3',
		status: 'Spent in block 170, paying Hal Finney 10 BTC. That spend put a genuine signature from this key on chain.',
	},
];

/** Parse a secp256k1 public key from hex (04 uncompressed, 02/03 compressed). */
export function parseSecpPublicKey(hex) {
	const h = String(hex).trim().toLowerCase().replace(/^0x/, '');
	if (!/^(04[0-9a-f]{128}|0[23][0-9a-f]{64})$/.test(h)) {
		throw new Error('Use a 65-byte uncompressed (04...) or 33-byte compressed (02... or 03...) public key in hex.');
	}
	try {
		return Point.fromHex(h);
	} catch {
		throw new Error('That public key is not a point on secp256k1.');
	}
}

// ── 1. Existential forgery ───────────────────────────────────────────────────

export const FORGERY_METHODS = {
	'two-scalar': {
		label: 'Two scalars',
		credit: 'albacorelabs/FakeToshi',
		summary: 'Pick a and b. R = aG + bP, r = R.x, s = r/b, z = ra/b.',
	},
	'one-scalar': {
		label: 'One scalar',
		credit: 'the R = P + aG variant',
		summary: 'Pick a. R = aG + P, r = R.x, s = r, z = ra.',
	},
};

/**
 * Forge (r, s, z) that verifies against P without its private key.
 * `scalars` makes the result deterministic for tests; omit it in the page.
 */
export function forgeEcdsa(P, { method = 'two-scalar', scalars } = {}) {
	if (!FORGERY_METHODS[method]) throw new Error(`Unknown method ${method}`);
	for (;;) {
		const a = scalars?.a ?? randomScalar(N);
		const b = method === 'one-scalar' ? 1n : (scalars?.b ?? randomScalar(N));
		const Rp = G.multiply(a).add(P.multiply(b));
		if (Rp.equals(Point.ZERO)) {
			if (scalars) throw new Error('These scalars give the point at infinity.');
			continue;
		}
		const R = Rp.toAffine();
		const r = mod(R.x, N);
		if (r === 0n) continue;
		const bInv = inv(b, N);
		const s = mod(r * bInv, N);
		const z = mod(r * a * bInv, N);
		return { method, a, b, R, r, s, z };
	}
}

/**
 * Textbook ECDSA verification given a hash integer z, returning the
 * intermediate values so the page can show the verifier recovering a and b.
 */
export function verifyEcdsaHash({ z, r, s, P }) {
	if (r < 1n || r >= N || s < 1n || s >= N) return { valid: false, reason: 'r and s must be between 1 and n-1.' };
	const w = inv(s, N);
	const u1 = mod(mod(z, N) * w, N);
	const u2 = mod(r * w, N);
	const X = (u1 === 0n ? Point.ZERO : G.multiply(u1)).add(P.multiply(u2));
	if (X.equals(Point.ZERO)) return { valid: false, u1, u2, reason: 'The verifier landed on the point at infinity.' };
	const x = X.toAffine().x;
	return { valid: mod(x, N) === r, u1, u2, x };
}

/** Independent check by noble-curves. High-S is accepted, as Bitcoin consensus does. */
export function nobleVerifyHash({ z, r, s, P }) {
	try {
		const sig = new secp256k1.Signature(r, s).toBytes('compact');
		return secp256k1.verify(sig, intToBytes32(mod(z, 2n ** 256n)), P.toBytes(false), { prehash: false, lowS: false });
	} catch {
		return false;
	}
}

/** (r, n - s) verifies wherever (r, s) does; Bitcoin relay policy wants the low one. */
export const toLowS = (s) => (s > N / 2n ? N - s : s);

/** DER encoding with low-S, the exact shape a real Bitcoin signature takes on chain. */
export const derHex = (r, s) => bytesToHex(new secp256k1.Signature(r, toLowS(s)).toBytes('der'));

const varint = (n) => {
	if (n < 0xfd) return Uint8Array.of(n);
	if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
	const b = new Uint8Array(5);
	b[0] = 0xfe;
	new DataView(b.buffer).setUint32(1, n, true);
	return b;
};

/** The digest Bitcoin Core's signmessage/verifymessage sign. */
export function bitcoinMessageHash(message) {
	const prefix = utf8ToBytes('Bitcoin Signed Message:\n');
	const msg = utf8ToBytes(message);
	return bytesToInt(sha256d(concatBytes(varint(prefix.length), prefix, varint(msg.length), msg)));
}

export const sha256Int = (message) => bytesToInt(sha256(utf8ToBytes(message)));

/**
 * Accept the signature formats claimants actually post: r||s hex, DER hex,
 * or Bitcoin Core's 65-byte base64 signmessage output.
 */
export function parseSignature(text) {
	const t = String(text).replace(/\s+/g, '').replace(/^0x/i, '');
	if (!t) throw new Error('Paste a signature first.');
	if (/^[0-9a-f]{128}$/i.test(t)) return { r: BigInt('0x' + t.slice(0, 64)), s: BigInt('0x' + t.slice(64)), format: 'r||s hex' };
	if (/^30[0-9a-f]+$/i.test(t) && t.length % 2 === 0) {
		const sig = parseDer(t) ?? parseDer(stripHashType(t));
		if (!sig) throw new Error('That looks like DER but does not parse. Check that the whole signature was copied.');
		return { r: sig.r, s: sig.s, format: 'DER hex' };
	}
	let raw = null;
	try {
		raw = Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
	} catch {
		raw = null;
	}
	if (raw && raw.length === 65) return { r: bytesToInt(raw.slice(1, 33)), s: bytesToInt(raw.slice(33)), format: 'signmessage base64' };
	throw new Error('Use 128 hex characters (r then s), DER hex, or a 65-byte base64 signmessage signature.');
}

function parseDer(t) {
	try {
		return secp256k1.Signature.fromBytes(hexToBytes(t), 'der');
	} catch {
		return null;
	}
}

/** A scriptSig signature ends in a one-byte sighash type after the DER body; drop it. */
function stripHashType(t) {
	const declared = parseInt(t.slice(2, 4), 16);
	return t.length === (declared + 2) * 2 + 2 ? t.slice(0, -2) : t;
}

// ── Legacy transactions and sighash (pre-segwit, the era of Satoshi's coins) ─

export const SIGHASH_ALL = 0x01;
export const SIGHASH_SINGLE = 0x03;
/** uint256 ONE in Bitcoin's internal byte order, read as a big-endian integer: 2^248. */
export const SIGHASH_ONE = 2n ** 248n;

const u32le = (n) => {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n >>> 0, true);
	return b;
};
const i64le = (n) => {
	const b = new Uint8Array(8);
	new DataView(b.buffer).setBigInt64(0, BigInt(n), true);
	return b;
};

/** Parse a legacy (non-segwit) transaction. */
export function parseTx(hex) {
	const b = hexToBytes(hex);
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let o = 0;
	const rd = (n) => b.slice(o, (o += n));
	const vi = () => {
		const f = b[o++];
		if (f < 0xfd) return f;
		if (f === 0xfd) return (o += 2), dv.getUint16(o - 2, true);
		if (f === 0xfe) return (o += 4), dv.getUint32(o - 4, true);
		throw new Error('varint too large');
	};
	const version = dv.getUint32(o, true);
	o += 4;
	if (b[o] === 0) throw new Error('Segwit transactions are out of scope: their sighash (BIP143) has no SIGHASH_SINGLE bug.');
	const vin = Array.from({ length: vi() }, () => {
		const prevTxid = bytesToHex(rd(32).reverse());
		const vout = dv.getUint32(o, true);
		o += 4;
		const script = rd(vi());
		const sequence = dv.getUint32(o, true);
		o += 4;
		return { prevTxid, vout, script, sequence };
	});
	const vout = Array.from({ length: vi() }, () => {
		const value = dv.getBigInt64(o, true);
		o += 8;
		return { value, script: rd(vi()) };
	});
	const locktime = dv.getUint32(o, true);
	return { version, vin, vout, locktime };
}

/** Serialize a legacy transaction. */
export function serializeTx(tx) {
	return concatBytes(
		u32le(tx.version),
		varint(tx.vin.length),
		...tx.vin.flatMap((i) => [hexToBytes(i.prevTxid).reverse(), u32le(i.vout), varint(i.script.length), i.script, u32le(i.sequence)]),
		varint(tx.vout.length),
		...tx.vout.flatMap((x) => [i64le(x.value), varint(x.script.length), x.script]),
		u32le(tx.locktime),
	);
}

export const txid = (tx) => bytesToHex(sha256d(serializeTx(tx)).reverse());

/**
 * Bitcoin's original SignatureHash, quirks included: with SIGHASH_SINGLE and
 * no output at the input's index, it returns the constant ONE instead of a
 * hash of anything.
 */
export function legacySighash(tx, inputIndex, scriptCode, hashType) {
	const base = hashType & 0x1f;
	if (base === SIGHASH_SINGLE && inputIndex >= tx.vout.length) return SIGHASH_ONE;
	const vin = tx.vin.map((i, n) => ({
		...i,
		script: n === inputIndex ? scriptCode : new Uint8Array(0),
		sequence: base === SIGHASH_SINGLE && n !== inputIndex ? 0 : i.sequence,
	}));
	const vout =
		base === SIGHASH_SINGLE
			? tx.vout.slice(0, inputIndex + 1).map((x, n) => (n === inputIndex ? x : { value: -1n, script: new Uint8Array(0) }))
			: tx.vout;
	return bytesToInt(sha256d(concatBytes(serializeTx({ ...tx, vin, vout }), u32le(hashType))));
}

/** Split a scriptSig or script into its push data. Only pushes (no opcodes) are expected. */
function scriptPushes(script) {
	const out = [];
	for (let o = 0; o < script.length; ) {
		const op = script[o++];
		if (op >= 1 && op <= 75) out.push(script.slice(o, (o += op)));
		else if (op === 0x4c) {
			const n = script[o++];
			out.push(script.slice(o, (o += n)));
		} else out.push(Uint8Array.of(op));
	}
	return out;
}

/** <pubkey> OP_CHECKSIG, the pay-to-pubkey script every early coinbase used. */
export const p2pkScript = (pub) => concatBytes(Uint8Array.of(pub.length), pub, Uint8Array.of(0xac));

// ── 2. Replay: Satoshi's real signature from block 170 ───────────────────────

/** Block 170, 2009-01-12: the first person-to-person bitcoin payment, Satoshi to Hal Finney. */
export const BLOCK170_TX =
	'0100000001c997a5e56e104102fa209c6a852dd90660a20b2d9c352423edce25857fcd3704000000004847304402204e45e16932b8af514961a1d3a1a25fdf3f4f7732e9d624c6c61548ab5fb8cd410220181522ec8eca07de4860a4acdd12909d831cc56cbbac4622082221a8768d1d0901ffffffff0200ca9a3b00000000434104ae1a62fe09c5f51b13905f07f06b99a2f7159b2225f374cd378d71302fa28414e7aab37397f554a7df5f142c21c1b7303b8a0626f1baded5c72a704f7e6cd84cac00286bee0000000043410411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3ac00000000';

/**
 * Rebuild the block 170 signature check from the raw transaction: pull the
 * signature out of the scriptSig, recompute the digest it signs, verify it
 * against the block 9 key it spends from.
 */
export function replayExample() {
	const tx = parseTx(BLOCK170_TX);
	const key = SATOSHI_KEYS.find((k) => k.id === 'block9');
	const P = parseSecpPublicKey(key.pubkey);
	const [sigWithType] = scriptPushes(tx.vin[0].script);
	const hashType = sigWithType[sigWithType.length - 1];
	const sig = secp256k1.Signature.fromBytes(sigWithType.slice(0, -1), 'der');
	const z = legacySighash(tx, 0, p2pkScript(P.toBytes(false)), hashType);
	return {
		txid: txid(tx),
		height: 170,
		time: '2009-01-12T03:30:25Z',
		spends: key,
		hashType,
		r: sig.r,
		s: sig.s,
		z,
		valid: verifyEcdsaHash({ z, r: sig.r, s: sig.s, P }).valid,
		nobleValid: nobleVerifyHash({ z, r: sig.r, s: sig.s, P }),
		outputs: tx.vout.map((o) => ({ btc: Number(o.value) / 1e8, pubkey: bytesToHex(scriptPushes(o.script)[0]) })),
	};
}

let replayCache = null;
const knownReplays = () => (replayCache ??= [replayExample()]);

/** Does (r, s) match a signature already public on chain? Checks both S forms. */
export function findReplay(r, s) {
	return knownReplays().find((k) => k.r === r && (k.s === s || k.s === N - s)) ?? null;
}

// ── 3. SIGHASH_SINGLE: one signature, any transaction ────────────────────────

const syntheticTxid = (label) => bytesToHex(sha256d(utf8ToBytes(`three.ws faketoshi demo: ${label}`)));

/**
 * Build a victim transaction whose input 1 has no matching output, sign that
 * input with SIGHASH_SINGLE under a fresh throwaway key, then show the same
 * signature validating an attacker's transaction that pays someone else.
 * All keys and prevouts are generated here; nothing touches a real chain.
 */
export function sighashSingleDemo({ secretKey = secp256k1.utils.randomSecretKey() } = {}) {
	const pub = secp256k1.getPublicKey(secretKey, true);
	const P = Point.fromHex(bytesToHex(pub));
	const scriptCode = p2pkScript(pub);
	const payee = (label) => p2pkScript(secp256k1.getPublicKey(sha256(utf8ToBytes(label)), true));
	const victimCoin = { prevTxid: syntheticTxid('victim coin'), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff };
	const victimTx = {
		version: 1,
		vin: [{ prevTxid: syntheticTxid('first coin'), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }, victimCoin],
		vout: [{ value: 150_000_000n, script: payee('intended recipient') }],
		locktime: 0,
	};
	const attackerTx = {
		version: 1,
		vin: [{ prevTxid: syntheticTxid('attacker coin'), vout: 3, script: new Uint8Array(0), sequence: 0xffffffff }, victimCoin],
		vout: [{ value: 199_990_000n, script: payee('attacker') }],
		locktime: 0,
	};
	const signZ = (z) => secp256k1.Signature.fromBytes(secp256k1.sign(intToBytes32(z), secretKey, { prehash: false }), 'compact');
	const single = (tx) => legacySighash(tx, 1, scriptCode, SIGHASH_SINGLE);
	const all = (tx) => legacySighash(tx, 1, scriptCode, SIGHASH_ALL);
	const zSingle = single(victimTx);
	const sigSingle = signZ(zSingle);
	const zAll = all(victimTx);
	const sigAll = signZ(zAll);
	const check = (z, sig) => nobleVerifyHash({ z, r: sig.r, s: sig.s, P });
	return {
		pubkey: bytesToHex(pub),
		victimTxid: txid(victimTx),
		attackerTxid: txid(attackerTx),
		single: {
			victimDigest: zSingle,
			attackerDigest: single(attackerTx),
			signature: derHex(sigSingle.r, sigSingle.s),
			validOnVictim: check(zSingle, sigSingle),
			validOnAttacker: check(single(attackerTx), sigSingle),
		},
		all: {
			victimDigest: zAll,
			attackerDigest: all(attackerTx),
			signature: derHex(sigAll.r, sigAll.s),
			validOnVictim: check(zAll, sigAll),
			validOnAttacker: check(all(attackerTx), sigAll),
		},
	};
}

// ── 4. Ed25519 (Solana) ──────────────────────────────────────────────────────

/** Decode a Solana address to its 32 bytes. */
export function decodeSolanaAddress(address) {
	const a = String(address).trim();
	if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) {
		throw new Error('That is not a Solana address: 32 to 44 base58 characters, no 0, O, I or l.');
	}
	const bytes = bs58.decode(a);
	if (bytes.length !== 32) throw new Error(`That decodes to ${bytes.length} bytes; a Solana address is 32.`);
	return bytes;
}

/** True if the bytes are an Ed25519 point (a wallet key); false for a program-derived address. */
export function isEd25519Point(bytes) {
	try {
		EPoint.fromBytes(bytes);
		return true;
	} catch {
		return false;
	}
}

/**
 * Run the forger's move against an Ed25519 key: choose s and k, set
 * R = sB - kA, and hope the verifier's k = SHA-512(R || A || M) mod L matches.
 * The verdict comes from noble's ed25519.verify in strict (RFC 8032) mode,
 * not from this function.
 */
export function attemptEd25519Forgery(addressBytes, message, { scalars } = {}) {
	if (!isEd25519Point(addressBytes)) return { offCurve: true };
	const A = EPoint.fromBytes(addressBytes);
	// A small-order point (the all-zero System Program id is one) has no
	// prime-order component, so k only matters mod its tiny order and the
	// forgery is not a test of anything. Classify it instead of running it.
	if (A.isSmallOrder()) return { offCurve: false, smallOrder: true };
	const s = scalars?.s ?? randomScalar(L);
	const k = scalars?.k ?? randomScalar(L);
	const R = EPoint.BASE.multiply(s).subtract(A.multiply(k));
	const Rb = R.toBytes();
	const msg = utf8ToBytes(message);
	const kVerifier = mod(leBytesToInt(sha512(concatBytes(Rb, addressBytes, msg))), L);
	const sLE = intToBytes32(s).reverse();
	const signature = concatBytes(Rb, sLE);
	return { offCurve: false, s, k, R: bytesToHex(Rb), kVerifier, signature: bytesToHex(signature), valid: ed25519.verify(signature, msg, addressBytes, { zip215: false }) };
}

/** The address the Solana section opens on: the $THREE mint. */
export const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
