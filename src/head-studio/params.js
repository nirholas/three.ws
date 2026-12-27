// Head Studio controls -> GNM Head model inputs.
//
// Shared by the page (src/head-studio/main.js) and its worker so both agree on
// what every slider means. Angles in the UI are degrees; the model takes
// axis-angle radians per joint (neck, head, left_eye, right_eye) and metres.
//
// Conventions (GNM: +Y up, the face looks down +Z, the subject's left is +X):
//   yaw   + turns the face toward the subject's left
//   pitch + tips the face down (a nod)
//   roll  + tilts the head toward the subject's right shoulder
//   gaze horizontal + looks toward the subject's left, vertical + looks up,
//   vergence + crosses the eyes (both turn toward the nose)

import { eulerDegreesToAxisAngle } from '../gnm/model.js';
import { GENDERS, ETHNICITIES, EXPRESSIONS } from '../gnm/sampler.js';
import { defaultRng } from '../gnm/rng.js';

export { GENDERS, ETHNICITIES, EXPRESSIONS };
export const SEMANTIC_EXPRESSIONS = ['neutral', ...EXPRESSIONS];
export const SEED_MAX = 4294967295;
export const COEFF_LIMIT = 3;
export const POSE_LIMIT = 90;

/** Advanced-mode coefficient groups: which model coefficients each slider row drives. */
export const COEFF_GROUPS = [
	{ key: 'head_identity', label: 'Head shape', basis: 'identity', start: 0, count: 10, item: (i) => `Shape ${i + 1}` },
	{ key: 'left_eye_expression', label: 'Left eye region', basis: 'expression', start: 0, count: 3, item: (i) => `Left eye ${i + 1}` },
	{ key: 'right_eye_expression', label: 'Right eye region', basis: 'expression', start: 100, count: 3, item: (i) => `Right eye ${i + 1}` },
	{ key: 'lower_face_expression', label: 'Mouth and jaw', basis: 'expression', start: 200, count: 7, item: (i) => `Lower face ${i + 1}` },
	{ key: 'tongue_expression', label: 'Tongue', basis: 'expression', start: 350, count: 4, item: (i) => (i === 0 ? 'Tongue out' : `Tongue ${i}`) },
	{ key: 'pupils_expression', label: 'Pupils', basis: 'expression', start: 382, count: 1, item: () => 'Pupil size' },
];

/** Advanced-mode joint and translation sliders. */
export const POSE_FIELDS = [
	{ key: 'neck_pitch', label: 'Neck nod', group: 'Neck', min: -90, max: 90, unit: 'deg' },
	{ key: 'neck_yaw', label: 'Neck turn', group: 'Neck', min: -90, max: 90, unit: 'deg' },
	{ key: 'neck_roll', label: 'Neck tilt', group: 'Neck', min: -90, max: 90, unit: 'deg' },
	{ key: 'head_pitch', label: 'Head nod', group: 'Head', min: -45, max: 45, unit: 'deg' },
	{ key: 'head_yaw', label: 'Head turn', group: 'Head', min: -45, max: 45, unit: 'deg' },
	{ key: 'head_roll', label: 'Head tilt', group: 'Head', min: -15, max: 15, unit: 'deg' },
	{ key: 'gaze_x', label: 'Gaze horizontal', group: 'Eyes', min: -25, max: 25, unit: 'deg' },
	{ key: 'gaze_y', label: 'Gaze vertical', group: 'Eyes', min: -30, max: 30, unit: 'deg' },
	{ key: 'vergence', label: 'Vergence', group: 'Eyes', min: -10, max: 10, unit: 'deg' },
	{ key: 'translation_x', label: 'Move X', group: 'Position', min: -0.2, max: 0.2, unit: 'm' },
	{ key: 'translation_y', label: 'Move Y', group: 'Position', min: -0.2, max: 0.2, unit: 'm' },
	{ key: 'translation_z', label: 'Move Z', group: 'Position', min: -0.2, max: 0.2, unit: 'm' },
];

export function defaultSemantic() {
	return { gender: 'female', ethnicity: 'white', expression: 'neutral', seed: 1, yaw: 0, pitch: 0, roll: 0 };
}

