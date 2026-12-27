// @ts-check
// Live LLM provider health — the truth behind "AI features are up".
//
// `llm.js` fails over silently across a free-first chain (Groq → OpenRouter →
// NVIDIA → paid Anthropic/OpenAI), which is exactly what keeps user-facing AI
// alive when a provider dies — and exactly what hides a dead provider from ops.
// The June 2026 outage took out all three paid providers at once while chat
// stayed (barely) up on a free-tier OpenRouter key; nobody saw it until users
// hit `:free`-only quality. This module probes the paid providers the platform
// depends on with a near-zero-cost ping (max_tokens: 1) so an outage is visible
// before it degrades the product.
//
// Probed providers mirror the paid tier of the routing chain:
//   • OpenRouter      (primary, env.OPENROUTER_API_KEY) — leads the paid path
//   • Anthropic       (env.ANTHROPIC_API_KEY)           — paid backstop
//   • OpenAI          (env.OPENAI_API_KEY)              — paid backstop
//   • Vertex Gemini   (GOOGLE_CLOUD_PROJECT)            — GCP-credit-billed anchor
//   • Vertex Anthropic (VERTEX_CLAUDE_ENABLED=1)        — GCP-credit-billed Claude
//   • xAI Grok        (xai-key-gate.js platformXaiKey)  : paid, behind the owner gate
// plus the first rung of each keyed free provider in providerChain() order
// (tier 'free'), so the verdict reflects whether the chain can answer at all.
// A provider with no key/config is simply not probed (omitted from the report) —
// it is not "down", it is "not part of this deployment". A Vertex rung with a
// project but no credential reads `skipped`, and an xAI key the server holds
// closed reads `held`; neither counts toward `overall`.
//
// The two Vertex rungs matter here specifically because llm.js's real chain
// (providerChain()) already reaches them whenever GOOGLE_CLOUD_PROJECT is set —
// they are the reliability anchor that survives a same-day outage of all three
// third-party paid keys above. Before these were added, this probe (and the
// /api/llm/health dashboard it backs) would report `down`/`degraded` during
// exactly the outage Vertex was already absorbing for real users — a false
// alarm hiding the fact that the platform was fine.
//
// Statuses per provider: 'ok' (2xx) | 'error' (timeout, unreachable, or non-2xx,
// e.g. a 402 out-of-credits or a 401 bad key). `overall` is 'ok' when every
// configured provider passes, 'down' when none do, 'degraded' in between, and
// 'unconfigured' when no paid key is set at all (the free-first chain still
// serves, so that is not an outage — see the overall calc below).
//
// Reused directly (not over HTTP) by api/_lib/forge-health.js and exposed,
// gated, at GET /api/llm/health.

import { env } from './env.js';
import { vertexClaudeEnabled, vertexMessagesUrl, vertexRequestHeaders, toVertexBody } from './vertex-claude.js';
import { OPENROUTER_ATTRIBUTION_HEADERS } from './openrouter-attribution.js';
import { gcpCredentialsAvailable } from './gcp-credentials.js';
import { platformXaiKey, platformXaiKeyConfigured } from './xai-key-gate.js';
import { XAI_CHAT_COMPLETIONS_URL, GROK_BUDGET_MODEL, GROK_BUDGET_EXTRA_BODY } from './chat-models.js';

const PROBE_TIMEOUT_MS = 5_000;

// Cheapest live model per provider — a max_tokens:1 completion costs a fraction
// of a cent and the probe only reads the HTTP status, not the body.
// Probe the SAME model the real chain leads its OpenRouter lane with
// (llm.js OPENROUTER_MODEL, the primary key's paid rung), not an unrelated id.
// The previous 'openai/gpt-5.4-nano' was a wrong-family guess that need not even
// exist on OpenRouter (a permanent 404). The paid 70B rung returns 200 on a
// funded key at ~$3e-6/probe (≈$0.03/yr hourly — negligible), so a 200 confirms
// the account actually has credits, and a 402 is then a TRUE, actionable "top up
// the OpenRouter key" signal rather than a false alarm. The :free variant is not
// used here: OpenRouter globally rate-limits free models (observed 429), which
// would itself masquerade as an outage.
const OPENROUTER_MODEL = 'meta-llama/llama-3.3-70b-instruct';
const ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';
const OPENAI_MODEL = 'gpt-5.4-nano';
// Same model ids llm.js's real chain uses for these two rungs — see
// vertexGeminiProvider()/vertexAnthropicProvider() there.
const VERTEX_GEMINI_MODEL = process.env.VERTEX_GEMINI_MODEL || 'google/gemini-2.5-flash';

