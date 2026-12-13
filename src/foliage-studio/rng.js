// Seeded randomness for Foliage Studio. Every plant is a pure function of
// (species params, seed), so the same seed always grows the same plant, in
// the editor, in a saved project and in an exported GLB.

/** mulberry32: small, fast, good enough for procedural content. */
export function createRng(seed) {
	let a = hashSeed(seed) >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		next,
		/** Uniform float in [min, max). */
		range: (min, max) => min + (max - min) * next(),
		/** Centred jitter: value * (1 ± amount). */
		vary: (value, amount) => value * (1 + (next() * 2 - 1) * amount),
		/** Integer in [min, max]. */
		int: (min, max) => min + Math.floor(next() * (max - min + 1)),
		pick: (list) => list[Math.floor(next() * list.length)],
		chance: (p) => next() < p,
		/** Roughly normal, mean 0, sd 1 (sum of uniforms). */
		gauss: () => (next() + next() + next() + next() - 2) * 1.7320508,
		/** A child stream, so adding draws in one place never reshuffles another. */
		fork: (salt) => createRng(`${seed}:${salt}`),
	};
}

/** Strings and numbers both hash to a uint32 seed (FNV-1a over the text). */
export function hashSeed(seed) {
	if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
	const text = String(seed);
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
	const t = clamp((x - e0) / (e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
};