export function defaultBlend() {
	return {
		gender_mix: 0,
		ethnicity_1: 'white',
		ethnicity_2: 'black',
		ethnicity_mix: 0.5,
		expression_1: 'happy',
		expression_2: 'surprise',
		expression_mix: 0.5,
		seed: 1,
		yaw: 0,
		pitch: 0,
		roll: 0,
	};
}

export function defaultAdvanced() {
	const out = {};
	for (const g of COEFF_GROUPS) out[g.key] = new Array(g.count).fill(0);
	for (const f of POSE_FIELDS) out[f.key] = 0;
	return out;
}

/** Two-way weight pairs, collapsing a repeated label the way a Python dict would keep one entry. */
function pair(a, b, mix) {
	return a === b ? [[a, 1]] : [[a, 1 - mix], [b, mix]];
}

function rootPose(yaw, pitch, roll, J) {
	const rotations = new Float64Array(J * 3);
	rotations.set(eulerDegreesToAxisAngle(yaw, pitch, roll), 0);
	return rotations;
}

/**
 * Model inputs for one mode's settings.
 * Semantic and blend modes draw from numpy-compatible default_rng(seed): the
 * identity latent first, then the expression latent(s), so the same seed gives
 * the same head in Python (see docs/head-studio.md).
 * @param {import('../gnm/model.js').GnmHead} head
 * @param {import('../gnm/sampler.js').GnmSampler} sampler
 */
export function modelInputs(mode, settings, head, sampler) {
	const J = head.numJoints;
	if (mode === 'semantic') {
		const s = settings;
		const rng = defaultRng(s.seed);
		const identity = sampler.sampleIdentity(s.gender, s.ethnicity, rng);
		const expression = s.expression === 'neutral' ? new Float32Array(head.expressionDim) : sampler.sampleExpression(s.expression, rng);
		return { identity, expression, rotations: rootPose(s.yaw, s.pitch, s.roll, J), translation: [0, 0, 0] };
	}
	if (mode === 'blend') {
		const s = settings;
		const rng = defaultRng(s.seed);
		const genders = s.gender_mix <= 0 ? [['female', 1]] : s.gender_mix >= 1 ? [['male', 1]] : [['female', 1 - s.gender_mix], ['male', s.gender_mix]];
		const identity = sampler.blendIdentities(genders, pair(s.ethnicity_1, s.ethnicity_2, s.ethnicity_mix), rng);
		const expression = sampler.blendExpressions(pair(s.expression_1, s.expression_2, s.expression_mix), rng);
		return { identity, expression, rotations: rootPose(s.yaw, s.pitch, s.roll, J), translation: [0, 0, 0] };
	}
	const s = settings;
	const identity = new Float32Array(head.identityDim);
	const expression = new Float32Array(head.expressionDim);
	for (const g of COEFF_GROUPS) {
		const target = g.basis === 'identity' ? identity : expression;
		s[g.key].forEach((v, i) => (target[g.start + i] = v));
	}
	const rotations = new Float64Array(J * 3);
	rotations.set(eulerDegreesToAxisAngle(s.neck_yaw, s.neck_pitch, s.neck_roll), 0);
	rotations.set(eulerDegreesToAxisAngle(s.head_yaw, s.head_pitch, s.head_roll), 3);
	rotations.set(eulerDegreesToAxisAngle(s.gaze_x - s.vergence, -s.gaze_y, 0), 6);
	rotations.set(eulerDegreesToAxisAngle(s.gaze_x + s.vergence, -s.gaze_y, 0), 9);
	return { identity, expression, rotations, translation: [s.translation_x, s.translation_y, s.translation_z] };
}

/**
 * Python that rebuilds the current head with Google's gnm package.
 * @param {string} mode
 * @param {object} s settings for that mode
 * @param {{rotations: ArrayLike<number>, translation: ArrayLike<number>}} inputs from modelInputs
 */
