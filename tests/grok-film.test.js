// "Describe a move" on /video-to-motion: the browser-side xAI client
// (src/grok-film.js) and the video pass-through (api/grok-film-video.js).
//
// Upstream bodies are trimmed copies of live answers recorded 2026-12-19:
//   [PLAN]  POST https://api.x.ai/v1/responses, grok-4.7, json_schema output
//   [VIDEO] GET  https://api.x.ai/v1/videos/{id}, grok-imagine-video-1.5-lite, done

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	LIMITS,
	checkPlan,
	checkVerdict,
	costOf,
	estimateVideoUsd,
	filmMove,
	formatUsd,
	isGrokVideoUrl,
	loadKey,
	normalizeKey,
	outputText,
	passes,
	planShot,
	retakePlan,
	saveKey,
	forgetKey,
	PLAN_PROMPT,
	downloadVideo,
} from '../src/grok-film.js';
import { grokVideoUrl } from '../api/grok-film-video.js';

const KEY = 'xai-abcdefghijklmnopqrstuvwxyz0123456789';
const VIDEO_URL = 'https://vidgen.x.ai/xai-vidgen-bucket/xai-video-b22e6eec-088b-9150-8ab6-cc9dbcdf4f3f.mp4';

const PLAN = {
	name: 'Jumping jacks',
	prompt: 'A front view of one person in a plain, evenly lit studio, whole body in frame, doing four jumping jacks.',
	view: 'front',
	seconds: 6,
	loop: true,
	key_poses: [
		{ at: 0.5, pose: 'standing, arms at the sides' },
		{ at: 1.2, pose: 'feet wide, hands overhead' },
	],
};

const VERDICT = {
	parts: ['head', 'torso', 'left_arm', 'right_arm', 'left_leg', 'right_leg'].map((part) => ({ part, score: 8, note: 'close' })),
	problems: [],
	score: 82,
	summary: 'The avatar follows the jumps and arm swings closely.',
	retry_prompt: '',
};

// [PLAN] shape: reasoning item first, then the message with output_text.
function responsesBody(json, ticks = 21_600_000) {
	return {
		object: 'response',
		status: 'completed',
		output: [
			{ type: 'reasoning', summary: [] },
			{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(json), annotations: [] }] },
		],
		usage: { input_tokens: 1356, output_tokens: 196, cost_in_usd_ticks: ticks },
	};
}

function memoryStorage() {
	const make = () => {
		const m = new Map();
		return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
	};
	return { localStorage: make(), sessionStorage: make() };
}

function jsonResponse(status, body) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('the visitor key', () => {
	it('accepts only keys shaped like xAI keys', () => {
		expect(normalizeKey(`  ${KEY}\n`)).toBe(KEY);
		expect(normalizeKey('sk-ant-abcdefghijklmnopqrstuvwxyz')).toBe('');
		expect(normalizeKey('xai-short')).toBe('');
		expect(normalizeKey('xai-has spaces in it 1234567890')).toBe('');
		expect(normalizeKey(undefined)).toBe('');
	});

	it('keeps the key for the tab by default and on the device only when asked', () => {
		const storage = memoryStorage();
		saveKey(KEY, false, storage);
		expect(storage.sessionStorage.getItem('twx_xai_byok')).toBe(KEY);
		expect(storage.localStorage.getItem('twx_xai_byok')).toBeNull();
		expect(loadKey(storage)).toEqual({ key: KEY, remembered: false });

		saveKey(KEY, true, storage);
		expect(storage.sessionStorage.getItem('twx_xai_byok')).toBeNull();
		expect(loadKey(storage)).toEqual({ key: KEY, remembered: true });

		forgetKey(storage);
		expect(loadKey(storage)).toEqual({ key: '', remembered: false });
	});

	it('ignores a stored value that is not a key', () => {
		const storage = memoryStorage();
		storage.localStorage.setItem('twx_xai_byok', '<script>');
		expect(loadKey(storage).key).toBe('');
	});
});

describe('costs', () => {
	it('reads xAI ticks as dollars', () => {
		expect(costOf({ cost_in_usd_ticks: 1_200_000_000 })).toBeCloseTo(0.12, 10); // [VIDEO] lite, 6 s
		expect(costOf({ cost_in_usd_ticks: 21_600_000 })).toBeCloseTo(0.00216, 10); // [PLAN]
		expect(costOf({})).toBeNull();
		expect(costOf(undefined)).toBeNull();
	});

	it('estimates clips at the measured per-second prices', () => {
		expect(estimateVideoUsd('full', 6)).toBeCloseTo(0.84, 10);
		expect(estimateVideoUsd('lite', 6)).toBeCloseTo(0.12, 10);
		expect(estimateVideoUsd('nonsense', 5)).toBeCloseTo(0.7, 10);
	});

	it('formats money for people', () => {
		expect(formatUsd(0.84)).toBe('$0.84');
		expect(formatUsd(0.002)).toBe('under 1 cent');
		expect(formatUsd(0)).toBe('$0.00');
	});
});

