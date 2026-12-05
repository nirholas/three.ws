// Every way a scan can be rejected, each with what went wrong and how to fix it.
// The creator page renders these as-is; the pipeline throws ScanError with a code.

export const MAX_SCAN_BYTES = 600 * 1024 * 1024;
export const MIN_SUBJECT_SPLATS = 20_000;
export const MAX_SUBJECT_SPLATS = 1_500_000;

const MESSAGES = {
	file_too_large: {
		title: 'This scan file is too large',
		fix: 'Export the scan cropped to the person, or as a compressed .spz or .sog file. Most capture apps can crop before export.',
	},
	unsupported_format: {
		title: 'This file is not a Gaussian splat scan',
		fix: 'Upload a .ply, .spz, .splat or .sog file exported from a splat capture app (Polycam, Scaniverse, Luma, Postshot and others).',
	},
	decode_failed: {
		title: 'The scan file could not be read',
		fix: 'The file may be truncated. Export it again from the capture app and retry.',
	},
	too_few_splats: {
		title: 'Too few splats on the person',
		fix: 'Rescan closer to the person so more detail is captured, or widen the crop box so it holds the whole body.',
	},
	too_many_splats: {
		title: 'Too many splats for one avatar',
		fix: 'Tighten the crop box around the person, or export the scan at a lower density.',
	},
	not_a_person: {
		title: 'No person found in this scan',
		fix: 'Upload a scan of one standing person, whole body in frame, and make sure the crop box surrounds them.',
	},
	multiple_people: {
		title: 'More than one person is in the scan',
		fix: 'Tighten the crop box around one person, or rescan with only the subject in the capture area.',
	},
	partial_body: {
		title: 'Part of the body is missing',
		fix: 'Rescan with the whole body in frame, from the top of the head to the feet, and walk all the way around.',
	},
	pose_sitting: {
		title: 'The person is sitting or crouching',
		fix: 'Rescan standing upright with straight legs and feet about hip-width apart.',
	},
	pose_arms_down: {
		title: 'The arms are against the body',
		fix: 'Rescan in an A-pose: arms straight and about 45 degrees out from the body, so the arms and torso are captured separately.',
	},
	pose_arms_raised: {
		title: 'The arms are raised too high',
		fix: 'Rescan in an A-pose (arms about 45 degrees out) or a T-pose (arms straight out to the sides at shoulder height).',
	},
	pose_arms_bent: {
		title: 'The elbows are bent',
		fix: 'Rescan with the arms held straight. Bent elbows make the arm length impossible to measure.',
	},
	bad_fit: {
		title: 'The skeleton could not be fitted reliably',
		fix: 'Rescan in even light, with the joints visible (no long coats or loose sleeves), and hold still for the whole capture.',
	},
	webgl_unavailable: {
		title: 'This browser cannot render the scan',
		fix: 'Open this page in a current Chrome, Edge, Firefox or Safari with hardware acceleration turned on.',
	},
	pose_model_failed: {
		title: 'The pose detector could not start',
		fix: 'Check your connection and retry. The detector model downloads once (about 30 MB) and is cached after that.',
	},
};

export class ScanError extends Error {
	/**
	 * @param {keyof typeof MESSAGES} code
	 * @param {string} detail measured facts for this scan, shown under the title
	 * @param {object} [data]
	 */
	constructor(code, detail, data = {}) {
		super(`${MESSAGES[code]?.title || code}: ${detail}`);
		this.name = 'ScanError';
		this.code = code;
		this.detail = detail;
		this.data = data;
	}
}

/** Title, detail and fix for any error (ScanError or not). */
export function describeScanError(err) {
	const m = MESSAGES[err?.code];
	if (m) return { code: err.code, title: m.title, detail: err.detail || '', fix: m.fix };
	return { code: 'unexpected', title: 'Something went wrong while processing the scan', detail: err?.message || String(err), fix: 'Retry. If it happens again with the same file, try exporting the scan again from the capture app.' };
}

export const SCAN_ERROR_CODES = Object.freeze(Object.keys(MESSAGES));
