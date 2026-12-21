// Grok films a move: the xAI calls behind "Describe a move" on /video-to-motion.
//
// Bring your own key. Every call here goes from the visitor's browser straight
// to api.x.ai with the key they pasted (xAI answers cross-origin requests from
// any site), so the key never reaches a three.ws server and the platform's own
// xAI key is never involved. The one thing that does pass through three.ws is
// the finished video file, because xAI's video host sends no CORS headers and
// the capture has to read its pixels; that request carries the video's public
// URL and nothing else (api/grok-film-video.js).
//
// The steps follow prompt-to-3d-animation (github.com/nirholas/prompt-to-3d-animation):
// grok-4.7 plans a shot made for motion capture, Grok Imagine films it, the
// page's own pose capture turns it into motion, and grok-4.7 vision compares
// the video with the animation.

import { GROK_DEFAULT_MODEL, XAI_VIDEO_MODELS } from '../api/_lib/chat-models.js';

export const XAI_BASE = 'https://api.x.ai/v1';
export const TEXT_MODEL = GROK_DEFAULT_MODEL;

// Prices measured on live runs (2026-12-19): the full model at 720p charged
// $0.84 for 6 s and lite at 480p $0.12 for 6 s. The API reports the real charge
// of every call, and that is what the page shows once a call returns.
export const VIDEO_MODELS = Object.freeze({
	full: Object.freeze({ id: XAI_VIDEO_MODELS.full.id, resolution: '720p', usdPerSecond: 0.14 }),
	lite: Object.freeze({ id: XAI_VIDEO_MODELS.lite.id, resolution: '480p', usdPerSecond: 0.02 }),
});

export const LIMITS = Object.freeze({
	minSeconds: 5,
	maxSeconds: 8,
	maxMoveLength: 160,
	maxPromptLength: 2000,
	videoTimeoutMs: 10 * 60_000,
	pollMs: 3000,
});

/** A check below this score, or one that finds swapped limbs or the wrong facing, fails. */
export const PASS_SCORE = 60;

/** One USD is 10,000,000,000 ticks in xAI's usage.cost_in_usd_ticks. */
const TICKS_PER_USD = 1e10;

export const SAMPLE_MOVES = Object.freeze(['jumping jacks', 'a victory dance', 'a zombie walk', 'a jab-cross', 'sit down on a chair']);

// ---------------------------------------------------------------------------
// The visitor's key
// ---------------------------------------------------------------------------

const KEY_NAME = 'twx_xai_byok';

/** A pasted key that looks like an xAI key, or '' when it does not. */
export function normalizeKey(raw) {
	const key = String(raw ?? '').trim();
	return /^xai-[A-Za-z0-9_-]{20,}$/.test(key) ? key : '';
}

/**
 * The saved key and where it lives. A key is kept for this tab by default, and
 * on this device only when the visitor ticks "remember".
 * @returns {{ key: string, remembered: boolean }}
 */
export function loadKey(storage = globalThis) {
	try {
		const remembered = normalizeKey(storage.localStorage?.getItem(KEY_NAME));
		if (remembered) return { key: remembered, remembered: true };
		return { key: normalizeKey(storage.sessionStorage?.getItem(KEY_NAME)), remembered: false };
	} catch {
		return { key: '', remembered: false };
	}
}

export function saveKey(key, remember, storage = globalThis) {
	try {
		storage.sessionStorage?.removeItem(KEY_NAME);
		storage.localStorage?.removeItem(KEY_NAME);
		if (!key) return;
		(remember ? storage.localStorage : storage.sessionStorage)?.setItem(KEY_NAME, key);
	} catch {
		// Private browsing can refuse storage; the key still works for this page view.
	}
}

export function forgetKey(storage = globalThis) {
	saveKey('', false, storage);
}

// ---------------------------------------------------------------------------
// Costs
// ---------------------------------------------------------------------------

/** The charge xAI reported for a call, in USD, or null when it reported none. */
export function costOf(usage) {
	const ticks = Number(usage?.cost_in_usd_ticks);
	return Number.isFinite(ticks) && ticks >= 0 ? ticks / TICKS_PER_USD : null;
}

/** List price of a clip, before it is made. */
export function estimateVideoUsd(quality, seconds) {
	const model = VIDEO_MODELS[quality] ?? VIDEO_MODELS.full;
	return model.usdPerSecond * seconds;
}