describe('model output is checked before use', () => {
	it('accepts a good plan and clamps its numbers', () => {
		expect(checkPlan(PLAN)).toEqual(PLAN);
		const long = checkPlan({ ...PLAN, seconds: 30, key_poses: [{ at: 99, pose: 'end' }] });
		expect(long.seconds).toBe(LIMITS.maxSeconds);
		expect(long.key_poses[0].at).toBe(LIMITS.maxSeconds);
		expect(checkPlan({ ...PLAN, seconds: 1 }).seconds).toBe(LIMITS.minSeconds);
	});

	it('rejects malformed plans', () => {
		expect(() => checkPlan(null)).toThrow();
		expect(() => checkPlan({ ...PLAN, prompt: 'short' })).toThrow(/too short/);
		expect(() => checkPlan({ ...PLAN, view: 'overhead' })).toThrow(/view/);
		expect(() => checkPlan({ ...PLAN, loop: 'yes' })).toThrow(/loop/);
		expect(() => checkPlan({ ...PLAN, seconds: 'six' })).toThrow(/seconds/);
	});

	it('accepts a good verdict and rejects a missing part or unknown kind', () => {
		expect(checkVerdict(VERDICT).score).toBe(82);
		expect(() => checkVerdict({ ...VERDICT, parts: VERDICT.parts.slice(1) })).toThrow(/head/);
		expect(() => checkVerdict({ ...VERDICT, problems: [{ kind: 'aliens', part: 'head', moments: [], detail: '' }] })).toThrow(/unknown/);
		expect(checkVerdict({ ...VERDICT, score: 400 }).score).toBe(100);
	});

	it('fails a high score with swapped limbs', () => {
		expect(passes(checkVerdict(VERDICT))).toBe(true);
		expect(passes(checkVerdict({ ...VERDICT, score: 59 }))).toBe(false);
		const swapped = { ...VERDICT, problems: [{ kind: 'swapped_limbs', part: 'left_arm', moments: [2, 3], detail: 'mirrored' }] };
		expect(passes(checkVerdict(swapped))).toBe(false);
	});

	it('uses the judge prompt for a retake, or repeats the framing rules', () => {
		expect(retakePlan(PLAN, { retry_prompt: 'A new prompt with a wider frame.' }).prompt).toBe('A new prompt with a wider frame.');
		expect(retakePlan(PLAN, { retry_prompt: '' }).prompt).toMatch(/^A front view[\s\S]*Keep the whole body in frame/);
		expect(retakePlan(PLAN, null).seconds).toBe(PLAN.seconds);
	});

	it('finds the text of a Responses answer after its reasoning item', () => {
		expect(JSON.parse(outputText(responsesBody(PLAN)))).toEqual(PLAN);
		expect(outputText({ output: [] })).toBe('');
	});

	it('keeps camera gear out of the planned shot', () => {
		// A live lite run filmed a tripod in front of the performer when the
		// prompt said "locked off on a tripod".
		expect(PLAN_PROMPT).toMatch(/Do not use the words tripod/);
	});
});