// fetch with a hard 5s timeout; returns the Response (or null on transport
// error) plus the measured round-trip so the report can surface latency.
async function timedFetch(url, options) {
	const started = Date.now();
	try {
		const res = await fetch(url, { ...options, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
		return { res, latencyMs: Date.now() - started };
	} catch (err) {
		return { res: null, latencyMs: Date.now() - started, err };
	}
}

// Turn a probe response into a provider verdict. A 2xx means the key authed and
// the account has quota; anything else (timeout, network, 401/402/429/5xx) is an
// error carrying a short, account-detail-free reason.
function judge({ res, latencyMs, err }, model) {
	if (!res) {
		const reason = err?.name === 'TimeoutError' ? `timed out after ${PROBE_TIMEOUT_MS}ms` : 'unreachable';
		return { status: 'error', error: reason, latencyMs };
	}
	if (res.status >= 200 && res.status < 300) {
		return { status: 'ok', model, latencyMs };
	}
	return { status: 'error', error: `${res.status} ${res.statusText || ''}`.trim(), latencyMs };
}

async function probeOpenAiCompat({ key, url, model, extraHeaders = {}, extraBody = null }) {
	const r = await timedFetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...extraHeaders },
		body: JSON.stringify({ model, max_tokens: 1, ...(extraBody || {}), messages: [{ role: 'user', content: 'ping' }] }),
	});
	return judge(r, model);
}

// ── Free rungs of the real chain ─────────────────────────────────────────────
// The probes above cover only the paid providers. llm.js serves free-first
// (Groq, Cerebras, NVIDIA NIM, ... ahead of any paid key), so a report built
// from the paid providers alone read "every configured LLM provider failed"
// (production, 2026-12-27) while free rungs could still answer. The first rung
// of each keyed free provider in providerChain() order gets the same
// max_tokens:1 ping, built by the rung itself so the probe sends exactly what
// a real call sends. Keyless public rungs are best effort and not probed, the
// self-hosted Phi lane is not woken for a ping, and the families probed above
// are not asked twice. Capped so a busy health page stays cheap.
const PROBED_ELSEWHERE = new Set(['openrouter', 'anthropic', 'openai', 'vertex-gemini', 'vertex-anthropic', 'grok', 'phi']);
const FREE_RUNG_PROBE_LIMIT = 4;

