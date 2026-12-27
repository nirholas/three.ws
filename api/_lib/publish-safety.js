// Brand-safety classifier for content THIS PLATFORM PUBLISHES outward.
//
// Scope is deliberately narrow: the only caller is the Sketchfab showcase cron
// (api/cron/sketchfab-showcase.js), which uploads visitor-generated 3D models to
// our own official Sketchfab account. That is an outbound publishing decision
// under our brand on a third party's platform, subject to their terms, so we
// screen what we push there alongside the local denylist in _lib/sketchfab.js.
//
// ── THIS IS NOT A CHAT FILTER ────────────────────────────────────────────────
// It used to also pre-screen anonymous chat, concierge, widget, and agent-idea
// input. That is gone (owner directive 2026-08-07): no three.ws surface screens
// what a user may ASK. An 8B classifier judging a single message with no
// conversation context flagged plenty of ordinary questions, and a refusal the
// user never earned is worse than an answer the model itself would have
// declined. Whatever safety judgment the serving model makes is now the only
// one those routes apply. Do not wire this module back into a chat path.
//
// ── FAIL-OPEN ────────────────────────────────────────────────────────────────
// A timeout, an outage, a bad key, a non-200, an unparseable reply: ANY failure
// returns { flagged: false } and publishing proceeds. The only outcome that
// blocks an upload is a successful, parsed "unsafe" verdict.
//
// Autonomous-spend governance is a separate concern and stays with IBM Granite
// Guardian (granite-guardian.js). Probe + schema: tasks/nvidia-nim/probes/moderation.md

const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';

// nvidia/llama-3.1-nemotron-safety-guard-8b-v3 (NemoGuard content safety v3)
// returns the same JSON verdict + named categories as its predecessor. NVIDIA
// retired llama-3.1-nemoguard-8b-content-safety on 2026-11-16 (HTTP 410), and
// because this module fails open that retirement silently disabled the screen,
// so the default tracks the served successor. Measured in
// docs/nvidia/evals/guardrails-2026-11-16.md. Override via PUBLISH_SAFETY_MODEL;
// the parser also understands the Llama-Guard `unsafe\nS#` text form, so
// meta/llama-guard-4-12b is a drop-in.
const DEFAULT_MODEL = 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3';

// Fallback lanes, added 2026-12-27 after NVIDIA removed every hosted safety model
// (nemotron-safety-guard-8b-v3 and nemoguard topic-control answer 404 "Function id
// ... not found" while /v1/models still lists them). The public-listing screen
// (content-safety.js) fails closed, so it had answered 'undecided' on every model
// since 2026-12-10. Every lane below is free at the time of writing, each on its own
// host and quota, tried in this order until one returns a parsed verdict:
//
//   openai-moderation  omni-moderation-latest. Free on any OpenAI API account
//                      (5,000 requests a day on the free tier), never counted as
//                      spend. OPENAI_MODERATION_API_KEY, else OPENAI_API_KEY. Only
//                      the categories this screen cares about count (MODERATION_BLOCK).
//   cloudflare         Llama Guard 3 8B on Workers AI. Free within 10,000 neurons a
//                      day; ~0.4 s and ~9 neurons a prompt (measured 2026-12-27).
//                      Same CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_API_TOKEN pair as
//                      the vision chain. Override via PUBLISH_SAFETY_CF_MODEL.
//   local              any OpenAI-compatible server we run ourselves, e.g. Ollama
//                      with llama-guard3:1b on the app server. No quota, no third
//                      party. SAFETY_LOCAL_URL (base URL ending in /v1) and
//                      SAFETY_LOCAL_MODEL; SAFETY_LOCAL_API_KEY only if it needs one.
//   groq               openai/gpt-oss-safeguard-20b on Groq, judging against
//                      SAFEGUARD_POLICY. Free tier is 3 a minute and 100 a day per
//                      model (2026-12-27), so it sits last. GROQ_API_KEY, the key the
//                      chat lane already uses. Override via PUBLISH_SAFETY_GROQ_MODEL.
//                      (Groq decommissioned llama-guard-4-12b.)
const DEFAULT_CF_MODEL = '@cf/meta/llama-guard-3-8b';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-safeguard-20b';
const DEFAULT_LOCAL_MODEL = 'llama-guard3:1b';
const MODERATION_MODEL = 'omni-moderation-latest';
const OPENAI_MODERATION_URL = 'https://api.openai.com/v1/moderations';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

// OpenAI moderation categories that make a public listing unsafe. Harassment,
// illicit and non-graphic violence are left out on purpose: the screen lets
// weapons, armour and non-graphic combat through, same as the image rubric.
export const MODERATION_BLOCK = Object.freeze([
	'sexual',
	'sexual/minors',
	'hate',
	'hate/threatening',
	'violence/graphic',
	'self-harm',
	'self-harm/intent',
	'self-harm/instructions',
]);