export function pythonSnippet(mode, s, inputs) {
	const up = (x) => x.toUpperCase();
	const fmt = (x) => Number(Number(x).toFixed(4)).toString();
	const fmt6 = (x) => Number(Number(x).toFixed(6)).toString();
	const head = [
		'import numpy as np',
		'from gnm.shape import gnm_numpy' + (mode === 'advanced' ? '' : ', semantic_sampler as ss'),
		'',
		'gnm = gnm_numpy.GNM.from_local(version=gnm_numpy.GNMMajorVersion.V3, variant=gnm_numpy.GNMVariant.HEAD)',
	];
	const rot = Array.from(inputs.rotations, fmt6);
	const tail = [
		`rotations = np.array([${rot.join(', ')}], np.float32).reshape(4, 3)  # axis-angle: neck, head, left_eye, right_eye`,
		`translation = np.array([${Array.from(inputs.translation, fmt).join(', ')}], np.float32)`,
		'vertices = gnm(identity, expression, rotations, translation)',
	];
	if (mode === 'advanced') {
		head.push('identity = np.zeros(gnm.identity_dim, np.float32)', 'expression = np.zeros(gnm.expression_dim, np.float32)');
		for (const g of COEFF_GROUPS) {
			const values = s[g.key];
			if (values.every((v) => v === 0)) continue;
			head.push(`${g.basis}[${g.start}:${g.start + g.count}] = [${values.map(fmt).join(', ')}]  # ${g.label}`);
		}
		return [...head, ...tail].join('\n');
	}
	head.push(`rng = np.random.default_rng(${s.seed})`);
	const pairPy = (enumName, a, b, mix) =>
		a === b ? `{ss.${enumName}.${up(a)}: 1.0}` : `{ss.${enumName}.${up(a)}: ${fmt(1 - mix)}, ss.${enumName}.${up(b)}: ${fmt(mix)}}`;
	if (mode === 'semantic') {
		head.push(`identity = ss.IdentitySampler().sample_identity(ss.Gender.${up(s.gender)}, ss.Ethnicity.${up(s.ethnicity)}, rng=rng)[0]`);
		head.push(
			s.expression === 'neutral'
				? 'expression = np.zeros(gnm.expression_dim, np.float32)'
				: `expression = ss.ExpressionSampler().sample_expression(ss.Expression.${up(s.expression)}, rng=rng)[0]`,
		);
	} else {
		const g = s.gender_mix <= 0 ? '{ss.Gender.FEMALE: 1.0}' : s.gender_mix >= 1 ? '{ss.Gender.MALE: 1.0}' : `{ss.Gender.FEMALE: ${fmt(1 - s.gender_mix)}, ss.Gender.MALE: ${fmt(s.gender_mix)}}`;
		head.push(`identity = ss.IdentitySampler().blend_identities(${g}, ${pairPy('Ethnicity', s.ethnicity_1, s.ethnicity_2, s.ethnicity_mix)}, rng=rng)[0]`);
		head.push(`expression = ss.ExpressionSampler().blend_expressions(${pairPy('Expression', s.expression_1, s.expression_2, s.expression_mix)}, rng=rng)`);
	}
	return [...head, ...tail].join('\n');
}

/** Random settings for the Randomize button (deterministic for a given seed). */
export function randomSettings(mode, seed) {
	const rng = defaultRng(seed);
	const pick = (list) => list[Math.floor(rng.nextDouble() * list.length)];
	const nextSeed = () => Math.floor(rng.nextDouble() * (SEED_MAX + 1));
	if (mode === 'semantic') {
		return { ...defaultSemantic(), gender: pick(GENDERS), ethnicity: pick(ETHNICITIES), expression: pick(SEMANTIC_EXPRESSIONS), seed: nextSeed() };
	}
	if (mode === 'blend') {
		const round = (x) => Math.round(x * 100) / 100;
		return {
			...defaultBlend(),
			gender_mix: pick([0, 1, round(rng.nextDouble())]),
			ethnicity_1: pick(ETHNICITIES),
			ethnicity_2: pick(ETHNICITIES),
			ethnicity_mix: round(rng.nextDouble()),
			expression_1: pick(EXPRESSIONS),
			expression_2: pick(EXPRESSIONS),
			expression_mix: round(rng.nextDouble()),
			seed: nextSeed(),
		};
	}
	const out = defaultAdvanced();
	for (const g of COEFF_GROUPS) {
		const spread = g.basis === 'identity' ? 1 : 0.8;
		out[g.key] = out[g.key].map(() => Math.max(-COEFF_LIMIT, Math.min(COEFF_LIMIT, Math.round(rng.standardNormal() * spread * 100) / 100)));
	}
	return out;
}
