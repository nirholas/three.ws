// /api/tts/speak-in-language: repeat one line in another language, in a voice of
// that language. docs/multilingual-avatar.md.
//
//   GET  -> { languages: [{ code, tag, native, english, defaultVoice }], probedAt,
//             threshold }   the probe-confirmed set the switcher lists.
//   POST { text, from?: 'en', to, voice?, keep?: string[] }
//        -> { source, target: { code, tag, native, text }, voice, model, check,
//             audio: { base64, contentType, format, sampleRateHz, durationSec },
//             cached, timings }
//
// The line is translated on the NVIDIA translation lane, checked by
// back-translation with a second model (api/_lib/translation-check.js) and
// spoken on the Magpie lane exactly as /api/tts/speak calls it. Every failure
// answers a plain sentence and a code the client designs a state for:
//   400 invalid_text | unsupported_language (+ supported: the full set)
//   422 translation_check_failed (+ check: score, threshold, back-translation)
//   429 rate_limited
//   502 translation_invalid | speech_unavailable (+ translated: the checked line)
//   503 translation_unavailable

import { cors, method, readJson, error, json, wrap, rateLimited } from '../_lib/http.js';
import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { speakInLanguage, speakCapabilities } from '../_lib/speak-in-language.js';
import { SPEAK_LANGUAGES_PROBED_AT } from '../_lib/speak-languages.js';
import { CHECK_THRESHOLD } from '../_lib/translation-check.js';

export const maxDuration = 60;

const STATUS = {
	invalid_text: 400,
	unsupported_language: 400,
	translation_check_failed: 422,
	rate_limited: 429,
	translation_invalid: 502,
	speech_unavailable: 502,
	translation_unavailable: 503,
};

function failure(res, e) {
	const status = STATUS[e?.code];
	if (!status) throw e;
	const extra = {};
	if (e.code === 'unsupported_language') {
		extra.field = e.field;
		extra.supported = e.supported;
	}
	if (e.code === 'translation_check_failed' && e.check) extra.check = e.check;
	if (e.code === 'speech_unavailable' && e.translated) extra.translated = e.translated;
	if (e.code === 'rate_limited' && e.retryAfter) res.setHeader('retry-after', String(e.retryAfter));
	return error(res, status, e.code, e.message, extra);
}

export default wrap(async function handler(req, res) {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		return json(
			res,
			200,
			{ languages: speakCapabilities(), probedAt: SPEAK_LANGUAGES_PROBED_AT, threshold: CHECK_THRESHOLD },
			{ 'cache-control': 'public, max-age=300' },
		);
	}

	const session = await getSessionUser(req);
	const bearer = session ? null : await authenticateBearer(extractBearer(req));
	const userId = session?.id ?? bearer?.userId ?? null;
	const rl = userId ? await limits.speakLanguageUser(userId) : await limits.speakLanguageIp(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl, userId ? 'You have repeated a lot of lines this hour. Try again shortly.' : 'You have repeated a lot of lines this hour. Sign in for a higher limit.');
	}

	let body;
	try {
		body = await readJson(req, 20_000);
	} catch (e) {
		return error(res, e.status || 400, 'bad_request', e.message);
	}

	try {
		const out = await speakInLanguage({
			text: typeof body?.text === 'string' ? body.text : '',
			from: typeof body?.from === 'string' && body.from ? body.from : 'en',
			to: typeof body?.to === 'string' ? body.to : '',
			voice: typeof body?.voice === 'string' ? body.voice : undefined,
			keep: Array.isArray(body?.keep) ? body.keep.filter((k) => typeof k === 'string') : [],
		});
		return json(res, 200, out, { 'cache-control': 'no-store' });
	} catch (e) {
		return failure(res, e);
	}
});