/** A chain rung's provider family: `groq#120b` and `kilo:super` are groq and kilo. */
function rungFamily(name) {
	return String(name || '').split(/[#:]/)[0];
}

// 404 and 410 are answers about one model, not about the key: a hosted catalog
// (NVIDIA NIM) lists models a given account cannot call and retires others.
const isModelRefusal = (status) => status === 404 || status === 410;

/**
 * One family's verdict. When the first rung's model is refused, the family's
 * other models on the same key are asked in chain order, exactly as a real call
 * fails over, so one model going away does not read as a dead provider. The
 * refused model stays visible in `unavailable_models`.
 */
async function probeChainFamily(rung, siblings) {
	const refused = [];
	for (const r of [rung, ...siblings]) {
		const { httpStatus, ...v } = await probeChainRung(r);
		if (!isModelRefusal(httpStatus)) return refused.length ? { ...v, unavailable_models: refused } : v;
		refused.push({ model: r.model, error: v.error });
	}
	return { status: 'error', error: refused.map((r) => `${r.error} (${r.model})`).join('; '), latencyMs: 0, tier: 'free', unavailable_models: refused };
}

async function probeChainRung(rung) {
	let headers;
	try {
		headers = rung.getHeaders ? await rung.getHeaders() : rung.headers;
	} catch (err) {
		return { status: 'error', error: `auth failed: ${err?.message || 'unknown'}`, latencyMs: 0, tier: 'free' };
	}
	const r = await timedFetch(rung.url, { method: 'POST', headers, body: JSON.stringify(rung.buildBody(null, 'ping', 1)) });
	const verdict = { ...judge(r, rung.model), tier: 'free', httpStatus: r.res?.status };
	if (!isModelRefusal(r.res?.status)) return verdict;
	// Say which of the two it is, without repeating the account id the body names.
	const body = await r.res.text?.().catch(() => '');
	if (/not found for account/i.test(body || '')) verdict.error = `${verdict.error}, this key's account has no access to the model`;
	return verdict;
}

async function freeRungProbes() {
	let chain;
	try {
		const { providerChain } = await import('./llm.js');
		chain = providerChain();
	} catch {
		return [];
	}
	const seen = new Set();
	const probes = [];
	for (const rung of chain) {
		const family = rungFamily(rung.name);
		if (!family || PROBED_ELSEWHERE.has(family) || seen.has(family) || !rung.key) continue;
		seen.add(family);
		const models = new Set([rung.model]);
		const siblings = chain.filter((r) => rungFamily(r.name) === family && r.key === rung.key && !models.has(r.model) && models.add(r.model));
		probes.push([family, probeChainFamily(rung, siblings)]);
		if (probes.length >= FREE_RUNG_PROBE_LIMIT) break;
	}
	return probes;
}

const VERTEX_NO_CREDENTIALS =
	'GOOGLE_CLOUD_PROJECT is set but no GCP credential is (GCP_SERVICE_ACCOUNT_JSON, GOOGLE_APPLICATION_CREDENTIALS, Cloud Run or GCE metadata), so the chain leaves Vertex out.';
const XAI_HELD =
	'An xAI key is set, and this server keeps it closed outside admin requests (owner rule 2026-12-19, api/_lib/xai-key-gate.js), so the chain leaves Grok out here.';

async function probeAnthropic({ key, model }) {
	const r = await timedFetch('https://api.anthropic.com/v1/messages', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
		body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
	});
	return judge(r, model);
}

// Vertex probes authenticate with a GCP OAuth bearer token (vertexRequestHeaders)
// instead of a static API key, so a token-exchange failure (no service-account
// credentials, no aiplatform IAM) is itself a real, reportable 'error' verdict —
// caught here rather than left to throw uncaught.
async function probeVertexGemini() {
	const project = process.env.GOOGLE_CLOUD_PROJECT;
	const location = process.env.GOOGLE_CLOUD_LOCATION_GEMINI || 'global';
	const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
	const url = `https://${host}/v1beta1/projects/${project}/locations/${location}/endpoints/openapi/chat/completions`;
	try {
		const headers = { 'content-type': 'application/json', ...(await vertexRequestHeaders()) };
		const r = await timedFetch(url, {
			method: 'POST',
			headers,
			body: JSON.stringify({ model: VERTEX_GEMINI_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
		});
		return judge(r, VERTEX_GEMINI_MODEL);
	} catch (err) {
		return { status: 'error', error: `token exchange failed: ${err?.message || 'unknown'}`, latencyMs: 0 };
	}
}

async function probeVertexAnthropic({ model }) {
	try {
		const headers = await vertexRequestHeaders();
		const r = await timedFetch(vertexMessagesUrl(model, { stream: false }), {
			method: 'POST',
			headers,
			body: JSON.stringify(toVertexBody({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] })),
		});
		return judge(r, model);
	} catch (err) {
		return { status: 'error', error: `token exchange failed: ${err?.message || 'unknown'}`, latencyMs: 0 };
	}
}

// Probe every configured paid provider in parallel and fold the per-provider
// verdicts into one `overall`. Returns { [provider]: verdict, ..., overall }.
export async function probeLlmHealth() {
	const probes = [];
	// Providers the chain leaves out by design on this deployment. Reported with
	// their own status so ops can see them, never counted as a failure.
	const notAsked = {};
	if (env.OPENROUTER_API_KEY) {
		probes.push([
			'openrouter',
			probeOpenAiCompat({
				key: env.OPENROUTER_API_KEY,
				url: 'https://openrouter.ai/api/v1/chat/completions',
				model: OPENROUTER_MODEL,
				extraHeaders: OPENROUTER_ATTRIBUTION_HEADERS,
			}),
		]);
	}
	if (env.ANTHROPIC_API_KEY) {
		probes.push(['anthropic', probeAnthropic({ key: env.ANTHROPIC_API_KEY, model: ANTHROPIC_MODEL })]);
	}
	if (env.OPENAI_API_KEY) {
		probes.push([
			'openai',
			probeOpenAiCompat({
				key: env.OPENAI_API_KEY,
				url: 'https://api.openai.com/v1/chat/completions',
				model: OPENAI_MODEL,
			}),
		]);
	}
	// Same gate llm.js's real chain uses (providerChain(): `if
	// (process.env.GOOGLE_CLOUD_PROJECT) chain.push(vertexGeminiProvider())`) —
	// probed whenever the chain would actually reach for it, not behind a
	// separate flag.
	// A project with no credential is not a rung (llm.js leaves it out, see
	// gcp-credentials.js), so it is reported skipped rather than probed into a
	// guaranteed token-exchange failure.
	if (process.env.GOOGLE_CLOUD_PROJECT) {
		if (gcpCredentialsAvailable()) probes.push(['vertex-gemini', probeVertexGemini()]);
		else notAsked['vertex-gemini'] = { status: 'skipped', reason: VERTEX_NO_CREDENTIALS };
	}
	if (vertexClaudeEnabled()) {
		if (gcpCredentialsAvailable()) probes.push(['vertex-anthropic', probeVertexAnthropic({ model: ANTHROPIC_MODEL })]);
		else notAsked['vertex-anthropic'] = { status: 'skipped', reason: VERTEX_NO_CREDENTIALS };
	}
	// xAI (Grok): the chain's platform rung, keyed by XAI_INTERNAL_KEY on the API
	// server and by XAI_INTERNAL_KEY / GROK_API_KEY / XAI_API_KEY in scripts.
	// Probed on the budget model with reasoning off, exactly as the rung calls it.
	if (platformXaiKeyConfigured()) {
		const key = platformXaiKey();
		if (key) {
			probes.push([
				'xai',
				probeOpenAiCompat({ key, url: XAI_CHAT_COMPLETIONS_URL, model: GROK_BUDGET_MODEL, extraBody: GROK_BUDGET_EXTRA_BODY }),
			]);
		} else {
			notAsked.xai = { status: 'held', reason: XAI_HELD };
		}
	}
	const paidNames = new Set(probes.map(([name]) => name));
	probes.push(...(await freeRungProbes()));

	const verdicts = await Promise.all(
		probes.map(async ([name, p]) => {
			const v = await p;
			return [name, paidNames.has(name) ? { ...v, tier: 'paid' } : v];
		}),
	);
	const report = { ...Object.fromEntries(verdicts), ...notAsked };

	const total = verdicts.length;
	const passed = verdicts.filter(([, v]) => v.status === 'ok').length;
	let overall;
	// Nothing configured to ask is not an outage: the keyless rungs of the
	// free-first chain still serve, so report 'unconfigured' rather than 'down',
	// otherwise a key-free install would page ops forever and permanently
	// degrade forge?health against the platform's own policy. Skipped and held
	// providers are not in `verdicts`, so they never move the verdict.
	if (total === 0) overall = 'unconfigured';
	else if (passed === 0) overall = 'down';
	else if (passed === total) overall = 'ok';
	else overall = 'degraded';

	report.overall = overall;
	return report;
}

// ── Open-model roster health ─────────────────────────────────────────────────
// Per-model health for the model picker: every reachable route of every roster
// model (api/_lib/model-roster.js) gets the same max_tokens:1 ping, and the
// model is judged by its routes in order:
//   ok           the first reachable route answered
//   degraded     the first route failed but a later route of the SAME model
//                answered, so the model works on a failover lane
//   down         no route answered: messages on it fall through to the
//                platform chain and are answered by another model
//   unavailable  this deployment has no credential for any of its routes
// `latencyMs` is the round-trip of the route that would serve the next call.
// Results are cached (Redis when configured, memory otherwise) for five
// minutes and a probe already in flight is shared, so a busy picker costs one
// sweep per window, not one per page view.

const ROSTER_HEALTH_KEY = 'llm:roster-health:v1';
const ROSTER_HEALTH_TTL_S = 300;
const ROSTER_PROBE_TIMEOUT_MS = 10_000;
let rosterSweep = null;

async function probeRosterTransport(transport) {
	const { transportHeaders } = await import('./model-routes.js');
	// The rawPredict surface answers a non-streaming ping; the streaming URL
	// would hold the socket open for an SSE body the probe never reads.
	const url = transport.name === 'vertex-mistral' ? transport.url.replace(':streamRawPredict', ':rawPredict') : transport.url;
	let headers;
	try {
		headers = await transportHeaders(transport);
	} catch (err) {
		return { status: 'error', error: `auth failed: ${err?.message || 'unknown'}`, latencyMs: 0 };
	}
	const started = Date.now();
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers,
			body: JSON.stringify({ model: transport.model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
			signal: AbortSignal.timeout(ROSTER_PROBE_TIMEOUT_MS),
		});
		const latencyMs = Date.now() - started;
		if (res.ok) return { status: 'ok', latencyMs };
		const detail = (await res.text().catch(() => '')).slice(0, 160).replace(/\s+/g, ' ');
		return { status: 'error', error: `${res.status}${detail ? ` ${detail}` : ''}`, latencyMs };
	} catch (err) {
		const latencyMs = Date.now() - started;
		return { status: 'error', error: err?.name === 'TimeoutError' ? `timed out after ${ROSTER_PROBE_TIMEOUT_MS}ms` : 'unreachable', latencyMs };
	}
}

/**
 * Fold one model's per-route verdicts (in route order) into its health.
 * Exported for tests.
 * @param {Array<{ lane: string, status: string, latencyMs: number, error?: string }>} routes
 */
export function judgeRosterModel(routes) {
	if (!routes.length) return { status: 'unavailable', latencyMs: null, lane: null, routes };
	const firstOk = routes.findIndex((r) => r.status === 'ok');
	if (firstOk === -1) return { status: 'down', latencyMs: null, lane: null, routes };
	return {
		status: firstOk === 0 ? 'ok' : 'degraded',
		latencyMs: routes[firstOk].latencyMs,
		lane: routes[firstOk].lane,
		routes,
	};
}

async function sweepRoster() {
	const [{ ROSTER }, { rosterTransports }] = await Promise.all([import('./model-roster.js'), import('./model-routes.js')]);
	const models = {};
	await Promise.all(
		ROSTER.map(async (m) => {
			// One probe per distinct route: the OpenRouter fan-out shares a model
			// id across keys, and the first key answers for the lane.
			const seen = new Set();
			const transports = rosterTransports(m.id).filter((t) => {
				const lane = t.name.split('#')[0];
				const k = `${lane}|${t.model}`;
				if (seen.has(k)) return false;
				seen.add(k);
				return true;
			});
			const verdicts = await Promise.all(
				transports.map(async (t) => ({ lane: t.name.split('#')[0], model: t.model, ...(await probeRosterTransport(t)) })),
			);
			models[m.id] = judgeRosterModel(verdicts);
		}),
	);
	return { checkedAt: new Date().toISOString(), models };
}

/**
 * Live health of every roster model, cached for five minutes.
 * @param {{ fresh?: boolean }} [opts] `fresh` skips the cache (ops dashboards)
 */
export async function probeRosterHealth({ fresh = false } = {}) {
	const { cacheGet, cacheSet } = await import('./cache.js');
	if (!fresh) {
		const cached = await cacheGet(ROSTER_HEALTH_KEY).catch(() => null);
		if (cached?.models) return cached;
	}
	if (!rosterSweep) {
		rosterSweep = sweepRoster()
			.then(async (report) => {
				await cacheSet(ROSTER_HEALTH_KEY, report, ROSTER_HEALTH_TTL_S).catch(() => {});
				return report;
			})
			.finally(() => {
				rosterSweep = null;
			});
	}
	return rosterSweep;
}

/** The cached roster health without probing, or null when nothing is cached. */
export async function cachedRosterHealth() {
	const { cacheGet } = await import('./cache.js');
	const cached = await cacheGet(ROSTER_HEALTH_KEY).catch(() => null);
	return cached?.models ? cached : null;
}