/** "$0.84", or "under 1 cent". */
export function formatUsd(usd) {
	if (!Number.isFinite(usd)) return '';
	if (usd > 0 && usd < 0.01) return 'under 1 cent';
	return `$${usd.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class GrokFilmError extends Error {
	/**
	 * @param {'key'|'credits'|'rate_limited'|'refused'|'unreachable'|'failed'|'timeout'|'bad_answer'|'expired'} code
	 * @param {string} message what the visitor reads
	 */
	constructor(code, message, extra = {}) {
		super(message);
		this.name = 'GrokFilmError';
		this.code = code;
		Object.assign(this, extra);
	}
}

const MODERATION_RE = /moderat|policy|safety|not allowed|prohibited|refus|inappropriate|content filter/i;

async function errorOf(res, step) {
	let message = '';
	try {
		const body = await res.json();
		message = String(body?.error?.message ?? body?.error ?? body?.message ?? body?.code ?? '');
	} catch {
		message = '';
	}
	const detail = message.slice(0, 240);
	// Credits first: xAI answers an empty balance with 403 or 429 and says so in the message.
	if (res.status === 402 || /credit|balance|billing|spending limit|quota/i.test(message)) {
		return new GrokFilmError('credits', 'Your xAI account is out of credits or over its spending limit. Add credits at console.x.ai, then try again.', { status: res.status, detail });
	}
	if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key|incorrect key|authoriz/i.test(message))) {
		return new GrokFilmError('key', 'xAI did not accept that API key. Check it at console.x.ai and paste it again.', { status: res.status, detail });
	}
	if (res.status === 429) {
		return new GrokFilmError('rate_limited', 'xAI is limiting requests on your key right now. Wait a minute and try again.', { status: res.status, detail });
	}
	if ((res.status === 400 || res.status === 422) && MODERATION_RE.test(message)) {
		return new GrokFilmError('refused', `Grok would not ${step} this move. Try describing it differently.`, { status: res.status, detail });
	}
	return new GrokFilmError('failed', `xAI could not ${step} right now (${res.status}).${detail ? ` It said: ${detail}` : ''}`, { status: res.status, detail });
}

async function xai(path, key, init, step, signal) {
	let res;
	try {
		res = await fetch(`${XAI_BASE}${path}`, {
			...init,
			headers: { authorization: `Bearer ${key}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
			signal,
		});
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new GrokFilmError('unreachable', 'Could not reach xAI from this browser. Check your connection, or turn off an extension that blocks api.x.ai, and try again.');
	}
	if (!res.ok) throw await errorOf(res, step);
	try {
		return await res.json();
	} catch {
		throw new GrokFilmError('bad_answer', `xAI answered the ${step} step with something that is not JSON. Try again.`);
	}
}

// ---------------------------------------------------------------------------
// Structured answers, checked before anything uses them
// ---------------------------------------------------------------------------

export const PARTS = Object.freeze(['head', 'torso', 'left_arm', 'right_arm', 'left_leg', 'right_leg']);
export const PROBLEM_KINDS = Object.freeze(['swapped_limbs', 'wrong_facing', 'wrong_pose', 'jitter', 'cropped', 'other']);

export const PLAN_SCHEMA = {
	type: 'object',
	properties: {
		name: { type: 'string', description: 'The move as a short clip title' },
		prompt: { type: 'string', description: 'The full prompt for the video model' },
		view: { type: 'string', enum: ['front', 'three-quarter', 'side'] },
		seconds: { type: 'integer', description: `Video length in seconds, ${LIMITS.minSeconds} to ${LIMITS.maxSeconds}` },
		loop: { type: 'boolean' },
		key_poses: {
			type: 'array',
			items: {
				type: 'object',
				properties: { at: { type: 'number' }, pose: { type: 'string' } },
				required: ['at', 'pose'],
				additionalProperties: false,
			},
		},
	},
	required: ['name', 'prompt', 'view', 'seconds', 'loop', 'key_poses'],
	additionalProperties: false,
};

