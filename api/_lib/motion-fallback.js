/**
 * The backup motion engine: NVIDIA Kimodo (workers/model-kimodo), taken by
 * api/forge-motion.js only after the current engine (workers/model-text2motion)
 * has failed a request. Work order 872; evaluation in
 * docs/nvidia/evals/kimodo-motion-2026-12-08.md.
 *
 * Nothing here runs unless GCP_KIMODO_URL is set. With it set, the endpoint
 * still sends every request to the current engine first, byte for byte as
 * before, and reaches Kimodo in exactly two cases:
 *
 *   - the current engine's submit fails: the same request goes to Kimodo and
 *     its job id is handed out instead;
 *   - the current engine's job ends failed on a later poll: the poll hands the
 *     request to Kimodo and answers with the Kimodo job id, which the client
 *     follows from then on.
 *
 * The second case needs the request on the poll, which only carries a job id.
 * So with Kimodo configured the submit hands out a wrapped id: the current
 * engine's id plus the prompt, duration and fps, signed with an HMAC so a poll
 * cannot start a Kimodo job for a request nobody made or paid for. The Kimodo
 * task id is derived from the wrapped id, so polling a failed job twice names
 * the same task, and the worker answers a live task id without generating
 * again (workers/model-kimodo/main.py).
 *
 * Every Kimodo clip is held to the gate the motion library holds its clips to
 * (api/_lib/motion-quality.js) before it is served.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { gateMotionClip, explainMotionGate } from './motion-quality.js';

/** The GCP provider mode that reaches the Kimodo worker. */
export const KIMODO_MODE = 'text2motion_kimodo';

const WRAP_PREFIX = 'kf1-';
// A prompt is at most 1000 characters (src/motion-prompt-check.js), which is
// up to 3000 bytes of UTF-8; base64url of the whole envelope stays under this.
const WRAPPED_JOB_RE = /^kf1-[A-Za-z0-9_-]{20,6000}$/;

/** Whether the backup engine is configured on this deployment. */
export function backupEngineConfigured() {
	return Boolean(process.env.GCP_KIMODO_URL);
}

function signingKey() {
	const key = process.env.GCP_RECONSTRUCTION_KEY;
	if (!key) throw new Error('GCP_RECONSTRUCTION_KEY is required to sign a motion job id');
	return key;
}

function sign(fields) {
	return createHmac('sha256', signingKey())
		.update(`three.ws motion fallback v1\n${JSON.stringify(fields)}`)
		.digest('base64url');
}

/**
 * The job id handed out for a current-engine job while Kimodo is configured.
 * @param {string} innerJobId the provider's job id for the current engine
 * @param {{ prompt: string, duration_seconds: number, fps: number }} params
 */
export function wrapJobId(innerJobId, { prompt, duration_seconds, fps }) {
	const fields = { j: innerJobId, p: prompt, d: duration_seconds, f: fps };
	return WRAP_PREFIX + Buffer.from(JSON.stringify({ ...fields, s: sign(fields) }), 'utf8').toString('base64url');
}

/** Shaped like a wrapped id (it may still be forged; unwrapJobId checks). */
export function looksWrapped(jobId) {
	return typeof jobId === 'string' && jobId.startsWith(WRAP_PREFIX);
}

/**
 * The current engine's job id and the request, or null when the id is
 * malformed or its signature does not verify.
 * @returns {{ jobId: string, prompt: string, duration_seconds: number, fps: number } | null}
 */
export function unwrapJobId(wrapped) {
	if (typeof wrapped !== 'string' || !WRAPPED_JOB_RE.test(wrapped)) return null;
	let env;
	try {
		env = JSON.parse(Buffer.from(wrapped.slice(WRAP_PREFIX.length), 'base64url').toString('utf8'));
	} catch {
		return null;
	}
	if (!env || typeof env !== 'object') return null;
	const { j, p, d, f, s } = env;
	if (typeof j !== 'string' || !j || typeof p !== 'string' || !p) return null;
	if (!Number.isFinite(d) || !Number.isFinite(f) || typeof s !== 'string') return null;
	const want = Buffer.from(sign({ j, p, d, f }));
	const got = Buffer.from(s);
	if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
	return { jobId: j, prompt: p, duration_seconds: d, fps: f };
}

/**
 * The current engine's job id inside a wrapped id, unverified; any other id
 * comes back unchanged. For a caller that only reads the envelope (the library
 * seeder's lane check, scripts/gcp/seed-motion.mjs), never to start a job.
 */
export function innerJobId(jobId) {
	if (!looksWrapped(jobId)) return jobId;
	try {
		const env = JSON.parse(Buffer.from(jobId.slice(WRAP_PREFIX.length), 'base64url').toString('utf8'));
		return typeof env?.j === 'string' ? env.j : jobId;
	} catch {
		return jobId;
	}
}

/** The Kimodo task id for a failed current-engine job: the same on every poll. */
export function fallbackTaskId(wrappedJobId) {
	return `kimodo-fb-${createHash('sha256').update(String(wrappedJobId)).digest('hex').slice(0, 32)}`;
}

/**
 * Hold a Kimodo clip to the motion library's gate.
 * @param {unknown} raw the clip JSON the worker wrote
 * @returns {{ pass: boolean, reasons: string[], rules: string[], gateVersion: number }}
 */
export function gateBackupClip(raw) {
	const verdict = gateMotionClip(raw);
	return {
		pass: verdict.pass,
		reasons: verdict.reasons,
		rules: explainMotionGate(verdict.reasons),
		gateVersion: verdict.gateVersion,
	};
}
