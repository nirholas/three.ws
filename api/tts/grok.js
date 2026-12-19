// POST /api/tts/grok: Grok text to speech with per-character timings, for
// avatar lip sync that follows the exact moment each character is spoken.
//
// Body: { text, voice?, language?, speed? }
// 200:  { audio_b64, mime, timing: { chars, times } | "estimated", duration, lane: "grok", voice }
//       `timing` is "estimated" only when xAI answered without timestamps; the
//       client then lays the text out on the measured duration and says so.
// 503:  { error: "grok_tts_unavailable", fallback: "/api/tts/speak" } when this
//       deployment has no xAI key. Never fake audio: the caller speaks on its
//       usual lane instead.
//
// Rate limited with the same per-user and per-IP TTS budgets as /api/tts/speak.
// Client: src/voice/timed-visemes.js. Guide: docs/voice-grok.md.

import { z } from 'zod';
import { cors, method, json, error, wrap, rateLimited, readJson, validationError } from '../_lib/http.js';
import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { parse } from '../_lib/validate.js';
import {
	synthesizeXaiSpeech,
	xaiTtsConfigured,
	XAI_TTS_SPEED_MIN,
	XAI_TTS_SPEED_MAX,
} from '../_lib/xai-tts.js';
import { isValidVoiceId } from '../_lib/grok-voice.js';
import { GROK_VOICE_DEFAULT_VOICE } from '../_lib/chat-models.js';

export const maxDuration = 60;

// The same ceiling as /api/tts/speak: one avatar line, not a book. xAI takes
// up to 60,000 characters, but the whole clip rides back as base64 in JSON.
export const GROK_TTS_ROUTE_MAX_CHARS = 4096;
export const GROK_TTS_FALLBACK = '/api/tts/speak';
const SYNTH_TIMEOUT_MS = 45_000;

export const grokTtsBody = z
	.object({
		text: z.string().trim().min(1, 'text is required').max(GROK_TTS_ROUTE_MAX_CHARS, `text exceeds ${GROK_TTS_ROUTE_MAX_CHARS} characters`),
		voice: z
			.string()
			.trim()
			.toLowerCase()
			.refine(isValidVoiceId, 'voice must be a Grok voice id (letters, digits, - or _)')
			.optional(),
		language: z
			.string()
			.trim()
			.regex(/^(auto|[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*)$/, 'language must be a BCP-47 code or "auto"')
			.optional(),
		speed: z.number().min(XAI_TTS_SPEED_MIN).max(XAI_TTS_SPEED_MAX).optional(),
	})
	.strict();

const STATUS_BY_KIND = { bad_request: 400, rate_limited: 429, timeout: 504, auth: 502, upstream: 502 };

export default wrap(async function handler(req, res) {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	let body;
	try {
		body = parse(grokTtsBody, await readJson(req, 50_000));
	} catch (e) {
		if (e.code === 'validation_error') return validationError(res, e);
		return error(res, e.status || 400, 'bad_request', e.message);
	}

	if (!xaiTtsConfigured()) {
		return error(res, 503, 'grok_tts_unavailable', 'The Grok voice is not available on this server', {
			fallback: GROK_TTS_FALLBACK,
		});
	}

	const session = await getSessionUser(req);
	const bearer = session ? null : await authenticateBearer(extractBearer(req));
	const userId = session?.id ?? bearer?.userId ?? null;
	const rl = userId ? await limits.ttsSpeakUser(userId) : await limits.ttsSpeakIp(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl, userId ? 'TTS rate limit exceeded, try again later' : 'TTS rate limit exceeded, sign in for a higher limit');
	}

	const voice = body.voice || GROK_VOICE_DEFAULT_VOICE;
	let out;
	try {
		out = await synthesizeXaiSpeech({
			text: body.text,
			voiceId: voice,
			language: body.language || 'auto',
			speed: body.speed,
			withTimestamps: true,
			timeoutMs: SYNTH_TIMEOUT_MS,
			track: { userId, surface: 'tts-grok' },
		});
	} catch (e) {
		if (e?.kind === 'no_key') {
			return error(res, 503, 'grok_tts_unavailable', 'The Grok voice is not available on this server', {
				fallback: GROK_TTS_FALLBACK,
			});
		}
		const status = STATUS_BY_KIND[e?.kind] || 502;
		return error(res, status, `grok_tts_${e?.kind || 'upstream'}`, e?.message || 'Grok speech failed', {
			fallback: GROK_TTS_FALLBACK,
		});
	}

	return json(
		res,
		200,
		{
			audio_b64: out.bytes.toString('base64'),
			mime: out.mime,
			timing: out.chars && out.times ? { chars: out.chars, times: out.times } : 'estimated',
			duration: out.duration,
			lane: 'grok',
			voice,
		},
		{ 'cache-control': 'no-store' },
	);
});