export const VERDICT_SCHEMA = {
	type: 'object',
	properties: {
		parts: {
			type: 'array',
			items: {
				type: 'object',
				properties: { part: { type: 'string', enum: PARTS }, score: { type: 'integer' }, note: { type: 'string' } },
				required: ['part', 'score', 'note'],
				additionalProperties: false,
			},
		},
		problems: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: PROBLEM_KINDS },
					part: { type: 'string', enum: [...PARTS, 'whole_body'] },
					moments: { type: 'array', items: { type: 'integer' } },
					detail: { type: 'string' },
				},
				required: ['kind', 'part', 'moments', 'detail'],
				additionalProperties: false,
			},
		},
		score: { type: 'integer', description: 'Overall, 0 to 100' },
		summary: { type: 'string', description: 'One or two sentences' },
		retry_prompt: { type: 'string' },
	},
	required: ['parts', 'problems', 'score', 'summary', 'retry_prompt'],
	additionalProperties: false,
};

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
function text(v, field, max) {
	if (typeof v !== 'string') throw new Error(`${field} is not text`);
	return v.trim().slice(0, max);
}
function number(v, field) {
	if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${field} is not a number`);
	return v;
}

/** A shot plan from Grok, validated and clamped, or a thrown Error. */
export function checkPlan(value) {
	if (!isObject(value)) throw new Error('the plan is not an object');
	const prompt = text(value.prompt, 'prompt', LIMITS.maxPromptLength);
	if (prompt.length < 20) throw new Error('the video prompt is too short');
	const { view } = value;
	if (view !== 'front' && view !== 'three-quarter' && view !== 'side') throw new Error('view is not front, three-quarter or side');
	if (typeof value.loop !== 'boolean') throw new Error('loop is not true or false');
	if (!Array.isArray(value.key_poses)) throw new Error('key_poses is not a list');
	const seconds = clamp(Math.round(number(value.seconds, 'seconds')), LIMITS.minSeconds, LIMITS.maxSeconds);
	return {
		name: text(value.name, 'name', 48) || 'Move',
		prompt,
		view,
		seconds,
		loop: value.loop,
		key_poses: value.key_poses.slice(0, 6).map((pose, i) => {
			if (!isObject(pose)) throw new Error(`key pose ${i + 1} is not an object`);
			return { at: clamp(number(pose.at, 'key pose time'), 0, seconds), pose: text(pose.pose, 'key pose', 200) };
		}),
	};
}

/** A capture verdict from Grok, validated and clamped, or a thrown Error. */
export function checkVerdict(value) {
	if (!isObject(value)) throw new Error('the verdict is not an object');
	if (!Array.isArray(value.parts) || !Array.isArray(value.problems)) throw new Error('parts or problems is not a list');
	const parts = PARTS.map((part) => {
		const found = value.parts.find((p) => isObject(p) && p.part === part);
		if (!found) throw new Error(`no score for ${part}`);
		return { part, score: clamp(Math.round(number(found.score, `${part} score`)), 0, 10), note: text(found.note, `${part} note`, 300) };
	});
	const problems = value.problems.slice(0, 20).map((p, i) => {
		if (!isObject(p)) throw new Error(`problem ${i + 1} is not an object`);
		const kind = PROBLEM_KINDS.find((k) => k === p.kind);
		const part = [...PARTS, 'whole_body'].find((k) => k === p.part);
		if (!kind || !part) throw new Error(`problem ${i + 1} has an unknown kind or part`);
		const moments = Array.isArray(p.moments) ? p.moments.filter((m) => Number.isInteger(m) && m >= 1 && m <= 50).slice(0, 20) : [];
		return { kind, part, moments, detail: text(p.detail, 'problem detail', 400) };
	});
	return {
		parts,
		problems,
		score: clamp(Math.round(number(value.score, 'score')), 0, 100),
		summary: text(value.summary, 'summary', 600),
		retry_prompt: text(value.retry_prompt, 'retry prompt', LIMITS.maxPromptLength),
	};
}

export function passes(verdict) {
	return verdict.score >= PASS_SCORE && !verdict.problems.some((p) => p.kind === 'swapped_limbs' || p.kind === 'wrong_facing');
}

/** The plan for another take: the judge's prompt when it wrote one, otherwise the framing rules repeated. */
export function retakePlan(plan, verdict) {
	const prompt =
		verdict?.retry_prompt?.trim() ||
		`${plan.prompt}\nKeep the whole body in frame from head to feet the entire time, with clear space around it, and keep every arm and leg in view.`;
	return { ...plan, prompt: prompt.slice(0, LIMITS.maxPromptLength) };
}

/** The JSON text of a Responses API answer. */
export function outputText(response) {
	for (const item of Array.isArray(response?.output) ? response.output : []) {
		if (item?.type !== 'message') continue;
		for (const part of Array.isArray(item.content) ? item.content : []) {
			if (part?.type === 'output_text' && typeof part.text === 'string') return part.text;
		}
	}
	if (typeof response?.output_text === 'string') return response.output_text;
	return '';
}

function parseAnswer(response, check, step) {
	try {
		return check(JSON.parse(outputText(response)));
	} catch (err) {
		throw new GrokFilmError('bad_answer', `Grok's ${step} came back malformed (${err.message}). Try again.`);
	}
}

