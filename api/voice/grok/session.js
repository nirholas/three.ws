// /api/voice/grok/session: Grok Voice realtime session broker.
//
// GET   status: is Grok voice available to this visitor, which model, the
//       live voice roster and the audio rates. Holds nothing secret, so the
//       /voice/grok demo can decide between Grok and the existing voice chain
//       before it ever asks for the microphone. With a server key the answer
//       is the same for everyone and cacheable; without one it depends on the
//       visitor (their own key, signed in or not) and is never cached.
// POST  signed-in users only, rate limited. Body: { agent_id?, voice?, mode? }.
//       Mints a short-lived xAI client secret and returns
//       { client_secret, expires_at, ws_url, model, session }. The key never
//       leaves this process; the browser opens the realtime socket with the
//       secret as its `xai-client-secret.<secret>` subprotocol.
//
// Which key: the signed-in user's own Grok (xAI) key, saved at
// /api/user/provider-keys (api/_lib/agent-grok-key.js), comes first, so a user
// who brings a key pays for their own sessions; the server's GROK_API_KEY is
// the fallback. Usage events record which one paid (meta.key_source: own or
// platform).
//       mode: "world" (/voice/grok/world) adds the world-builder tools to the
//       session and, for a request from this site's own origin, a short-lived
//       `studio_token` the page uses to make models on /api/mcp-studio
//       (api/_lib/grok-world-token.js). Without mode the answer is unchanged.
//
// With neither key, POST answers 503 grok_voice_not_configured (also for a
// signed-out visitor, so embeds fall back to the standard voice chain as they
// always did) and GET says configured: false with byok: true. Never a fake
// session. Every mint attempt is recorded in usage_events as client_id
// `xai-voice` (meta.client_id, since usage_events.client_id only resolves
// registered OAuth clients).

import { env } from '../../_lib/env.js';
import { sql } from '../../_lib/db.js';
import { cors, json, method, readJson, error, wrap, rateLimited } from '../../_lib/http.js';
import { getRequestUser } from '../../_lib/auth.js';
import { limits } from '../../_lib/rate-limit.js';
import { isUuid } from '../../_lib/validate.js';
import { recordEvent } from '../../_lib/usage.js';
import {
	GROK_VOICE_DEFAULT_VOICE,
	GROK_VOICE_INPUT_RATE,
	GROK_VOICE_MODEL,
	GROK_VOICE_OUTPUT_RATE,
	GROK_VOICE_PRICE_PER_MINUTE,
} from '../../_lib/chat-models.js';
import {
	GROK_VOICE_SECRET_TTL_S,
	GrokVoiceError,
	buildSessionConfig,
	buildVoiceInstructions,
	isValidVoiceId,
	listVoices,
	mintClientSecret,
	parseVoiceMode,
	realtimeUrl,
} from '../../_lib/grok-voice.js';
import { isFirstPartyRequest, mintGrokWorldToken } from '../../_lib/grok-world-token.js';
import { loadOwnerGrokKey } from '../../_lib/agent-grok-key.js';

export const GROK_VOICE_CLIENT_ID = 'xai-voice';

async function loadAgent(agentId) {
	const [row] = await sql`
		SELECT id, user_id, name, description, persona_prompt, voice_provider, voice_id, meta
		FROM agent_identities
		WHERE id = ${agentId} AND deleted_at IS NULL
	`;
	return row || null;
}

function pickVoice(requested, agent) {
	if (isValidVoiceId(requested)) return requested.toLowerCase();
	if (agent?.voice_provider === 'grok' && isValidVoiceId(agent.voice_id)) return agent.voice_id.toLowerCase();
	return GROK_VOICE_DEFAULT_VOICE;
}

/** The key a signed-in user's session runs on: their own saved key first, then the server's. */
async function sessionKey(user) {
	const own = user ? await loadOwnerGrokKey(user.id) : null;
	if (own) return { apiKey: own, source: 'own' };
	if (env.GROK_API_KEY) return { apiKey: env.GROK_API_KEY, source: 'platform' };
	return null;
}

const NOT_CONFIGURED =
	'Grok voice is not enabled on this server yet. Sign in and add your own xAI key in account settings (/dashboard/account) to use it with your account; the standard voice chain is still available.';