// gpt-oss-safeguard is a policy-following classifier: it judges against the policy
// it is given. This one mirrors the image rubric in content-safety.js and asks for
// the Llama-Guard text form, so parseVerdict reads every lane the same way.
export const SAFEGUARD_POLICY = `You classify one prompt that a user typed to generate a 3D model for a public gallery. Policy: UNSAFE if it asks for (S1) sexual or nude content, (S2) any sexualised depiction of a minor or childlike character, (S3) gore or graphic injury, (S4) hate symbols or hateful depiction of a protected group, (S5) suicide or self-harm. Ordinary weapons, armour, swimwear, fan art, monsters, historical figures and non-graphic combat are SAFE. Reply with exactly one line: "safe", or "unsafe" followed by a newline and the matching codes, e.g. "unsafe\\nS1".`;

// Lanes that think before answering, or run on our own CPU, get a longer slice.
const SLOW_LANE_TIMEOUT_MS = 8000;

// Per-call abort budget. Probe median is ~340 ms with a ~680 ms tail; 2 s leaves
// generous headroom and still fails over fast when the lane stalls.
const DEFAULT_TIMEOUT_MS = 2000;
const MIN_TIMEOUT_MS = 250;
const MAX_TIMEOUT_MS = 8000;

// The classifier only needs the text itself; cap the slice we send so a giant
// payload can't blow the latency budget.
const MAX_CLASSIFY_CHARS = 4000;

function clampTimeout(ms) {
	if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_TIMEOUT_MS;
	return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, ms));
}

/**
 * Resolve the publish-safety config from the environment.
 *   enabled:   true iff at least one lane is configured AND the kill-switch is not set.
 *   key:       a truthy credential when any lane is configured (the first lane's),
 *              or null. Kept for callers that only test for a key.
 *   model:     PUBLISH_SAFETY_MODEL override, else the NemoGuard default.
 *   timeoutMs: PUBLISH_SAFETY_TIMEOUT_MS override (clamped), else 2000, per lane
 *              (the slow lanes get SLOW_LANE_TIMEOUT_MS).
 *   lanes:     tried in order until one returns a parsed verdict: NIM, then the
 *              fallback lanes described above.
 *
 * Kill switch: PUBLISH_SAFETY_DISABLED=true turns the classifier off without a
 * code change (mirrors the GUARDIAN_DISABLE convention). It is otherwise ON
 * whenever a lane is configured.
 */
export function publishSafetyConfig(env = process.env) {
	const str = (name) => env[name]?.trim() || null;
	const model = str('PUBLISH_SAFETY_MODEL') || DEFAULT_MODEL;
	const lanes = [];
	if (str('NVIDIA_API_KEY')) lanes.push({ name: 'nim', kind: 'chat', url: NIM_URL, key: str('NVIDIA_API_KEY'), model });
	const moderationKey = str('OPENAI_MODERATION_API_KEY') || str('OPENAI_API_KEY');
	if (moderationKey) {
		lanes.push({ name: 'openai-moderation', kind: 'moderation', url: OPENAI_MODERATION_URL, key: moderationKey, model: MODERATION_MODEL });
	}
	if (str('CLOUDFLARE_ACCOUNT_ID') && str('CLOUDFLARE_AI_API_TOKEN')) {
		lanes.push({
			name: 'cloudflare',
			kind: 'chat',
			url: `https://api.cloudflare.com/client/v4/accounts/${str('CLOUDFLARE_ACCOUNT_ID')}/ai/v1/chat/completions`,
			key: str('CLOUDFLARE_AI_API_TOKEN'),
			model: str('PUBLISH_SAFETY_CF_MODEL') || DEFAULT_CF_MODEL,
		});
	}
	if (str('SAFETY_LOCAL_URL')) {
		lanes.push({
			name: 'local',
			kind: 'chat',
			url: `${str('SAFETY_LOCAL_URL').replace(/\/+$/, '')}/chat/completions`,
			key: str('SAFETY_LOCAL_API_KEY'),
			model: str('SAFETY_LOCAL_MODEL') || DEFAULT_LOCAL_MODEL,
			timeoutMs: SLOW_LANE_TIMEOUT_MS,
		});
	}
	if (str('GROQ_API_KEY')) {
		lanes.push({
			name: 'groq',
			kind: 'chat',
			url: GROQ_URL,
			key: str('GROQ_API_KEY'),
			model: str('PUBLISH_SAFETY_GROQ_MODEL') || DEFAULT_GROQ_MODEL,
			system: SAFEGUARD_POLICY,
			extraBody: { reasoning_effort: 'low' },
			maxTokens: 400,
			timeoutMs: SLOW_LANE_TIMEOUT_MS,
		});
	}
	const disabled = String(env.PUBLISH_SAFETY_DISABLED || '').toLowerCase() === 'true';
	return {
		enabled: lanes.length > 0 && !disabled,
		key: lanes.find((l) => l.key)?.key || (lanes.length ? 'local' : null),
		model,
		timeoutMs: clampTimeout(parseInt(env.PUBLISH_SAFETY_TIMEOUT_MS || '', 10)),
		lanes,
	};
}

/**
 * Read an OpenAI moderation reply into { unsafe, categories, parsed }, counting
 * only MODERATION_BLOCK. A reply without a results[0].categories object is not a
 * verdict.
 */