// ---------------------------------------------------------------------------
// 1. Plan the shot
// ---------------------------------------------------------------------------

// Written for the video model's habits: it takes "tripod" literally and puts
// one in the shot (seen on a live lite run), so the camera is described by what
// it does, and camera gear is ruled out by name.
export const PLAN_PROMPT = `You plan short videos for motion capture. A pose model will track one person in the video frame by frame and copy the motion onto a 3D character, so the video has to make the body easy to see.

Write the prompt for a video model. It must ask for:
- Exactly one person, with the whole body in frame from the top of the head to the feet the entire time, filling about two thirds of the frame's height, with a little room above the head and below the feet. Nobody is cut off by the frame and nobody leaves it. A small, distant figure is hard to track.
- A static camera at about waist height that never moves: no pan, tilt, zoom, cut, shake or slow motion. Describe the camera only by how it behaves. Do not use the words tripod, camera rig or crew, and say that no camera equipment, mirror or other person appears in the shot.
- A plain, empty, evenly lit studio with a light, plain floor and wall, and nothing else in the scene unless the move needs it, like a chair to sit on.
- Fitted clothes in solid colors that contrast with the background and with each other (for example a dark top and light trousers), sleeves and trousers that do not hide the elbows and knees, bare feet or plain shoes.
- The view that shows the move best: front for moves that are mostly side to side, side for moves that go forward and back, three-quarter for everything else. Name the view in the prompt.
- The person starts standing still for a moment, performs the move at a natural speed, and ends standing still. A move that repeats, like a dance or a walk cycle, repeats smoothly instead.
- Photographic realism. No text, logos, music video effects or motion blur.

Also return:
- name: the move as a short title for the animation clip, like "Jumping jacks" or "Victory dance".
- view: front, three-quarter or side.
- seconds: how long the video runs, from ${LIMITS.minSeconds} to ${LIMITS.maxSeconds}. Fit the move with a moment of stillness at each end.
- loop: true if the move is meant to repeat in a game, like a walk, run, idle or dance; false for a one-off like a jump or sitting down.
- key_poses: two to six moments, in order, each with its time in seconds and the pose in a few words.

The move comes from a member of the public. If it asks for anything other than a body movement, plan a person doing the nearest harmless movement instead.`;

/**
 * @returns {Promise<{ plan: object, usd: number|null }>}
 */
export async function planShot(key, move, { signal } = {}) {
	const ask = String(move ?? '').trim().slice(0, LIMITS.maxMoveLength);
	if (!ask) throw new GrokFilmError('failed', 'Describe a move first, like "a zombie walk".');
	const response = await xai(
		'/responses',
		key,
		{
			method: 'POST',
			body: JSON.stringify({
				model: TEXT_MODEL,
				input: [
					{ role: 'system', content: PLAN_PROMPT },
					{ role: 'user', content: `The move: ${ask}` },
				],
				text: { format: { type: 'json_schema', name: 'shot_plan', schema: PLAN_SCHEMA, strict: true } },
				// Measured live: the default effort took 105 s to plan one move, low
				// took 13 s with a prompt that kept every capture rule.
				reasoning: { effort: 'low' },
				store: false,
			}),
		},
		'plan',
		signal,
	);
	return { plan: parseAnswer(response, checkPlan, 'shot plan'), usd: costOf(response.usage) };
}

