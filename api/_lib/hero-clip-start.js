// Starting a Grok Imagine Video hero clip: the core behind
// POST /api/v1/models/hero-clip (docs/hero-clips.md), shared with the 3D
// Studio MCP tool render_model_video so an agent and a person start a clip
// through exactly the same renders, limits and xAI request.
//
// startHeroClip() never writes a response. It answers one of:
//   { data }                       the job started (the endpoint's 202 body)
//   { failure, retryAfter?, extra} a heroClipFailure() code, plus what to send
//                                  with it (no key, or an account outside the
//                                  team: the honest fallback)
//   { limited, message, extra? }   a burst or daily limit result to refuse with
//   { renderFailed: true }         the model could not be rendered

import { limits } from './rate-limit.js';
import { env } from './env.js';
import {
	renderFirstFrame,
	renderTurntableRefs,
	pngDataUri,
	refRenderUrl,
	planAngles,
	FIRST_FRAME_WIDTH,
	FIRST_FRAME_HEIGHT,
	FIRST_FRAME_ANGLE,
	REF_BACKGROUND,
} from './glb-turntable-refs.js';
import { XaiVideoError, xaiVideoConfigured, videoModel, buildVideoRequest, createVideoJob } from './xai-video.js';
import { heroClipPreset, presetPrompt, heroClipDailyCap, encodeHeroClipJob } from './hero-clip.js';
import { hostXaiAllowed } from './xai-access.js';

export const HERO_CLIP_PATH = '/api/v1/models/hero-clip';

export const RENDER_FAILED_MESSAGE =
	'We could not render this model, so there is nothing to make a clip from. Check that the GLB opens in the viewer, then try again.';

function origin() {
	return env.APP_ORIGIN || 'https://three.ws';
}

export function absoluteUrl(path) {
	return path.startsWith('http') ? path : `${origin()}${path}`;
}

/** The parts of a resolved source that are safe to show anyone. */
export function publicSource(source) {
	return { kind: source.kind, id: source.id, title: source.title, page: source.page };
}

/**
 * Real renders of the caller's model through the repo's own encoders: the
 * APNG turntable (/api/render/animate) and one still per reference angle.
 * Paths are same-origin; absoluteUrl() makes them shareable.
 */
export function fallbackFor(source) {
	const q = new URLSearchParams({
		src: source.glbUrl,
		spin: '360',
		frames: '36',
		fps: '12',
		size: '480',
		bg: REF_BACKGROUND,
	});
	return {
		turntable_url: `/api/render/animate?${q}`,
		refs: planAngles().map(({ azimuth, elevation }) => ({
			azimuth,
			elevation,
			url: refRenderUrl({ glbUrl: source.glbUrl, azimuth, elevation, size: 384 }),
		})),
	};
}

/**
 * Render the model and start the xAI job for one signed-in account.
 *
 * @param {object} opts
 * @param {{ kind: string, id: string|null, title: string, glbUrl: string, page: string|null }} opts.source
 * @param {{ preset: string, duration: number, tier: 'lite'|'full' }} opts.options
 * @param {string} opts.userId
 */
export async function startHeroClip({ source, options, userId }) {
	if (!xaiVideoConfigured()) {
		return { failure: 'not_configured', extra: { available: false, source: publicSource(source), fallback: fallbackFor(source) } };
	}
	// The platform key is for the team until every Grok feature is tested
	// (api/_lib/xai-access.js); everyone else gets the same real renders.
	if (!(await hostXaiAllowed(userId))) {
		return { failure: 'internal_only', extra: { available: false, source: publicSource(source), fallback: fallbackFor(source) } };
	}

	// Rendering is our CPU, so the burst limit runs before it; the daily cap
	// is consumed only once the renders exist and the paid call is next.
	const burst = await limits.heroClipBurst(`user:${userId}`);
	if (!burst.success) return { limited: burst, message: 'Too many hero clips started at once. Wait a moment and try again.' };

	let frame;
	let refs = [];
	let msPerAngle;
	try {
		frame = await renderFirstFrame({ glbUrl: source.glbUrl });
		msPerAngle = frame.ms;
		if (options.tier === 'full') {
			const out = await renderTurntableRefs({ glbUrl: source.glbUrl });
			refs = out.refs;
			msPerAngle = Math.round((frame.ms + out.totalMs) / (refs.length + 1));
		}
	} catch (err) {
		console.warn('[hero-clip] render failed:', err?.message);
		return { renderFailed: true };
	}

	const cap = heroClipDailyCap();
	const daily = await limits.heroClipDaily(`user:${userId}`, cap);
	if (!daily.success) {
		return {
			limited: daily,
			message: `You have made ${cap} hero clips today, the daily limit. It resets within 24 hours.`,
			extra: { daily_cap: cap },
		};
	}

	const requestBody = buildVideoRequest({
		tier: options.tier,
		prompt: presetPrompt(options.preset, { title: source.title }),
		duration: options.duration,
		firstFrame: pngDataUri(frame.png),
		references: refs.map((r) => pngDataUri(r.png)),
		loop: heroClipPreset(options.preset).loop,
	});

	let requestId;
	try {
		({ requestId } = await createVideoJob(requestBody, { apiKey: env.GROK_API_KEY }));
	} catch (err) {
		if (!(err instanceof XaiVideoError)) throw err;
		console.warn('[hero-clip] create failed:', err.code, err.providerCode || '', err.detail || err.message);
		return { failure: err.code, retryAfter: err.code === 'rate_limited' ? err.retryAfter : undefined };
	}

	const poster = absoluteUrl(
		refRenderUrl({
			glbUrl: source.glbUrl,
			...FIRST_FRAME_ANGLE,
			width: FIRST_FRAME_WIDTH,
			height: FIRST_FRAME_HEIGHT,
		}),
	);
	const job = encodeHeroClipJob({
		requestId,
		userId,
		tier: options.tier,
		preset: options.preset,
		seconds: options.duration,
		source: publicSource(source),
		poster,
	});
	return {
		data: {
			status: 'generating',
			job,
			poll_url: `${HERO_CLIP_PATH}?job=${encodeURIComponent(job)}`,
			request_id: requestId,
			preset: options.preset,
			tier: options.tier,
			model: videoModel(options.tier).id,
			seconds: options.duration,
			renders: { count: 1 + refs.length, ms_per_angle: msPerAngle },
			poster,
			source: publicSource(source),
			daily: { limit: cap, remaining: Math.max(0, Number(daily.remaining ?? 0)) },
		},
	};
}