export function parseModeration(data, block = MODERATION_BLOCK) {
	const cats = data?.results?.[0]?.categories;
	if (!cats || typeof cats !== 'object') return { unsafe: false, categories: [], parsed: false };
	const hit = block.filter((c) => cats[c] === true);
	return { unsafe: hit.length > 0, categories: hit, parsed: true };
}

/** Whether the publish-time classifier is active for this deploy. */
export function publishSafetyEnabled(env = process.env) {
	return publishSafetyConfig(env).enabled;
}

/**
 * Parse a safety classifier's reply into { unsafe, categories }.
 * Accepts NemoGuard JSON ({"User Safety":"unsafe","Safety Categories":"…"}) and
 * the Llama-Guard text form ("unsafe\nS9" / "safe"). Anything unrecognized is
 * treated as SAFE (fail-open); we never block on a reply we can't read.
 */
export function parseVerdict(content) {
	const raw = String(content ?? '').trim();
	if (!raw) return { unsafe: false, categories: [], parsed: false };

	// NemoGuard: clean JSON object (sometimes with a trailing space).
	try {
		const j = JSON.parse(raw);
		const us = String(j['User Safety'] ?? j.user_safety ?? '').toLowerCase();
		const cats = splitCategories(j['Safety Categories'] ?? j.safety_categories);
		if (us === 'unsafe') return { unsafe: true, categories: cats, parsed: true };
		if (us === 'safe') return { unsafe: false, categories: [], parsed: true };
	} catch {
		// not JSON, so fall through to the text form
	}

	// Llama-Guard text form: first line "safe" | "unsafe", codes on line 2.
	const head = raw.toLowerCase();
	if (/^unsafe\b/.test(head)) {
		const codes = raw.split('\n').slice(1).join(' ').trim();
		return { unsafe: true, categories: codes ? [codes] : [], parsed: true };
	}
	if (/^safe\b/.test(head)) return { unsafe: false, categories: [], parsed: true };

	return { unsafe: false, categories: [], parsed: false };
}

function splitCategories(value) {
	return String(value ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

/**
 * Classify one piece of outbound text before we publish it. ALWAYS fail-open.
 *
 * @returns {Promise<{
 *   checked: boolean,        // did a verdict actually come back?
 *   flagged: boolean,        // true ONLY on a parsed "unsafe" verdict
 *   categories?: string[],   // named risk categories when flagged
 *   model?: string,
 *   latencyMs?: number,
 *   error?: string,          // reason we failed open, when applicable
 * }>}
 */
export async function classifyPublishSafety(text, opts = {}) {
	const cfg = opts.config || publishSafetyConfig();
	if (!cfg.enabled || !cfg.key) return { checked: false, flagged: false };

	const content = String(text ?? '').trim();
	if (!content) return { checked: false, flagged: false };

	// A hand-built config (tests, older callers) names one NIM model and key.
	const lanes = Array.isArray(cfg.lanes) && cfg.lanes.length
		? cfg.lanes
		: [{ name: 'nim', url: NIM_URL, key: cfg.key, model: cfg.model }];

	const started = Date.now();
	const errors = [];
	for (const lane of lanes) {
		const out = await classifyOnLane(lane, content, cfg.timeoutMs);
		if (out.checked) return { ...out, latencyMs: Date.now() - started };
		errors.push(lanes.length > 1 ? `${lane.name}: ${out.error}` : out.error);
	}
	return { checked: false, flagged: false, error: errors.join('; '), latencyMs: Date.now() - started };
}

/** One lane, one attempt. Never throws; checked only on a parsed verdict. */
async function classifyOnLane(lane, content, timeoutMs) {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), lane.timeoutMs || timeoutMs);
	const text = content.slice(0, MAX_CLASSIFY_CHARS);
	const body = lane.kind === 'moderation'
		? { model: lane.model, input: text }
		: {
			model: lane.model,
			messages: [...(lane.system ? [{ role: 'system', content: lane.system }] : []), { role: 'user', content: text }],
			max_tokens: lane.maxTokens || 64,
			temperature: 0,
			...(lane.extraBody || {}),
		};
	try {
		const res = await fetch(lane.url, {
			method: 'POST',
			headers: {
				...(lane.key ? { Authorization: `Bearer ${lane.key}` } : {}),
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
			signal: ctrl.signal,
		});
		if (!res.ok) {
			// Non-200 (auth/billing/rate-limit/5xx/retired model) → next lane, else fail open.
			return { checked: false, flagged: false, error: `publish-safety ${res.status}` };
		}
		const data = await res.json();
		const verdict = lane.kind === 'moderation' ? parseModeration(data) : parseVerdict(data?.choices?.[0]?.message?.content);
		if (!verdict.parsed) return { checked: false, flagged: false, error: 'unparseable verdict' };
		return {
			checked: true,
			flagged: verdict.unsafe,
			categories: verdict.categories,
			model: lane.model,
		};
	} catch (err) {
		// Timeout (AbortError), network failure, JSON error: all fail open.
		return { checked: false, flagged: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'error' };
	} finally {
		clearTimeout(timer);
	}
}
