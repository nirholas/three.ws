// NumPy-compatible random numbers for the GNM semantic sampler.
//
// The Python sampler (gnm/shape/semantic_sampler.py) draws its latent vectors
// with numpy.random.default_rng(seed).normal(...). This module reproduces that
// stream in the browser so a seed means the same head here as in Python:
//
//   SeedSequence(seed)          numpy/random/bit_generator.pyx (pool of 4 x uint32)
//   PCG64 (XSL-RR 128/64)       numpy/random/src/pcg64/pcg64.h
//   random_standard_normal      numpy/random/src/distributions/distributions.c
//                               (256-layer ziggurat, tables in ziggurat-tables.js)
//
// All 32-bit SeedSequence math wraps mod 2^32 like the uint32 arithmetic in
// NumPy; the 128-bit PCG state uses BigInt. The rare ziggurat tail and wedge
// branches call Math.log1p / Math.exp, which can differ from the C library by
// one ulp; that can only change a draw when a comparison lands within one ulp,
// so in practice the stream is identical (tests/gnm-head.test.js checks it
// against NumPy output).

import { KI, WI, FI, ZIGGURAT_NOR_R, ZIGGURAT_NOR_INV_R } from './ziggurat-tables.js';

const MASK64 = (1n << 64n) - 1n;
const MASK128 = (1n << 128n) - 1n;
const PCG_MULT = (2549297995355413924n << 64n) + 4865540595714422341n;

const INIT_A = 0x43b0d7e5;
const MULT_A = 0x931e8875;
const INIT_B = 0x8b51f9dd;
const MULT_B = 0x58f38ded;
const MIX_MULT_L = 0xca01f9dd;
const MIX_MULT_R = 0x4973f715;
const POOL_SIZE = 4;

/** Splits a non-negative integer seed into little-endian uint32 words, like NumPy. */
function seedWords(seed) {
	let n = BigInt(seed);
	if (n < 0n) throw new RangeError('seed must be a non-negative integer');
	if (n === 0n) return [0];
	const words = [];
	while (n > 0n) {
		words.push(Number(n & 0xffffffffn));
		n >>= 32n;
	}
	return words;
}

/** numpy.random.SeedSequence(seed).generate_state(nWords, uint32) */
export function seedSequenceState(seed, nWords) {
	const entropy = seedWords(seed);
	let hashConst = INIT_A;
	const hashmix = (value) => {
		value = (value ^ hashConst) >>> 0;
		hashConst = Math.imul(hashConst, MULT_A) >>> 0;
		value = Math.imul(value, hashConst) >>> 0;
		return (value ^ (value >>> 16)) >>> 0;
	};
	const mix = (x, y) => {
		const r = (Math.imul(MIX_MULT_L, x) - Math.imul(MIX_MULT_R, y)) >>> 0;
		return (r ^ (r >>> 16)) >>> 0;
	};
	const pool = new Array(POOL_SIZE);
	for (let i = 0; i < POOL_SIZE; i++) pool[i] = hashmix(i < entropy.length ? entropy[i] : 0);
	for (let src = 0; src < POOL_SIZE; src++) {
		for (let dst = 0; dst < POOL_SIZE; dst++) {
			if (src !== dst) pool[dst] = mix(pool[dst], hashmix(pool[src]));
		}
	}
	for (let src = POOL_SIZE; src < entropy.length; src++) {
		for (let dst = 0; dst < POOL_SIZE; dst++) pool[dst] = mix(pool[dst], hashmix(entropy[src]));
	}
	const out = new Array(nWords);
	let hb = INIT_B;
	for (let i = 0; i < nWords; i++) {
		let v = pool[i % POOL_SIZE];
		v = (v ^ hb) >>> 0;
		hb = Math.imul(hb, MULT_B) >>> 0;
		v = Math.imul(v, hb) >>> 0;
		out[i] = (v ^ (v >>> 16)) >>> 0;
	}
	return out;
}

/** NumPy's default bit generator (PCG64, XSL-RR output), seeded through SeedSequence. */
export class PCG64 {
	constructor(seed) {
		const w = seedSequenceState(seed, 8).map((x) => BigInt(x));
		// generate_state(4, uint64) views the eight words as little-endian uint64.
		const u64 = [0, 1, 2, 3].map((i) => w[2 * i] | (w[2 * i + 1] << 32n));
		const initState = (u64[0] << 64n) | u64[1];
		const initSeq = (u64[2] << 64n) | u64[3];
		this.inc = ((initSeq << 1n) | 1n) & MASK128;
		this.state = 0n;
		this.step();
		this.state = (this.state + initState) & MASK128;
		this.step();
	}

	step() {
		this.state = (this.state * PCG_MULT + this.inc) & MASK128;
	}

	/** Next uint64 as a BigInt. */
	nextUint64() {
		this.step();
		const s = this.state;
		const x = ((s >> 64n) ^ s) & MASK64;
		const rot = s >> 122n;
		return ((x >> rot) | (x << ((64n - rot) & 63n))) & MASK64;
	}

	/** Uniform double in [0, 1) with 53 random bits (NumPy next_double). */
	nextDouble() {
		return Number(this.nextUint64() >> 11n) / 9007199254740992;
	}

	/** One standard normal draw, NumPy random_standard_normal (ziggurat). */
	standardNormal() {
		for (;;) {
			const r0 = this.nextUint64();
			const idx = Number(r0 & 0xffn);
			const r = r0 >> 8n;
			const sign = Number(r & 1n);
			const rabsBig = (r >> 1n) & 0x000fffffffffffffn;
			const rabs = Number(rabsBig);
			let x = rabs * WI[idx];
			if (sign) x = -x;
			if (rabs < KI[idx]) return x;
			if (idx === 0) {
				for (;;) {
					const xx = -ZIGGURAT_NOR_INV_R * Math.log1p(-this.nextDouble());
					const yy = -Math.log1p(-this.nextDouble());
					if (yy + yy > xx * xx) {
						return Number((rabsBig >> 8n) & 1n) ? -(ZIGGURAT_NOR_R + xx) : ZIGGURAT_NOR_R + xx;
					}
				}
			} else if ((FI[idx - 1] - FI[idx]) * this.nextDouble() + FI[idx] < Math.exp(-0.5 * x * x)) {
				return x;
			}
		}
	}

	/** rng.normal(size=n).astype('float32') as a Float32Array. */
	normalFloat32(n) {
		const out = new Float32Array(n);
		for (let i = 0; i < n; i++) out[i] = this.standardNormal();
		return out;
	}
}

/** Same as numpy.random.default_rng(seed). */
export function defaultRng(seed) {
	return new PCG64(seed);
}
