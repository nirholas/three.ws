// GNM semantic sampler in JavaScript: the two conditional-VAE decoders from
// Google's GNM repository (gnm/shape/semantic_sampler.py, Apache-2.0) plus the
// same latent draws, so labels and a seed give the same identity and
// expression coefficients as the Python sampler.
//
// Decoder: concat(z[64], labels) -> Dense 64 relu -> 128 relu -> 256 relu
//          -> 512 relu -> Dense linear (253 identity / 383 expression).
// The layer list comes from the pack header, so it follows the .h5 files.
//
// Arithmetic follows NumPy's float32 rules where the Python code works in
// float32 (latent vectors, blended labels); the matrix products run in
// float64 and are rounded to float32 per layer, which keeps the result within
// about 1e-6 of Keras' own float32 kernels.

import { defaultRng } from './rng.js';

export const GENDERS = ['female', 'male'];
export const ETHNICITIES = ['middle_eastern', 'asian', 'white', 'black'];
export const EXPRESSIONS = [
	'surprise', 'disgust', 'suck', 'compress_face', 'stretch_face', 'happy', 'squint',
	'platysma', 'blow', 'funneler', 'smile_wide', 'corners_down', 'pucker', 'wink_left',
	'wink_right', 'mouth_left', 'mouth_right', 'lips_roll_in', 'snarl', 'tongue_center',
];

const f32 = Math.fround;

function indexOf(list, label, what) {
	const i = typeof label === 'number' ? label : list.indexOf(label);
	if (!(i >= 0 && i < list.length)) throw new RangeError(`Unknown ${what}: ${label}`);
	return i;
}

/** Normalises a weight map like the Python sampler (no negatives, non-zero sum). */
function normalise(entries, what) {
	if (!entries.length) throw new RangeError(`${what} weights cannot be empty`);
	let total = 0;
	for (const [, w] of entries) {
		if (!(w >= 0)) throw new RangeError(`${what} weights cannot be negative`);
		total += w;
	}
	if (Math.abs(total) <= 1e-8) throw new RangeError(`Sum of ${what} weights cannot be 0`);
	return entries.map(([k, w]) => [k, w / total]);
}

/** Python dict semantics for [key, weight] pairs: a repeated key keeps its first slot, last value. */
function dictEntries(pairs) {
	const map = new Map();
	for (const [k, w] of pairs) map.set(k, w);
	return [...map.entries()];
}

export class GnmSampler {
	/** @param {{header: object, sections: Record<string, any>}} asset from parseGnmAsset */
	constructor({ header, sections }) {
		this.decoders = {};
		for (const kind of ['identity', 'expression']) {
			const meta = header.sampler[kind];
			this.decoders[kind] = {
				latentDim: meta.latent_dim,
				labelDim: meta.label_dim,
				layers: meta.layers.map((l) => ({
					kernel: sections[l.kernel],
					bias: sections[l.bias],
					inDim: l.in,
					outDim: l.out,
					relu: l.activation === 'relu',
				})),
			};
		}
	}

	/** Runs one decoder on a latent vector and a label vector (both float32). */
	decode(kind, z, labels) {
		const dec = this.decoders[kind];
		let x = new Float32Array(dec.latentDim + dec.labelDim);
		x.set(z, 0);
		x.set(labels, dec.latentDim);
		for (const { kernel, bias, inDim, outDim, relu } of dec.layers) {
			const acc = new Float64Array(outDim);
			for (let i = 0; i < inDim; i++) {
				const xi = x[i];
				if (xi === 0) continue;
				const row = i * outDim;
				for (let o = 0; o < outDim; o++) acc[o] += xi * kernel[row + o];
			}
			const y = new Float32Array(outDim);
			for (let o = 0; o < outDim; o++) {
				const v = acc[o] + bias[o];
				y[o] = relu && v < 0 ? 0 : v;
			}
			x = y;
		}
		return x;
	}

	_rng(rngOrSeed) {
		return typeof rngOrSeed === 'object' && rngOrSeed !== null ? rngOrSeed : defaultRng(rngOrSeed);
	}

	/** IdentitySampler.sample_identity(gender, ethnicity, num_samples=1, rng)[0] */
	sampleIdentity(gender, ethnicity, rngOrSeed) {
		const labels = new Float32Array(GENDERS.length + ETHNICITIES.length);
		labels[indexOf(GENDERS, gender, 'gender')] = 1;
		labels[GENDERS.length + indexOf(ETHNICITIES, ethnicity, 'ethnicity')] = 1;
		const z = this._rng(rngOrSeed).normalFloat32(this.decoders.identity.latentDim);
		return this.decode('identity', z, labels);
	}

	/**
	 * IdentitySampler.blend_identities(gender_weights, ethnicity_weights, 1, rng)[0]
	 * @param {[string|number, number][]} genderWeights ordered [label, weight] pairs
	 * @param {[string|number, number][]} ethnicityWeights ordered [label, weight] pairs
	 */
	blendIdentities(genderWeights, ethnicityWeights, rngOrSeed) {
		const labels = new Float32Array(GENDERS.length + ETHNICITIES.length);
		for (const [g, w] of normalise(dictEntries(genderWeights), 'gender')) {
			const i = indexOf(GENDERS, g, 'gender');
			labels[i] = f32(labels[i] + f32(w));
		}
		for (const [e, w] of normalise(dictEntries(ethnicityWeights), 'ethnicity')) {
			const i = GENDERS.length + indexOf(ETHNICITIES, e, 'ethnicity');
			labels[i] = f32(labels[i] + f32(w));
		}
		const z = this._rng(rngOrSeed).normalFloat32(this.decoders.identity.latentDim);
		return this.decode('identity', z, labels);
	}

	/** ExpressionSampler.sample_expression(label, num_samples=1, rng)[0] */
	sampleExpression(expression, rngOrSeed) {
		const labels = new Float32Array(this.decoders.expression.labelDim);
		labels[indexOf(EXPRESSIONS, expression, 'expression')] = 1;
		const z = this._rng(rngOrSeed).normalFloat32(this.decoders.expression.latentDim);
		return this.decode('expression', z, labels);
	}

	/**
	 * ExpressionSampler.blend_expressions(class_weights, rng): one latent draw per
	 * class in insertion order, weighted and averaged with the labels.
	 * @param {[string|number, number][]} weights ordered [label, weight] pairs
	 */
	blendExpressions(weights, rngOrSeed) {
		const rng = this._rng(rngOrSeed);
		const dec = this.decoders.expression;
		const z = new Float32Array(dec.latentDim);
		const labels = new Float32Array(dec.labelDim);
		for (const [label, w] of normalise(dictEntries(weights), 'expression')) {
			const wf = f32(w);
			const sample = rng.normalFloat32(dec.latentDim);
			for (let i = 0; i < z.length; i++) z[i] = f32(z[i] + f32(sample[i] * wf));
			const li = indexOf(EXPRESSIONS, label, 'expression');
			labels[li] = f32(labels[li] + wf);
		}
		return this.decode('expression', z, labels);
	}
}