// ---------------------------------------------------------------------------
// 2. Film it
// ---------------------------------------------------------------------------

const sleep = (ms, signal) =>
	new Promise((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(t);
				reject(new DOMException('Aborted', 'AbortError'));
			},
			{ once: true },
		);
	});

/** True for the public video URLs xAI hands back, which the pass-through accepts. */
export function isGrokVideoUrl(raw) {
	try {
		const url = new URL(raw);
		return url.protocol === 'https:' && url.hostname === 'vidgen.x.ai' && !url.username && !url.password && /\.mp4$/i.test(url.pathname);
	} catch {
		return false;
	}
}

/**
 * Start a clip and wait for it.
 * @param {(p: { percent: number, requestId: string }) => void} [onProgress]
 * @returns {Promise<{ url: string, seconds: number, requestId: string, usd: number|null, model: string }>}
 */
export async function filmMove(key, plan, { quality = 'full', signal, onProgress } = {}) {
	const model = VIDEO_MODELS[quality] ?? VIDEO_MODELS.full;
	const started = await xai(
		'/videos/generations',
		key,
		{
			method: 'POST',
			body: JSON.stringify({
				model: model.id,
				prompt: plan.prompt,
				duration: plan.seconds,
				aspect_ratio: '16:9',
				resolution: model.resolution,
			}),
		},
		'film',
		signal,
	);
	const requestId = String(started?.request_id ?? '');
	if (!/^[A-Za-z0-9-]{8,80}$/.test(requestId)) throw new GrokFilmError('bad_answer', 'xAI started the video without a request id. Try again.');
	onProgress?.({ percent: 0, requestId });

	const deadline = Date.now() + LIMITS.videoTimeoutMs;
	while (Date.now() < deadline) {
		await sleep(LIMITS.pollMs, signal);
		const job = await xai(`/videos/${encodeURIComponent(requestId)}`, key, { method: 'GET' }, 'film', signal);
		if (job?.status === 'pending') {
			onProgress?.({ percent: clamp(Number(job.progress) || 0, 0, 99), requestId });
			continue;
		}
		const usd = costOf(job?.usage);
		if (job?.status === 'done') {
			if (job.video?.respect_moderation === false) {
				throw new GrokFilmError('refused', "Grok Imagine's moderation blocked this video, so there is nothing to capture. Try describing the move differently.", { usd, requestId });
			}
			const url = String(job.video?.url ?? '');
			if (!isGrokVideoUrl(url)) throw new GrokFilmError('bad_answer', 'xAI finished the video but sent a link this page cannot open. Try again.', { usd, requestId });
			return { url, seconds: Number(job.video?.duration) || plan.seconds, requestId, usd, model: model.id };
		}
		const reason = String(job?.error?.message ?? '').slice(0, 240);
		if (job?.error?.code === 'invalid_argument' || job?.error?.code === 'permission_denied' || MODERATION_RE.test(reason)) {
			throw new GrokFilmError('refused', `Grok Imagine would not make this video${reason ? `: ${reason}` : ''}. Try describing the move differently.`, { usd, requestId });
		}
		throw new GrokFilmError('failed', `Grok Imagine could not finish the video${reason ? `: ${reason}` : ''}. Try again.`, { usd, requestId });
	}
	throw new GrokFilmError('timeout', `The video was not done after ${LIMITS.videoTimeoutMs / 60_000} minutes. Try again in a while.`, { requestId });
}

/**
 * Download a finished clip through the pass-through, as a File the capture can
 * read. The visitor has paid for the clip by now, so a dropped connection or a
 * server error is tried again (three attempts) before it is reported; a link
 * that has expired or is refused is not.
 */
export async function downloadVideo(url, name, { signal, attempts = 3, backoffMs = 1500 } = {}) {
	if (!isGrokVideoUrl(url)) throw new GrokFilmError('bad_answer', 'That is not a Grok video link.');
	let lastError;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		if (attempt > 1) await sleep(backoffMs * (attempt - 1), signal);
		try {
			return await downloadOnce(url, name, signal);
		} catch (err) {
			if (err?.name === 'AbortError' || !err?.retryable) throw err;
			lastError = err;
		}
	}
	throw lastError;
}

