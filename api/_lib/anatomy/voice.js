// Grok Voice tour guide on three.ws's anatomy key.
//
//   mintGuideSession({ design }) → { client_secret, expires_at, ws_url, model,
//                                    voice, max_minutes, session }
//
// The visitor's own xAI key comes first on /anatomy: the browser mints its
// secret at api.x.ai itself and never calls this. This is the backup for a
// visitor who skips that, paid from ANATOMY_XAI_KEY (api/_lib/xai-key-gate.js:
// a key of its own, for the anatomy tour only, owner decision 2026-12-20).
// The caller (api/anatomy.js) rate limits per IP and per day before minting.
//
// The session config is built here from the saved design, the same config the
// browser builds for a BYOK session (src/anatomy/voice-guide-session.js).
// Every mint is recorded in usage_events as client_id 'xai-anatomy-voice'.

import { anatomyXaiKey } from '../xai-key-gate.js';
import { recordEvent } from '../usage.js';
import { GROK_VOICE_MODEL } from '../chat-models.js';
import { GrokVoiceError, mintClientSecret, realtimeUrl } from '../grok-voice.js';
import { GUIDE_MAX_MINUTES, GUIDE_VOICE, buildGuideSession } from '../../../src/anatomy/voice-guide-session.js';
import { AnatomyError } from './service.js';

export const GUIDE_CLIENT_ID = 'xai-anatomy-voice';

/** True when the anatomy key is installed, so the page can offer the backup lane. */
export function guideOnPlatform() {
	return Boolean(anatomyXaiKey());
}

export async function mintGuideSession({ design, mint = mintClientSecret }) {
	const apiKey = anatomyXaiKey();
	if (!apiKey) throw new AnatomyError('voice_not_configured', 'The Grok voice guide needs your own xAI key on this server. Paste one to start.', 503);
	if (!design?.spec?.parts?.length) throw new AnatomyError('invalid_design', 'This machine has nothing for the guide to talk about.', 400);

	const started = Date.now();
	const meta = { client_id: GUIDE_CLIENT_ID, design_id: design.id, voice: GUIDE_VOICE, key_source: 'anatomy' };
	let secret;
	try {
		secret = await mint({ apiKey });
	} catch (err) {
		const e = err instanceof GrokVoiceError ? err : new GrokVoiceError('grok_voice_upstream_error', String(err?.message || err));
		recordEvent({ userId: null, clientId: GUIDE_CLIENT_ID, kind: 'voice_session', tool: 'anatomy_voice', status: 'error', provider: 'xai', model: GROK_VOICE_MODEL, latencyMs: Date.now() - started, meta: { ...meta, error: e.code, upstream_status: e.upstreamStatus } });
		const busy = e.code === 'grok_voice_rate_limited';
		throw new AnatomyError(busy ? 'voice_busy' : 'voice_unavailable', busy ? 'Grok voice is busy right now. Try again in a minute, or use your own xAI key.' : 'Grok voice did not start. Try again, or use your own xAI key.', busy ? 503 : 502);
	}
	recordEvent({ userId: null, clientId: GUIDE_CLIENT_ID, kind: 'voice_session', tool: 'anatomy_voice', provider: 'xai', model: GROK_VOICE_MODEL, latencyMs: Date.now() - started, meta: { ...meta, expires_at: secret.expiresAt } });

	return {
		client_secret: secret.value,
		expires_at: secret.expiresAt,
		ws_url: realtimeUrl(),
		model: GROK_VOICE_MODEL,
		voice: GUIDE_VOICE,
		max_minutes: GUIDE_MAX_MINUTES,
		session: buildGuideSession(design.spec),
	};
}