describe('calls go to xAI with the visitor key', () => {
	it('plans with structured output, without storing the request at xAI', async () => {
		const fetch = vi.fn(async () => jsonResponse(200, responsesBody(PLAN)));
		vi.stubGlobal('fetch', fetch);
		const { plan, usd } = await planShot(KEY, 'jumping jacks');
		expect(plan).toEqual(PLAN);
		expect(usd).toBeCloseTo(0.00216, 10);
		const [url, init] = fetch.mock.calls[0];
		expect(url).toBe('https://api.x.ai/v1/responses');
		expect(init.headers.authorization).toBe(`Bearer ${KEY}`);
		const body = JSON.parse(init.body);
		expect(body.model).toBe('grok-4.7');
		expect(body.store).toBe(false);
		expect(body.text.format.type).toBe('json_schema');
		// Default effort took 105 s live; low took 13 s.
		expect(body.reasoning).toEqual({ effort: 'low' });
	});

	it('names the problem when xAI refuses the key, the credits or the rate', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(400, { code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xa***yz.' })));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'key' });

		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(403, { error: 'Your team has run out of credits.' })));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'credits' });

		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(401, { error: 'Unauthorized' })));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'key' });

		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'Your team has either used all available credits or reached its monthly spending limit.' })));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'credits' });

		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'Too many requests' })));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'rate_limited' });

		vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'unreachable' });
	});

	it('rejects a malformed plan as a bad answer', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, responsesBody({ ...PLAN, view: 'overhead' }))));
		await expect(planShot(KEY, 'a walk')).rejects.toMatchObject({ code: 'bad_answer' });
	});

	it('films, polls and returns the clip with its reported cost', async () => {
		vi.useFakeTimers();
		const answers = [
			jsonResponse(200, { request_id: 'b22e6eec-088b-9150-8ab6-cc9dbcdf4f3f' }),
			jsonResponse(200, { status: 'pending', progress: 40 }),
			// [VIDEO]
			jsonResponse(200, {
				status: 'done',
				video: { url: VIDEO_URL, duration: 6, respect_moderation: true },
				model: 'grok-imagine-video-1.5-lite',
				usage: { cost_in_usd_ticks: 1_200_000_000 },
				progress: 100,
			}),
		];
		const fetch = vi.fn(async () => answers.shift());
		vi.stubGlobal('fetch', fetch);
		const progress = [];
		const done = filmMove(KEY, PLAN, { quality: 'lite', onProgress: (p) => progress.push(p.percent) });
		await vi.advanceTimersByTimeAsync(LIMITS.pollMs * 2 + 10);
		const film = await done;
		expect(film).toMatchObject({ url: VIDEO_URL, seconds: 6, model: 'grok-imagine-video-1.5-lite' });
		expect(film.usd).toBeCloseTo(0.12, 10);
		expect(progress).toEqual([0, 40]);
		const start = JSON.parse(fetch.mock.calls[0][1].body);
		expect(start).toMatchObject({ model: 'grok-imagine-video-1.5-lite', resolution: '480p', duration: 6, aspect_ratio: '16:9' });
	});

	it('reports a moderated clip as a refusal and keeps what it cost', async () => {
		vi.useFakeTimers();
		const answers = [
			jsonResponse(200, { request_id: 'b22e6eec-088b-9150-8ab6-cc9dbcdf4f3f' }),
			jsonResponse(200, { status: 'done', video: { url: '', respect_moderation: false }, usage: { cost_in_usd_ticks: 1_200_000_000 } }),
		];
		vi.stubGlobal('fetch', vi.fn(async () => answers.shift()));
		const done = filmMove(KEY, PLAN, { quality: 'lite' });
		const check = expect(done).rejects.toMatchObject({ code: 'refused' });
		await vi.advanceTimersByTimeAsync(LIMITS.pollMs + 10);
		await check;
		await done.catch((err) => expect(err.usd).toBeCloseTo(0.12, 10));
	});
});

describe('the paid clip is not lost to a bad connection', () => {
	const ok = () => new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200, headers: { 'content-type': 'video/mp4' } });

	it('tries the download again after a dropped connection or a server error', async () => {
		const answers = [() => { throw new TypeError('Failed to fetch'); }, () => jsonResponse(502, { message: 'upstream' }), ok];
		const fetch = vi.fn(async () => answers.shift()());
		vi.stubGlobal('fetch', fetch);
		const file = await downloadVideo(VIDEO_URL, 'Jumping jacks', { backoffMs: 1 });
		expect(file.name).toBe('jumping-jacks.mp4');
		expect(file.type).toBe('video/mp4');
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(fetch.mock.calls[0][0]).toBe(`/api/grok-film-video?url=${encodeURIComponent(VIDEO_URL)}`);
	});

	it('does not retry an expired link, and says so', async () => {
		const fetch = vi.fn(async () => jsonResponse(410, { message: 'expired' }));
		vi.stubGlobal('fetch', fetch);
		await expect(downloadVideo(VIDEO_URL, 'x', { backoffMs: 1 })).rejects.toMatchObject({ code: 'expired' });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('gives up after three failed attempts', async () => {
		const fetch = vi.fn(async () => jsonResponse(503, {}));
		vi.stubGlobal('fetch', fetch);
		await expect(downloadVideo(VIDEO_URL, 'x', { backoffMs: 1 })).rejects.toMatchObject({ code: 'failed', retryable: true });
		expect(fetch).toHaveBeenCalledTimes(3);
	});
});

describe('only Grok video links pass through three.ws', () => {
	it('accepts the clip links xAI returns', () => {
		expect(isGrokVideoUrl(VIDEO_URL)).toBe(true);
		expect(grokVideoUrl(VIDEO_URL)?.href).toBe(VIDEO_URL);
	});

	it('refuses every other link', () => {
		for (const raw of [
			'http://vidgen.x.ai/xai-vidgen-bucket/xai-video-b22e6eec-088b.mp4',
			'https://evil.example/xai-vidgen-bucket/xai-video-b22e6eec-088b.mp4',
			'https://vidgen.x.ai.evil.example/xai-vidgen-bucket/xai-video-b22e6eec-088b.mp4',
			'https://user:pw@vidgen.x.ai/xai-vidgen-bucket/xai-video-b22e6eec-088b.mp4',
			'https://vidgen.x.ai:8443/xai-vidgen-bucket/xai-video-b22e6eec-088b.mp4',
			'https://vidgen.x.ai/other-bucket/secret.mp4',
			`${VIDEO_URL}?redirect=https://evil.example`,
			'not a url',
			undefined,
		]) {
			expect(grokVideoUrl(raw)).toBeNull();
		}
		expect(isGrokVideoUrl('https://evil.example/video.mp4')).toBe(false);
	});
});