async function downloadOnce(url, name, signal) {
	let res;
	try {
		res = await fetch(`/api/grok-film-video?url=${encodeURIComponent(url)}`, { signal });
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new GrokFilmError('unreachable', 'The video could not be downloaded. Check your connection and try again.', { retryable: true });
	}
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		const code = res.status === 429 ? 'rate_limited' : res.status === 410 ? 'expired' : 'failed';
		const message =
			res.status === 410
				? 'The video link from xAI has expired, so this clip can no longer be downloaded. Film the move again.'
				: res.status >= 500
					? 'The video could not be downloaded right now. Try again in a moment.'
					: body?.message || `The video could not be downloaded (${res.status}). Try again.`;
		throw new GrokFilmError(code, message, { status: res.status, retryable: res.status >= 500 });
	}
	let blob;
	try {
		blob = await res.blob();
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new GrokFilmError('unreachable', 'The video download broke off. Try again.', { retryable: true });
	}
	const slug = String(name || 'grok-move').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'grok-move';
	return new File([blob], `${slug}.mp4`, { type: 'video/mp4' });
}

// ---------------------------------------------------------------------------
// 3. Check the capture
// ---------------------------------------------------------------------------

export const JUDGE_PROMPT = `You check motion capture. The image shows numbered moments from a video of a person. In each pair the video frame is on the left, and on the right is a 3D avatar animated from that video at the same moment, seen from a camera in front of the stage.

The avatar is a different body from the person and its camera is not exactly the video's, so judge the pose, not the look, the framing or the size. You are judging the capture, not the performance: score how faithfully the avatar copies what the person in the video does. If the video does not show the move asked for, say so in the summary, but it does not lower the score.

For each body part (head, torso, left_arm, right_arm, left_leg, right_leg), score from 0 to 10 how closely the avatar matches the person across the moments, and say what is off in a few words.

Then list every problem you see. Use one of these kinds:
- swapped_limbs: the avatar's left and right are mixed up compared to the person's. Only call this when it is clear in several moments.
- wrong_facing: the avatar faces a different way than the person.
- wrong_pose: a limb is bent, raised or placed differently from the person's.
- jitter: the measured noise is high, or limbs jump between moments.
- cropped: part of the person is outside the video frame, so that part cannot be captured.
- other: anything else.

Give an overall score from 0 to 100. A clip a game developer could use as is scores 80 or more. Below ${PASS_SCORE}, it needs a new video.

If the score is below ${PASS_SCORE}, write retry_prompt: a complete new prompt for the video model that keeps the move but avoids the problems that came from the video, like a cropped body, a moving camera, baggy clothes, a limb hidden behind the body, or camera equipment in the shot. Otherwise leave it empty.`;

/**
 * @param {Blob} sheet PNG or JPEG contact sheet
 * @param {{ seen: number, flagged: number }} measured share of frames the person was seen in, and moments the capture flagged
 * @returns {Promise<{ verdict: object, usd: number|null }>}
 */
export async function judgeCapture(key, sheet, move, measured, { signal } = {}) {
	const dataUrl = await blobToDataUrl(sheet);
	const numbers = [
		`The move asked for: ${String(move).slice(0, LIMITS.maxMoveLength)}.`,
		`Measured on the whole clip: the person was found in ${Math.round(measured.seen * 100)}% of frames`,
		`and the capture flagged ${measured.flagged} moment${measured.flagged === 1 ? '' : 's'} where the person was hidden or out of view.`,
	].join(' ');
	const response = await xai(
		'/responses',
		key,
		{
			method: 'POST',
			body: JSON.stringify({
				model: TEXT_MODEL,
				input: [
					{ role: 'system', content: JUDGE_PROMPT },
					{
						role: 'user',
						content: [
							{ type: 'input_image', image_url: dataUrl, detail: 'high' },
							{ type: 'input_text', text: numbers },
						],
					},
				],
				text: { format: { type: 'json_schema', name: 'capture_verdict', schema: VERDICT_SCHEMA, strict: true } },
				// The image and numbers say what to look at; low effort answers in
				// seconds and measured as consistent as medium in the standalone app.
				reasoning: { effort: 'low' },
				store: false,
			}),
		},
		'check',
		signal,
	);
	return { verdict: parseAnswer(response, checkVerdict, 'check'), usd: costOf(response.usage) };
}

function blobToDataUrl(blob) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}