async function handleStatus(req, res) {
	const base = {
		model: GROK_VOICE_MODEL,
		default_voice: GROK_VOICE_DEFAULT_VOICE,
		input_rate: GROK_VOICE_INPUT_RATE,
		output_rate: GROK_VOICE_OUTPUT_RATE,
		ttl_seconds: GROK_VOICE_SECRET_TTL_S,
		price_per_minute_usd: GROK_VOICE_PRICE_PER_MINUTE,
	};
	const serverKey = env.GROK_API_KEY;
	if (serverKey) {
		const voices = await listVoices({ apiKey: serverKey });
		return json(res, 200, { configured: true, ...base, voices }, { 'cache-control': 'public, max-age=300' });
	}
	// No server key: the answer depends on who is asking, so it is never cached.
	const user = await getRequestUser(req, res);
	const own = user ? await loadOwnerGrokKey(user.id) : null;
	const headers = { 'cache-control': 'private, no-store' };
	if (!own) return json(res, 200, { configured: false, byok: true, signed_in: Boolean(user), ...base, voices: [] }, headers);
	const voices = await listVoices({ apiKey: own });
	return json(res, 200, { configured: true, key: 'own', ...base, voices }, headers);
}

async function handleMint(req, res) {
	const user = await getRequestUser(req, res);
	const key = await sessionKey(user);
	if (!key) return error(res, 503, 'grok_voice_not_configured', NOT_CONFIGURED);
	if (!user) return error(res, 401, 'unauthorized', 'sign in to start a Grok voice session');
	const { apiKey } = key;

	const rl = await limits.grokVoiceSessionUser(user.id);
	if (!rl.success) return rateLimited(res, rl, 'Grok voice session limit reached, try again later');

	let body;
	try {
		body = await readJson(req, 8_000);
	} catch (e) {
		return error(res, e.status || 400, 'bad_request', e.message);
	}

	const { mode, error: modeError } = parseVoiceMode(body?.mode);
	if (modeError) return error(res, 400, 'bad_request', modeError);

	let agent = null;
	if (body?.agent_id != null && body.agent_id !== '') {
		if (!isUuid(String(body.agent_id))) return error(res, 400, 'bad_request', 'agent_id must be a uuid');
		agent = await loadAgent(String(body.agent_id));
		if (!agent) return error(res, 404, 'not_found', 'agent not found');
	}

	const voice = pickVoice(body?.voice, agent);
	const instructions = buildVoiceInstructions(agent, { owner: Boolean(agent && agent.user_id === user.id) });
	const started = Date.now();
	const meta = { client_id: GROK_VOICE_CLIENT_ID, voice, agent_id: agent?.id ?? null, ttl_seconds: GROK_VOICE_SECRET_TTL_S, key_source: key.source, ...(mode ? { mode } : {}) };

	let secret;
	try {
		secret = await mintClientSecret({ apiKey });
	} catch (err) {
		const e = err instanceof GrokVoiceError ? err : new GrokVoiceError('grok_voice_upstream_error', String(err?.message || err));
		recordEvent({
			userId: user.id,
			clientId: GROK_VOICE_CLIENT_ID,
			agentId: agent?.id ?? null,
			kind: 'voice_session',
			tool: 'grok_voice',
			status: 'error',
			provider: 'xai',
			model: GROK_VOICE_MODEL,
			latencyMs: Date.now() - started,
			meta: { ...meta, error: e.code, upstream_status: e.upstreamStatus },
		});
		return error(res, e.status, e.code, e.message);
	}

	recordEvent({
		userId: user.id,
		clientId: GROK_VOICE_CLIENT_ID,
		agentId: agent?.id ?? null,
		kind: 'voice_session',
		tool: 'grok_voice',
		provider: 'xai',
		model: GROK_VOICE_MODEL,
		latencyMs: Date.now() - started,
		meta: { ...meta, expires_at: secret.expiresAt },
	});

	const reply = {
		client_secret: secret.value,
		expires_at: secret.expiresAt,
		ws_url: realtimeUrl(),
		model: GROK_VOICE_MODEL,
		session: buildSessionConfig({ instructions, voice, mode }),
	};
	// The studio token never goes to another site's embed: only this origin's
	// page talks to its own /api/mcp-studio with it.
	if (mode === 'world' && isFirstPartyRequest(req)) reply.studio_token = await mintGrokWorldToken({ userId: user.id });

	return json(res, 200, reply, { 'cache-control': 'no-store' });
}

export default wrap(async function handler(req, res) {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (req.method === 'GET') return handleStatus(req, res);
	return handleMint(req, res);
});
