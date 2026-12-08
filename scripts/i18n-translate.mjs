#!/usr/bin/env node
// i18n-translate - incremental, glossary-locked machine translation of the
// source catalog into every target locale, modeled on LobeHub's lobe-i18n.
//
// Pipeline (matches the LobeHub approach, adapted for three.ws):
//   1. Read the entryLocale catalog (locales/en.json) as the source of truth.
//   2. For each target locale, diff against the committed translation and
//      translate ONLY the missing/empty keys - re-runs are nearly free.
//   3. Brand/protocol terms, {{placeholders}}, and HTML tags are masked to
//      opaque sentinels before the text reaches the model and restored after,
//      so `$THREE`, the contract address, etc. come back byte-for-byte.
//   4. Large namespaces are split under a token budget; chunks run concurrently.
//   5. Output is committed as static JSON - zero runtime translation cost.
//
// Backends (real APIs, selected by `provider` in .i18nrc.json):
//   gemini    → Generative Language API   (GEMINI_API_KEY | GOOGLE_API_KEY)
//   vertex    → Vertex AI (Gemini)        (GOOGLE_CLOUD_PROJECT + GCP creds; billed to
//                                          platform GCP credits, no free-tier quota to exhaust)
//   openai    → Chat Completions          (OPENAI_API_KEY [+ OPENAI_BASE_URL])
//   anthropic → Messages                  (ANTHROPIC_API_KEY)
//   threews   → three.ws we-pay LLM proxy (/api/llm/anthropic). The zero-local-credential
//               rung: it rides the platform's own free-tier provider keys, so it works
//               from any workspace that can log in as a platform user. Needs
//               THREEWS_I18N_AGENT (an agent id OWNED by that user; the proxy meters
//               per-agent, so never point this at someone else's agent) plus a session
//               saved by `npm run audit:web:login` (or THREEWS_SESSION_FILE). Respects
//               the agent's default embed-policy limits (10 req/min), so bulk runs are
//               slow by design; prefer vertex when GCP credentials exist.
//
// Usage:
//   node scripts/i18n-translate.mjs                 # translate missing keys, all locales
//   node scripts/i18n-translate.mjs --locale=es     # one locale
//   node scripts/i18n-translate.mjs --locales=es,de  # a shard of locales, one process
//   node scripts/i18n-translate.mjs --force         # retranslate everything
//   node scripts/i18n-translate.mjs --lint          # validate only (build gate, no API key needed)
//   node scripts/i18n-translate.mjs --prune         # drop keys the source dropped (no API key needed)
//   node scripts/i18n-translate.mjs --repair        # re-translate only lint-failing keys
//   node scripts/i18n-translate.mjs --dry-run       # report what would translate
//   node scripts/i18n-translate.mjs --concurrency=8 # widen the chunk pool for a bulk run
//   node scripts/i18n-translate.mjs --split-token=2400 # bigger chunks, fewer requests
//   node scripts/i18n-translate.mjs --provider=nvidia  # NVIDIA lane, model routed per locale
//   node scripts/i18n-translate.mjs --resume-wait=600  # on a spent quota, sleep and resume
//   node scripts/i18n-translate.mjs --gate-rounds=3    # quality-gate re-queue rounds per chunk
//   node scripts/i18n-translate.mjs --no-back-translate # skip the back-translation check
//
// Quality gate: every batch from every lane must keep its placeholders, HTML
// and glossary tokens, stay a plausible length, not echo the English, and
// survive a back-translation similarity check (scripts/lib/i18n-quality.mjs).
// Keys that fail are re-queued; keys that never pass are left untranslated,
// never written.

import { writeFileSync, existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config as dotenv } from 'dotenv';
import JSON5 from 'json5';
import './lib/gcloud-path.mjs';
import { OPENROUTER_ATTRIBUTION_HEADERS } from '../api/_lib/openrouter-attribution.js';
import {
	ROOT,
	loadConfig,
	readJSON,
	flatten,
	setDeep,
	getDeep,
	buildManifest,
	missingKeys,
	mergeOrdered,
	pruneStale,
	buildMasker,
	lintLocale,
	markupDrift,
	mirrorForwardArrows,
	loadVerbatimKeys,
	splitVerbatim,
} from './lib/i18n-shared.mjs';
import { gateBatch, translateWithRequeue, backoffDelay, runWithResume } from './lib/i18n-quality.mjs';
import {
	buildTranslatePrompt,
	loadNvidiaRoutes,
	nvidiaMaxKeysPerChunk,
	nvidiaTranslate,
	promptLanguageName,
	resolveNvidiaModel,
} from './lib/i18n-nvidia.mjs';

// The backend credentials live in .env alongside every other platform secret.
// Without this the default provider (vertex) has no project, every call fails
// its config check and the run aborts on its first chunk. dotenv
// never overrides a var already exported, so a one-off `GEMINI_API_KEY=… npm
// run i18n:translate` still wins.
dotenv({ path: new URL('../.env', import.meta.url), quiet: true });
dotenv({ path: new URL('../.env.local', import.meta.url), quiet: true });

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
	const hit = args.find((a) => a.startsWith(`--${name}=`));
	return hit ? hit.split('=').slice(1).join('=') : undefined;
};

const cfg = loadConfig();
// CLI overrides for the backend, so a one-off run can switch provider/model
// without editing the committed .i18nrc.json (e.g. --provider=openrouter
// --model=openai/gpt-4o-mini when the default GCP/Vertex path is unavailable).
if (opt('provider')) cfg.provider = opt('provider');
if (opt('model')) cfg.modelName = opt('model');
// The committed concurrency is tuned for free-tier lanes that rate-limit hard.
// A Vertex run billed to the platform's own project has far more headroom, and
// a from-scratch locale is ~550 chunks, so let a bulk run open it up without
// editing the config every other lane still depends on.
if (opt('concurrency')) cfg.concurrency = Math.max(1, Number(opt('concurrency')) || cfg.concurrency);
// Free lanes meter REQUESTS per day, not tokens, so a 668-key backlog across 84
// locales can exhaust a daily request cap long before it runs out of quota. The
// chunk budget is the only lever that changes the request count for a fixed
// amount of text: doubling it halves the requests without changing the tokens.
// The committed value stays conservative (small chunks truncate less on the weak
// free models the default chain rides); a bulk run raises it for the lane it has.
if (opt('split-token')) cfg.splitToken = Math.max(200, Number(opt('split-token')) || cfg.splitToken);
const sourcePath = resolve(ROOT, cfg.entry);
const source = readJSON(sourcePath);
if (!source) {
	console.error(`Source catalog not found: ${cfg.entry}. Run \`npm run i18n:extract\` first.`);
	process.exit(1);
}

const onlyLocale = opt('locale');
// A bulk run rebuilds the manifest first, which reads all 84 catalogs, so
// sharding a backlog across providers one `--locale=` process per locale pays
// that scan 84 times. `--locales=` takes a comma-separated shard instead: each
// process scans once and then works through its own slice.
const localeShard = opt('locales');
const targets = (
	onlyLocale
		? [onlyLocale]
		: localeShard
			? localeShard.split(',').map((c) => c.trim())
			: cfg.outputLocales
).filter(Boolean);
const localePath = (code) => resolve(ROOT, cfg.output, `${code}.json`);

// --- lint mode: pure validation, no network, safe to run in CI -------------

function runLint() {
	let problems = 0;
	for (const code of targets) {
		const target = readJSON(localePath(code));
		if (!target) {
			// Configured but not yet translated - not an integrity failure. Lint
			// gates the catalogs we actually ship; run `npm run i18n:translate` to
			// generate the rest.
			console.log(`◦ ${code}: not generated yet (skipped)`);
			continue;
		}
		const found = lintLocale(source, target, { code, doNotTranslate: cfg.doNotTranslate });
		if (found.length) {
			problems += found.length;
			for (const p of found) console.error('✗ ' + p);
		} else {
			console.log(`✓ ${code}: ${Object.keys(flatten(target)).length} keys OK`);
		}
	}
	if (problems) {
		console.error(`\ni18n lint failed: ${problems} problem(s).`);
		process.exit(1);
	}
	console.log('\ni18n lint passed.');
}

// --- prune mode: drop stale keys, no network -------------------------------
//
// A key renamed or deleted in the source leaves its old translation behind in
// all 84 catalogs, and lint counts every copy ("stale key (not in source)"), so
// one renamed key is 84 failures. A full translate run cleans them up as a side
// effect (persist() rebuilds each catalog from the source), but that needs a
// working backend, which makes a purely subtractive fix hostage to a provider
// outage or an exhausted quota. Prune is that fix on its own: no API key, no
// network, and it only ever deletes.
function runPrune() {
	let removedTotal = 0;
	let touched = 0;
	for (const code of targets) {
		const target = readJSON(localePath(code));
		if (!target) {
			console.log(`◦ ${code}: not generated yet (skipped)`);
			continue;
		}
		const { pruned, removed } = pruneStale(source, target);
		if (!removed.length) {
			console.log(`• ${code}: nothing stale`);
			continue;
		}
		if (!flag('dry-run')) {
			writeJsonAtomic(localePath(code), JSON.stringify(pruned, null, '\t') + '\n');
		}
		removedTotal += removed.length;
		touched++;
		console.log(
			`→ ${code}: ${flag('dry-run') ? 'would drop' : 'dropped'} ${removed.length} stale key(s): ${removed.join(', ')}`,
		);
	}
	console.log(
		`\ni18n-prune: ${flag('dry-run') ? 'would drop' : 'dropped'} ${removedTotal} stale key(s) across ${touched} locale(s).`,
	);
}

// A catalog is rewritten after every chunk batch, and a bulk run is routinely
// stopped part-way (a retune, a Codespace recycle). writeFileSync truncates the
// destination before it writes, so a stop inside that window leaves a half
// written catalog that no longer parses, and the locale's whole translated
// history is gone. Write to a sibling temp file and rename it into place
// instead: rename is atomic on the same filesystem, so a reader (and the next
// run) sees either the previous catalog or the complete new one, never a
// truncated one.
function writeJsonAtomic(path, text) {
	const tmp = `${path}.tmp-${process.pid}`;
	try {
		writeFileSync(tmp, text);
		renameSync(tmp, path);
	} catch (err) {
		try {
			unlinkSync(tmp);
		} catch {}
		throw err;
	}
}

// --- chunking --------------------------------------------------------------

// Split missing keys into chunks whose combined source text stays under the
// token budget (≈4 chars/token) so no single request risks truncation.
function chunkKeys(keys, budgetChars, maxKeys = Infinity) {
	const chunks = [];
	let cur = [];
	let size = 0;
	for (const k of keys) {
		const len = String(getDeep(source, k) ?? '').length + k.length + 8;
		if (cur.length && (size + len > budgetChars || cur.length >= maxKeys)) {
			chunks.push(cur);
			cur = [];
			size = 0;
		}
		cur.push(k);
		size += len;
	}
	if (cur.length) chunks.push(cur);
	return chunks;
}

// --- LLM backends ----------------------------------------------------------
//
// Every backend below is free-tier capable. Gemini and Anthropic use native
// APIs; the rest are OpenAI-compatible chat-completions endpoints, so a single
// caller serves all of them. Env-var names and model defaults match
// api/_lib/chat-models.js, so a key that already powers /chat works here too.
//
// Free lanes (no card required):
//   groq       GROQ_API_KEY        https://console.groq.com/keys
//   gemini     GEMINI_API_KEY      https://aistudio.google.com/apikey  (free tier)
//   openrouter OPENROUTER_API_KEY  https://openrouter.ai/keys  (use a :free model)
//   nvidia     NVIDIA_API_KEY      https://build.nvidia.com  (free NIM credits)

// A bulk run is thousands of requests over hours, and a single stalled socket
// used to hang the whole run forever: no fetch here carried a timeout, so a
// connection the upstream never answers parks the process with one open socket,
// no output and almost no CPU. Seen twice on 2026-09-10 against the NVIDIA lane,
// each time reading as "the lane died" when it was simply blocked with no
// deadline. Every request now has one, which turns an unbounded hang into an
// ordinary lane error that the failover chain already knows how to route around.
const REQUEST_TIMEOUT_MS = Number(process.env.I18N_REQUEST_TIMEOUT_MS || 180_000);

const PROVIDER_DEFAULT_MODEL = {
	gemini: 'gemini-2.5-flash',
	vertex: 'google/gemini-2.5-flash',
	groq: 'qwen/qwen3.8-27b',
	openrouter: 'google/gemma-4-31b-it:free',
	// meta/llama-3.3-70b-instruct reached end of life on 2026-08-26 and now answers
	// every request with a 410, which took this rung out of the chain silently.
	// Measured head to head on 2026-09-10, six sustained 60-key chunks each on the
	// same key: ultra-550b landed 5/6 at a 10.3s median (225 keys/min) while
	// super-120b landed 3/6 at a 35.4s median (73 keys/min) and was the one
	// serving 429s. The larger model is the faster lane here because it is not
	// the one the free tier is throttling, and it translates the hard scripts
	// (Sinhala, Amharic, Khmer, Lao) with nothing left in English.
	// This is only the fallback for a locale the evaluation never scored: the
	// nvidia lane routes each locale to the model that measured best for it
	// (scripts/lib/i18n-nvidia-routes.json, written by
	// scripts/nvidia-translation-eval.mjs). Riva Translate is one of those
	// candidates, driven in its own tagged-segment request mode, because a JSON
	// payload is the one shape it cannot keep.
	nvidia: 'nvidia/nemotron-3-ultra-550b-a55b',
	mistral: 'mistral-small-latest',
	openai: 'gpt-4o-mini',
	anthropic: 'claude-haiku-4-5-20251001',
	// The proxy's free Groq lane; resolveRequestedModel clamps paid models to the
	// agent's configured one, so only free-lane ids make sense here.
	threews: 'llama-3.3-70b-versatile',
};

// OpenAI-compatible lanes. jsonMode is set only where the endpoint reliably
// honors response_format:json_object - free models often 400 on it, so those
// rely on prompt-enforced JSON plus fence stripping instead.
const OPENAI_COMPAT = {
	// No jsonMode: Groq's `response_format:json_object` is server-validated, and
	// gpt-oss narrates before it emits the object, so a real translation payload
	// comes back as a hard `400 json_validate_failed` instead of a parseable
	// reply. That is not a transient error, so the chunk burns its whole retry
	// budget and then fails over, which took the fastest free lane out of every
	// bulk run. The prompt already demands a bare JSON object and parseModelJSON
	// strips fences and prose, so the unvalidated lane parses fine.
	groq: {
		envKey: 'GROQ_API_KEY',
		url: () => 'https://api.groq.com/openai/v1/chat/completions',
	},
	openrouter: {
		envKey: 'OPENROUTER_API_KEY',
		url: () => 'https://openrouter.ai/api/v1/chat/completions',
		extraHeaders: { ...OPENROUTER_ATTRIBUTION_HEADERS },
	},
	nvidia: {
		envKey: 'NVIDIA_API_KEY',
		url: () => 'https://integrate.api.nvidia.com/v1/chat/completions',
		noThink: true,
	},
	// Mistral Experiment tier (free, about 1B tokens/month): the strongest free
	// lane for European-language output, and it honors response_format json.
	mistral: {
		envKey: 'MISTRAL_API_KEY',
		url: () => 'https://api.mistral.ai/v1/chat/completions',
		jsonMode: true,
	},
	openai: {
		envKey: 'OPENAI_API_KEY',
		url: () => `${process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'}/chat/completions`,
		jsonMode: true,
	},
};

function httpError(provider, status, body, retryAfter) {
	return Object.assign(new Error(`${provider} ${status}: ${String(body).slice(0, 300)}`), {
		status,
		retryAfter,
	});
}

/**
 * A backend that is not configured at all - no key, no project. Distinct from a
 * key the model choked on, and it must never be treated like one: a per-key
 * failure is re-queued, so an unconfigured provider would grind through every
 * chunk of every locale failing identically. Marked so the run can abort
 * instead.
 */
export function configError(message) {
	return Object.assign(new Error(message), { isConfigError: true });
}

/**
 * Should this failure abort the run instead of re-queuing the key?
 *
 * True for anything that means "this key will never be served", which fails
 * identically on every key: an absent key or project (configError), an auth
 * rejection from the provider (401/403), and an exhausted balance (402).
 * Re-queuing exists for the occasional value a model cannot render; applied
 * to a whole-account failure it spends every retry on a call that cannot
 * succeed. (Before the quality gate, the per-key fallback baked the English
 * source instead, and a whole-account failure silently rewrote a catalog into
 * English and exited 0.)
 *
 * `isQuotaExhausted` is set by the retry loop for a 429 or a 5xx that survives
 * the whole backoff budget, which is how a spent quota and a downed gateway
 * reach this predicate: both fail identically on every key, and neither is
 * distinguishable from the other by looking at one string.
 *
 * 402 is here because leaving it out cost a real catalog. A funded OpenRouter
 * key with a spent balance answers every request `402 Insufficient credits`,
 * which is neither a config error nor an auth rejection, so the run treated it
 * as a per-key rendering failure: halve, retry, halve again, and bake English
 * on each lone key. 198 Spanish keys were rewritten into English and the run
 * exited 0. A payment wall is a property of the account, not of the string
 * being translated, so no amount of retrying or splitting changes the outcome.
 */
export function isFatalAuthFailure(err) {
	return Boolean(
		err?.isConfigError ||
			err?.isQuotaExhausted ||
			err?.status === 401 ||
			err?.status === 402 ||
			err?.status === 403,
	);
}

// The model for a lane. `provider` is passed by the fallback chain so a rung
// resolves ITS OWN default: without it every rung inherited the PRIMARY's model
// id, which meant the groq rung offered nvidia's model and 404'd on the one
// request that was supposed to rescue the chunk. --model still pins the primary
// only, for the same reason: it names a model that exists on one vendor.
function modelName(provider = cfg.provider) {
	if (provider !== cfg.provider) return PROVIDER_DEFAULT_MODEL[provider] || PROVIDER_DEFAULT_MODEL.gemini;
	return cfg.modelName || PROVIDER_DEFAULT_MODEL[cfg.provider] || PROVIDER_DEFAULT_MODEL.gemini;
}

function stripFences(text) {
	return text
		.replace(/^\s*```(?:json)?/i, '')
		.replace(/```\s*$/, '')
		.trim();
}

// The product reference shapes the forward pass only. On a back-translation it
// would nudge the model to embellish, which is exactly the drift the gate is
// trying to measure.
function buildPrompt(langName, payload, fromName = 'English') {
	return buildTranslatePrompt(langName, payload, fromName === 'English' ? cfg.reference : '', fromName);
}

async function callGemini(prompt, modelOverride = null) {
	const key =
		process.env.GEMINI_API_KEY ||
		process.env.GOOGLE_API_KEY ||
		process.env.GOOGLE_GENAI_API_KEY;
	if (!key)
		throw configError(
			'GEMINI_API_KEY (or GOOGLE_API_KEY) not set - free keys: https://aistudio.google.com/apikey',
		);
	const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelOverride || modelName()}:generateContent?key=${key}`;
	const res = await fetch(url, {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			contents: [{ role: 'user', parts: [{ text: prompt }] }],
			generationConfig: {
				temperature: cfg.temperature ?? 0.2,
				topP: cfg.topP ?? 0.9,
				responseMimeType: 'application/json',
			},
		}),
	});
	if (!res.ok)
		throw httpError(
			'gemini',
			res.status,
			await res.text(),
			Number(res.headers.get('retry-after')) || 0,
		);
	const data = await res.json();
	const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
	if (!text) throw new Error('gemini returned empty content');
	return text;
}

async function callAnthropic(prompt, modelOverride = null) {
	const key = process.env.ANTHROPIC_API_KEY;
	if (!key) throw configError('ANTHROPIC_API_KEY not set');
	const res = await fetch('https://api.anthropic.com/v1/messages', {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': key,
			'anthropic-version': '2023-06-01',
		},
		body: JSON.stringify({
			model: modelOverride || modelName(),
			max_tokens: 8192,
			temperature: cfg.temperature ?? 0.2,
			messages: [{ role: 'user', content: prompt }],
		}),
	});
	if (!res.ok)
		throw httpError(
			'anthropic',
			res.status,
			await res.text(),
			Number(res.headers.get('retry-after')) || 0,
		);
	const data = await res.json();
	return data?.content?.map((b) => b.text || '').join('') || '';
}

// three.ws we-pay LLM proxy (api/llm/anthropic.js) as a translation backend.
// This is the rung for a workspace with NO provider credentials at all: the
// proxy spends the platform's own free-tier keys (Groq et al) server-side and
// speaks the Anthropic Messages shape in both directions, so the call below is
// callAnthropic with a different host and cookie auth instead of an API key.
//
// Auth is a platform session: the proxy admits Origin-less machine callers only
// when they authenticate, and the sanctioned way to mint a session in an agent
// workspace is `npm run audit:web:login` (QA account from .env), which saves a
// Playwright storageState file this reads the session cookie from. The agent id
// must be one the SAME user owns: the proxy meters calls and tokens against the
// agent's embed policy, and spending another owner's budget is not acceptable.
// `GET /api/agents/me` auto-creates a default agent for the QA user, so
// `THREEWS_I18N_AGENT=$(that id)` is always mintable.
function threewsSessionCookie() {
	const file =
		process.env.THREEWS_SESSION_FILE || resolve(ROOT, '.auth/audit-state.json');
	if (!existsSync(file))
		throw configError(
			`threews session file not found (${file}): run \`npm run audit:web:login\` first, ` +
				'or point THREEWS_SESSION_FILE at a Playwright storageState JSON with a three.ws session.',
		);
	let cookie;
	try {
		const state = JSON.parse(readFileSync(file, 'utf8'));
		cookie = (state.cookies || []).find((c) => c.name === '__Host-sid');
	} catch {
		throw configError(`threews session file is not readable storageState JSON: ${file}`);
	}
	if (!cookie) throw configError('threews session file has no __Host-sid cookie; session expired? Re-run `npm run audit:web:login`.');
	return `${cookie.name}=${cookie.value}`;
}

async function callThreews(prompt, modelOverride = null) {
	const agentId = process.env.THREEWS_I18N_AGENT;
	if (!agentId)
		throw configError(
			'THREEWS_I18N_AGENT not set: an agent id owned by the session user ' +
				'(GET /api/agents/me returns or creates one).',
		);
	const base = (process.env.THREEWS_BASE_URL || 'https://three.ws').replace(/\/$/, '');
	const res = await fetch(`${base}/api/llm/anthropic?agent=${encodeURIComponent(agentId)}`, {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		method: 'POST',
		headers: { 'content-type': 'application/json', cookie: threewsSessionCookie() },
		body: JSON.stringify({
			model: modelOverride || modelName(),
			max_tokens: 8192,
			stream: false,
			temperature: cfg.temperature ?? 0.2,
			messages: [{ role: 'user', content: prompt }],
		}),
	});
	if (res.status === 401 || res.status === 403) {
		throw configError(
			`threews ${res.status}: session rejected: re-run \`npm run audit:web:login\` ` +
				'and confirm THREEWS_I18N_AGENT belongs to that user.',
		);
	}
	if (!res.ok)
		throw httpError(
			'threews',
			res.status,
			await res.text(),
			Number(res.headers.get('retry-after')) || 0,
		);
	const data = await res.json();
	const text = data?.content?.map((b) => b.text || '').join('') || '';
	if (!text) throw new Error('threews proxy returned empty content');
	return text;
}

// Vertex AI Gemini - service-account/metadata-server auth, billed to the
// platform's GCP credit pool instead of a free-tier key. No quota to exhaust
// (unlike groq/gemini-aistudio/nvidia's shared free tiers, which can 429
// mid-batch and leave a run partially translated), so this is the reliability
// option when the free lanes are flaky. Same OpenAI-compatible endpoint shape
// api/_lib/llm.js's vertexGeminiProvider() and api/_mcp3d/vertex-imagen.js
// already use, so there is no new wire format to trust. Verified live
// 2026-07-16 (translated a real key through the endpoint end-to-end).
//
// Gotcha (verified live): Gemini 2.5 Flash spends part of its budget on
// internal "reasoning" tokens before emitting any visible content - a tight
// max_tokens (as the chat-completion callers elsewhere use) can burn the
// whole budget on reasoning and return empty content with
// finish_reason:"length". Use a generous ceiling, matching callAnthropic's.
// Mint a Vertex access token, preferring the same service-account path every
// other platform Vertex caller uses. That path is built for Cloud Run and
// Vercel, where a service account is attached or pasted into the environment;
// on a developer machine neither exists, but an authenticated `gcloud` almost
// always does. Falling back to the CLI is what makes the committed default
// provider actually runnable locally instead of failing into English.
let _cliToken = { value: null, expiresAt: 0 };
async function vertexToken({ fresh = false } = {}) {
	if (fresh) _cliToken = { value: null, expiresAt: 0 };
	// Why every failure here falls through to the CLI and then to configError,
	// and none of them escapes as a plain Error: a credential that cannot be
	// minted fails identically on every key, so letting one reach the caller
	// unmarked routes it into the per-key English fallback and rewrites the
	// whole catalog into English. That is not theoretical. On 2026-09-09 this
	// workspace's Application Default Credentials had a revoked refresh token,
	// so `getGcpAccessToken()` threw `adc_unusable`, which the previous
	// `code !== 'unconfigured'` rethrow sent out as an ordinary error: an
	// Arabic run then wrote 67 empty strings and English passthrough into
	// public/locales/ar.json and would have exited 0. `unconfigured` means no
	// credentials are configured at all, `adc_unusable` means the configured
	// ones no longer refresh, and `metadata_unavailable` means the metadata
	// server did not answer. All three are worth trying the signed-in CLI for,
	// and none of them is ever a property of the string being translated.
	let sdkReason = '';
	try {
		const { getGcpAccessToken } = await import('../api/_lib/gcp-auth.js');
		if (!fresh) return await getGcpAccessToken();
	} catch (err) {
		sdkReason = err?.message || String(err);
	}
	if (_cliToken.value && Date.now() < _cliToken.expiresAt) return _cliToken.value;
	const { spawnSync } = await import('node:child_process');
	const out = spawnSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' });
	const token = out.status === 0 && out.stdout.trim();
	if (!token) {
		// The CLI's own reason matters as much as the SDK's: an expired gcloud
		// session says "Reauthentication failed" here and nothing at all in the
		// SDK path, and a reader who only sees "no credentials" goes looking for
		// a variable that is already set.
		const cliReason = (out.stderr || '').trim().split('\n')[0] || `gcloud exited ${out.status}`;
		throw configError(
			'No usable GCP credentials for vertex: set GCP_SERVICE_ACCOUNT_JSON, or run `gcloud auth login` ' +
				'(the CLI token is used automatically). Alternatively pass --provider=gemini with GOOGLE_API_KEY set, ' +
				'or --provider=threews to ride the platform proxy.' +
				`${sdkReason ? `\n  credentials: ${sdkReason}` : ''}` +
				`\n  gcloud: ${cliReason}`,
		);
	}
	// gcloud tokens last an hour; re-shell every 45 minutes rather than per call.
	_cliToken = { value: token, expiresAt: Date.now() + 45 * 60 * 1000 };
	return token;
}

/**
 * The run-aborting error for a Vertex 401/403 that survived a token re-mint.
 * Vertex answers 403 for more than bad credentials (an unpaid billing account,
 * a project with no paid billing, a disabled API, a missing IAM role) and only
 * the body says which, so Google's own reason leads; the credentials hint is
 * the fallback for a body that names nothing.
 * @param {number} status
 * @param {string} bodyText
 */
export function vertexAuthError(status, bodyText) {
	let reason = '';
	try {
		const parsed = JSON.parse(bodyText);
		const first = Array.isArray(parsed) ? parsed[0] : parsed;
		reason = typeof first?.error?.message === 'string' ? first.error.message : '';
	} catch {
		reason = String(bodyText || '').replace(/\s+/g, ' ').trim().slice(0, 300);
	}
	const hint =
		'credentials are not valid even after re-minting. Run `gcloud auth login` ' +
		'(this environment revokes tokens on a reauth policy), or pass --provider=gemini with GOOGLE_API_KEY set.';
	const message = reason
		? `${reason} (or pass --provider=gemini with GOOGLE_API_KEY set, or --provider=threews)`
		: hint;
	return Object.assign(configError(`vertex ${status}: ${message}`), { status });
}

async function callVertex(prompt, modelOverride = null) {
	const project = process.env.GOOGLE_CLOUD_PROJECT;
	if (!project) {
		throw configError(
			'GOOGLE_CLOUD_PROJECT not set - vertex needs the same GCP project + credentials ' +
				'(GCP_SERVICE_ACCOUNT_JSON, or the Cloud Run/GCE metadata server) as the rest of the ' +
				'platform\'s Vertex AI callers.',
		);
	}
	const location = process.env.GOOGLE_CLOUD_LOCATION_GEMINI || 'global';
	const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
	const url = `https://${host}/v1beta1/projects/${project}/locations/${location}/endpoints/openapi/chat/completions`;
	const send = (token) =>
		fetch(url, {
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
			body: JSON.stringify({
				model: modelOverride || modelName(),
				temperature: cfg.temperature ?? 0.2,
				top_p: cfg.topP ?? 0.9,
				max_tokens: 8192,
				messages: [{ role: 'user', content: prompt }],
			}),
		});

	let res = await send(await vertexToken());
	// A token that was valid at mint time can be revoked long before it expires
	// (a Workspace reauth policy invalidates outstanding gcloud tokens), and a
	// bulk run holds one for hours. Re-mint once on 401/403 rather than letting
	// a stale token fail thousands of keys.
	if (res.status === 401 || res.status === 403) {
		res = await send(await vertexToken({ fresh: true }));
		if (res.status === 401 || res.status === 403) {
			throw vertexAuthError(res.status, await res.text().catch(() => ''));
		}
	}
	if (!res.ok)
		throw httpError('vertex', res.status, await res.text(), Number(res.headers.get('retry-after')) || 0);
	const data = await res.json();
	const content = data?.choices?.[0]?.message?.content || '';
	if (!content) {
		const reason = data?.choices?.[0]?.finish_reason;
		throw new Error(`vertex returned no content${reason ? ` (finish_reason: ${reason})` : ''}`);
	}
	return content;
}

async function callOpenAICompat(prompt, providerName = cfg.provider, modelOverride = null) {
	const spec = OPENAI_COMPAT[providerName];
	const key = process.env[spec.envKey];
	if (!key) throw configError(`${spec.envKey} not set`);
	const body = {
		model: modelOverride || modelName(),
		temperature: cfg.temperature ?? 0.2,
		top_p: cfg.topP ?? 0.9,
		messages: [{ role: 'user', content: prompt }],
	};
	if (spec.jsonMode) body.response_format = { type: 'json_object' };
	// Nemotron is a reasoning model: left to itself it spends most of its output
	// budget narrating a chain of thought before it emits the object, which on a
	// bulk run is the difference between about a second a chunk and tens of
	// seconds, and sometimes a `finish_reason: length` with an EMPTY content
	// because the budget ran out mid-thought. The same switch the platform's own
	// NVIDIA lane uses (NVIDIA_NO_THINK in api/_lib/llm.js) turns it off.
	// Measured 2026-09-10 on a five-string chunk: 40 output tokens in 1.1s with
	// thinking off, against hundreds of tokens and many seconds with it on.
	if (spec.noThink) body.chat_template_kwargs = { enable_thinking: false };
	const res = await fetch(spec.url(), {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			authorization: `Bearer ${key}`,
			...(spec.extraHeaders || {}),
		},
		body: JSON.stringify(body),
	});
	if (!res.ok)
		throw httpError(
			cfg.provider,
			res.status,
			await res.text(),
			Number(res.headers.get('retry-after')) || 0,
		);
	const data = await res.json();
	return data?.choices?.[0]?.message?.content || '';
}

function backend() {
	if (cfg.provider === 'gemini') return callGemini;
	if (cfg.provider === 'anthropic') return callAnthropic;
	if (cfg.provider === 'vertex') return callVertex;
	if (cfg.provider === 'threews') return callThreews;
	if (OPENAI_COMPAT[cfg.provider]) return callOpenAICompat;
	throw new Error(
		`unknown provider: ${cfg.provider} (use gemini, groq, openrouter, nvidia, mistral, vertex, openai, anthropic, or threews)`,
	);
}

// Ordered backend chain: the configured provider first, then EVERY other lane
// this machine holds a credential for, free tiers before paid backstops.
//
// This used to be two rungs, primary then one OpenRouter model, and on
// 2026-09-10 that left the whole run with no fallback at all: nvidia answered
// 429 on a single one-token request (its free quota was spent) and the only
// other rung was a PAID OpenRouter model on an account carrying no credit, so
// it answered `402 Insufficient credits` every time. A chain whose sole
// fallback needs a funded account is not a fallback on a free-tier machine.
// Groq had budget left that whole time and the chain never tried it.
//
// Ordering is by what a spent lane costs the run: the free lanes first (any of
// them finishing is free), OpenRouter next (it is per-account-per-day capped,
// so it is a real rung but a shallow one), and the paid vendors last, since
// they are the only ones that turn a retry into money. A lane with no key is
// never queued, so a missing credential costs zero attempts rather than a
// round of backoff.
const FALLBACK_LANES = [
	// [provider id, the env var that makes it callable]
	['groq', 'GROQ_API_KEY'],
	['nvidia', 'NVIDIA_API_KEY'],
	['mistral', 'MISTRAL_API_KEY'],
	['gemini', 'GEMINI_API_KEY'],
	['vertex', 'GOOGLE_CLOUD_PROJECT'],
	['openrouter', 'OPENROUTER_API_KEY'],
	['openai', 'OPENAI_API_KEY'],
	['anthropic', 'ANTHROPIC_API_KEY'],
];

// gemini reads either name, so a machine carrying only GOOGLE_API_KEY still
// queues the lane instead of silently dropping it.
function laneCredentialPresent(provider, envKey) {
	if (provider === 'gemini')
		return Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim());
	return Boolean(process.env[envKey]?.trim());
}

function laneCall(provider) {
	const model = PROVIDER_DEFAULT_MODEL[provider];
	if (provider === 'gemini') return (prompt) => callGemini(prompt, model);
	if (provider === 'anthropic') return (prompt) => callAnthropic(prompt, model);
	if (provider === 'vertex') return (prompt) => callVertex(prompt, model);
	// OpenRouter is the one lane that needs an explicit model: its default id in
	// PROVIDER_DEFAULT_MODEL is a `:free` route, and those share one
	// per-account-per-day cap, so as a FALLBACK it uses the funded id when the
	// account has credit. OPENROUTER_I18N_MODEL overrides.
	if (provider === 'openrouter') {
		const model = process.env.OPENROUTER_I18N_MODEL?.trim() || 'meta-llama/llama-3.3-70b-instruct';
		return (prompt) => callOpenAICompat(prompt, 'openrouter', model);
	}
	return (prompt) => callOpenAICompat(prompt, provider, model);
}

// --- the NVIDIA lane -----------------------------------------------------------
//
// Unlike every other lane, nvidia picks its model per locale from the measured
// routing table, and talks to Riva Translate in that model's own request mode.
// `--model=` still pins one model for every locale when nvidia is the primary.

const nvidiaRoutes = loadNvidiaRoutes();

function nvidiaRoute(code) {
	return resolveNvidiaModel(code, nvidiaRoutes, { pinned: cfg.provider === 'nvidia' ? cfg.modelName || '' : '' });
}

function nvidiaLaneCall() {
	return async ({ code, langName, payload, fromName, fallback = false }) => {
		const key = process.env.NVIDIA_API_KEY?.trim();
		if (!key) throw configError('NVIDIA_API_KEY not set');
		const route = nvidiaRoute(code);
		return nvidiaTranslate({
			model: fallback && route.fallback ? route.fallback : route.model,
			langName,
			payload,
			fromName,
			reference: fromName === 'English' ? cfg.reference : '',
			key,
			temperature: cfg.temperature ?? 0.2,
			topP: cfg.topP ?? 0.9,
			timeoutMs: REQUEST_TIMEOUT_MS,
			parseJSON: parseModelJSON,
		});
	};
}

// Adapt a prompt-in, text-out backend to the job-in, object-out shape the
// chain speaks.
function promptLane(fn) {
	return async ({ langName, payload, fromName }) => {
		const parsed = parseModelJSON(await fn(buildPrompt(langName, payload, fromName)));
		if (!parsed || typeof parsed !== 'object') throw new Error('non-object response');
		return parsed;
	};
}

/**
 * The ordered backend chain for one locale. Each rung's `call` takes a job
 * `{ code, langName, payload, fromName, fallback }` and resolves to key ->
 * value. `fallback` asks the nvidia rung for the locale's second qualifying
 * model; other rungs ignore it.
 *
 * The nvidia rung is left out for a locale the evaluation measured below the
 * bar on every NVIDIA model: sending it there would only produce translations
 * already known to be substandard, which the gate would then reject one batch
 * at a time.
 */
function backendChain(code) {
	const chain = [];
	const nvidiaOk = nvidiaRoute(code).eligible;
	if (cfg.provider === 'nvidia') {
		if (nvidiaOk) chain.push({ name: `nvidia(${nvidiaRoute(code).model})`, call: nvidiaLaneCall() });
	} else {
		chain.push({ name: cfg.provider, call: promptLane((p) => backend()(p)) });
	}
	for (const [provider, envKey] of FALLBACK_LANES) {
		if (provider === cfg.provider) continue;
		if (!laneCredentialPresent(provider, envKey)) continue;
		if (provider === 'nvidia') {
			if (nvidiaOk) chain.push({ name: `nvidia(${nvidiaRoute(code).model})`, call: nvidiaLaneCall() });
			continue;
		}
		const model = provider === 'openrouter' ? '' : PROVIDER_DEFAULT_MODEL[provider] || '';
		chain.push({ name: model ? `${provider}(${model})` : provider, call: promptLane(laneCall(provider)) });
	}
	return chain;
}

// Largest chunk (in keys) the first rung can take for this locale.
function maxKeysPerChunk(code) {
	return cfg.provider === 'nvidia' ? nvidiaMaxKeysPerChunk(nvidiaRoute(code).model) : Infinity;
}

// Parse the model's reply into an object, tolerating the usual LLM JSON noise:
// code fences (stripped upstream), leading/trailing prose, and a trailing comma.
// Falls back to the largest {...} span when a raw parse fails, so one stray
// character doesn't discard an otherwise-good chunk.
function parseModelJSON(raw) {
	const text = stripFences(raw);
	try {
		return JSON.parse(text);
	} catch {
		const start = text.indexOf('{');
		const end = text.lastIndexOf('}');
		if (start === -1 || end <= start) throw new Error('no JSON object in response');
		const span = text.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1');
		try {
			return JSON.parse(span);
		} catch {
			// JSON5 tolerates single quotes, unquoted keys, and trailing commas that
			// small models sometimes emit. It still can't fix a truly broken string
			// (an unescaped quote) - that key drops to the per-key split retry.
			return JSON5.parse(span);
		}
	}
}

// Try one backend with retry/backoff. Returns the parsed object or throws the
// last error after exhausting retries for THIS backend.
//
// A 429 gets eight retries with exponential backoff and full jitter (2s
// doubling to a 60s cap, about four minutes in all), honoring Retry-After when
// the server sends one. The old linear 2s-10s ladder gave up inside 30 seconds,
// which on NVIDIA's free tier is shorter than one rate-limit window, so a
// healthy lane read as an exhausted one.
const RATE_LIMIT_RETRIES = Number(process.env.I18N_RATE_LIMIT_RETRIES || 8);

async function callBackendWithRetry(call, job, attempt = 0) {
	try {
		const parsed = await call(job);
		if (!parsed || typeof parsed !== 'object') throw new Error('non-object response');
		return parsed;
	} catch (err) {
		// A missing key or project is not transient - retrying it just burns the
		// backoff budget on an outcome that cannot change.
		if (isFatalAuthFailure(err)) throw err;
		const max = err.status === 429 ? RATE_LIMIT_RETRIES : 2;
		if (attempt < max) {
			const wait =
				err.status === 429
					? backoffDelay(attempt, { retryAfterSec: err.retryAfter })
					: 400 * (attempt + 1);
			await new Promise((r) => setTimeout(r, wait));
			return callBackendWithRetry(call, job, attempt + 1);
		}
		// A 429 that survives the full backoff budget is a spent quota, not one
		// bad key. Mark it so the caller aborts instead of splitting down to
		// single keys and baking English over every key the run had left.
		if (err.status === 429) err.isQuotaExhausted = true;
		// So is a 5xx that survives it, for exactly the same reason. A gateway
		// that is down is a property of the backend, not of the string being
		// translated, and no amount of halving the chunk brings it back. This
		// cost a catalog on 2026-09-09: the three.ws proxy answered
		// `502 {"error":"upstream_error","status":403}` and then
		// `503 {"error":"provider_unavailable","message":"no configured fallback
		// model is available"}` on every request, because its own free-tier chain
		// was exhausted, and the run walked the whole Arabic catalog baking
		// English one key at a time while printing a warning per key and heading
		// for exit 0. An outage must stop the run and be fixed, not be written
		// into the product as English.
		if (err.status >= 500 && err.status < 600) err.isQuotaExhausted = true;
		throw err;
	}
}

// Translate one chunk, failing over across the backend chain (primary →
// OpenRouter). Each backend gets its full retry budget before the next is tried;
// only when every backend is exhausted does the error propagate (to the caller's
// halve-and-retry / English-fallback logic).
async function translateChunk(code, langName, payload, fromName = 'English', { fallback = false } = {}) {
	const chain = backendChain(code);
	if (!chain.length) {
		throw configError(
			`${code}: no configured lane may translate this locale (the nvidia evaluation measured it below the bar; see scripts/lib/i18n-nvidia-routes.json)`,
		);
	}
	let lastErr;
	for (const [i, b] of chain.entries()) {
		try {
			return await callBackendWithRetry(b.call, { code, langName, payload, fromName, fallback });
		} catch (err) {
			lastErr = err;
			if (i < chain.length - 1) {
				console.warn(`  ↻ ${b.name} failed (${err.message?.slice(0, 80)}); failing over to ${chain[i + 1].name}`);
			}
		}
	}
	throw lastErr;
}

// Bounded-concurrency map.
async function pool(items, limit, worker) {
	const results = new Array(items.length);
	let i = 0;
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (i < items.length) {
			const idx = i++;
			results[idx] = await worker(items[idx], idx);
		}
	});
	await Promise.all(runners);
	return results;
}

// --- per-locale translation ------------------------------------------------

const masker = buildMasker(cfg.doNotTranslate);

// The quality gate (scripts/lib/i18n-quality.mjs) runs on every batch from
// every lane. Back-translation doubles the request count, so it can be turned
// off for a lane already proven on the language (`--no-back-translate`), but it
// is on by default and the committed config keeps it on.
const BACK_TRANSLATE = !flag('no-back-translate') && cfg.qualityGate?.backTranslate !== false;
const GATE_ROUNDS = Math.max(1, Number(opt('gate-rounds') || cfg.qualityGate?.maxRounds || 3));

/**
 * Translate one set of keys and run the gate. Pure with respect to the
 * catalog: returns `{ passed, failed }` and writes nothing.
 */
async function translateAndGate(code, langName, keys, { fallback = false } = {}) {
	const masked = {};
	const sources = {};
	const tokenMap = {};
	for (const k of keys) {
		sources[k] = String(getDeep(source, k) ?? '');
		const m = masker.mask(sources[k]);
		masked[k] = m.masked;
		tokenMap[k] = m.tokens;
	}
	const unmask = (k, v) => masker.unmask(v, tokenMap[k]);
	let out;
	try {
		out = await translateChunk(code, langName, masked, 'English', { fallback });
	} catch (err) {
		if (isFatalAuthFailure(err)) throw err;
		return { passed: {}, failed: Object.fromEntries(keys.map((k) => [k, [err.message.slice(0, 120)]])) };
	}
	const first = gateBatch({ code, masked, sources, out, unmask });
	if (!BACK_TRANSLATE || !Object.keys(first.passed).length) return first;

	// Back-translate the survivors (still masked, so tokens cannot skew the
	// score) and gate again with the similarity check switched on.
	const forward = Object.fromEntries(Object.keys(first.passed).map((k) => [k, out[k]]));
	let back;
	try {
		back = await translateChunk(code, 'English', forward, langName, { fallback });
	} catch (err) {
		if (isFatalAuthFailure(err)) throw err;
		const reason = `back-translation failed: ${err.message.slice(0, 100)}`;
		return { passed: {}, failed: { ...first.failed, ...Object.fromEntries(Object.keys(forward).map((k) => [k, [reason]])) } };
	}
	const subset = (o) => Object.fromEntries(Object.keys(forward).map((k) => [k, o[k]]));
	const second = gateBatch({ code, masked: subset(masked), sources: subset(sources), out: forward, unmask, back });
	return { passed: second.passed, failed: { ...first.failed, ...second.failed } };
}

async function translateLocale(code) {
	const langName = promptLanguageName(code, cfg.localeNames?.[code]);
	let existing = readJSON(localePath(code), {}) || {};
	const wanted = flag('force') ? Object.keys(flatten(source)) : missingKeys(source, existing);
	// Keys that are correctly English in every language (data/i18n-verbatim-keys.json)
	// are copied, never sent: the gate would reject a model's unchanged reply.
	const { copied: verbatimFlat, rest: todo } = splitVerbatim(wanted, flatten(source), loadVerbatimKeys());
	const verbatimCount = Object.keys(verbatimFlat).length;

	if (verbatimCount && !flag('dry-run')) {
		persist(code, existing, verbatimFlat);
		existing = readJSON(localePath(code), {}) || {};
	}
	if (verbatimCount) {
		console.log(`• ${code}: ${verbatimCount} verbatim key(s) ${flag('dry-run') ? 'would be copied' : 'copied'} from English`);
	}
	if (!todo.length) {
		console.log(`• ${code}: up to date`);
		return { code, translated: 0, rejected: 0 };
	}
	if (!backendChain(code).length) {
		console.log(`◦ ${code}: skipped, ${todo.length} key(s) left: no configured lane passes the bar for this locale`);
		return { code, translated: 0, rejected: 0, skipped: true };
	}
	if (flag('dry-run')) {
		console.log(`• ${code}: would translate ${todo.length} key(s) via ${backendChain(code)[0].name}`);
		return { code, translated: 0, rejected: 0 };
	}

	const chunks = chunkKeys(todo, (cfg.splitToken || 1200) * 4, maxKeysPerChunk(code));
	console.log(`→ ${code}: ${todo.length} key(s) in ${chunks.length} chunk(s) via ${backendChain(code)[0].name}`);

	const translatedFlat = {};
	const rejectedKeys = {};
	let done = 0;

	// Each chunk goes through up to GATE_ROUNDS rounds. Keys the gate rejects
	// are re-queued, and each later round splits them into smaller requests
	// (halves, then quarters) so one value the model keeps mangling cannot keep
	// sinking the keys batched beside it. The final round sends each survivor
	// alone, to the locale's second qualifying NVIDIA model when it has one:
	// measured on the 2026-11-16 Swedish run, one long markup-heavy value made
	// Riva return no segments at all, failing every short label batched with
	// it, and Nemotron renders those values cleanly. A key that never passes is
	// NOT written: the catalog keeps it missing, parity keeps counting it, the
	// runtime shows English, and the next run retries it.
	async function translateKeySet(keys) {
		const { accepted, rejected } = await translateWithRequeue(
			keys,
			async (queue, round) => {
				const final = round === GATE_ROUNDS && round > 1;
				const size = final ? 1 : Math.max(1, Math.ceil(queue.length / 2 ** (round - 1)));
				const merged = { passed: {}, failed: {} };
				for (let i = 0; i < queue.length; i += size) {
					const r = await translateAndGate(code, langName, queue.slice(i, i + size), { fallback: final });
					Object.assign(merged.passed, r.passed);
					Object.assign(merged.failed, r.failed);
				}
				return merged;
			},
			{ maxRounds: GATE_ROUNDS },
		);
		Object.assign(translatedFlat, accepted);
		for (const [k, reasons] of Object.entries(rejected)) {
			rejectedKeys[k] = reasons;
			console.warn(`  ! ${code} ${k}: rejected after ${GATE_ROUNDS} round(s) (${reasons.join('; ')}); left untranslated`);
		}
		done += keys.length;
		if (cfg.saveImmediately) persist(code, existing, translatedFlat);
		console.log(`  ${code}: ${done}/${todo.length}`);
	}

	await pool(chunks, cfg.concurrency || 4, (keys) => translateKeySet(keys));
	const rejected = Object.keys(rejectedKeys).length;
	if (rejected) console.warn(`  ⚠ ${code}: ${rejected} key(s) failed the quality gate and stay untranslated; re-run to retry`);

	persist(code, existing, translatedFlat);
	return { code, translated: Object.keys(translatedFlat).length, rejected };
}

// Merge fresh translations over prior ones, dropping stale keys (mergeOrdered
// only emits keys that exist in the source), and write committed JSON.
function persist(code, existing, translatedFlat) {
	const rtl = (cfg.rtlLocales || []).includes(code);
	const translatedNested = {};
	for (const [k, v] of Object.entries(translatedFlat)) setDeep(translatedNested, k, rtl ? mirrorForwardArrows(v) : v);
	const merged = mergeOrdered(source, existing, translatedNested);
	writeJsonAtomic(localePath(code), JSON.stringify(merged, null, '\t') + '\n');
}

// Refresh the runtime manifest the locale switcher reads. Only locales with a
// COMPLETE catalog are listed, so the switcher never offers a language that
// would silently fall back to English.
//
// File existence is not enough. A run that dies partway (expired credentials, an
// exhausted provider) still writes the full key skeleton with empty-string values
// for everything it never reached, so the catalog looks finished by key count and
// then renders as a half-translated page, because the runtime falls back to English
// per key. Listing such a locale is exactly the failure this manifest exists to
// prevent, so an incomplete catalog is skipped and reported rather than shipped.
//
// Counting empty values alone is not enough either, and that gap shipped: a key
// ADDED to the source after a locale was translated is simply absent from that
// catalog, not empty, so 81 locales missing 667 keys apiece still counted as
// complete and stayed in the switcher. missingKeys() is the same rule lint
// applies (absent OR blank), so the manifest and the lint gate now agree on what
// "complete" means.
function writeManifest() {
	const { manifest, skipped } = buildManifest({
		cfg,
		source,
		readCatalog: (code) => (existsSync(localePath(code)) ? readJSON(localePath(code)) : null),
		threshold: Number(opt('manifest-threshold') ?? cfg.manifestThreshold ?? 1),
	});
	writeJsonAtomic(
		resolve(ROOT, cfg.output, 'manifest.json'),
		JSON.stringify(manifest, null, '\t') + '\n',
	);
	if (skipped.length) {
		console.log(
			`• manifest: ${manifest.locales.length} locale(s) listed, ${skipped.length} held back until complete: ${skipped.join(', ')}`,
		);
	}
}

// --- repair mode: re-translate only lint-failing keys ----------------------

// The masker replaces glossary terms ("Solana", "x402", …) and {{placeholders}}
// with sentinels the model is meant to reproduce verbatim. A small model
// occasionally omits a sentinel mid-sentence, so the term never gets restored
// on unmask and the key fails lint. That drop is probabilistic, not
// deterministic: re-translating the same key usually preserves the sentinel.
// Repair re-runs only the failing keys, one at a time, retrying until the key
// passes its own integrity check, and clears the rare key that never converges
// so the next translate run picks it up again (the runtime shows English for a
// missing key). Idempotent: a clean locale reports "nothing to repair".
async function repairLocale(code, maxAttempts = 4) {
	const existing = readJSON(localePath(code), {}) || {};
	if (!existing || !Object.keys(existing).length) {
		console.log(`◦ ${code}: not generated yet (skipped)`);
		return { code, repaired: 0, baked: 0 };
	}
	// Only keys whose current value drops a glossary term, a placeholder, or an
	// HTML entity - the three failures a re-translation reliably fixes.
	const problems = lintLocale(source, existing, { code, doNotTranslate: cfg.doNotTranslate });
	const failingKeys = [
		...new Set(
			problems
				.map(
					(p) =>
						/(?:glossary term dropped|placeholder drift|markup drift) in ([^:]+):/.exec(
							p,
						)?.[1],
				)
				.filter(Boolean),
		),
	];
	if (!failingKeys.length) {
		console.log(`• ${code}: nothing to repair`);
		return { code, repaired: 0, baked: 0 };
	}
	const langName = promptLanguageName(code, cfg.localeNames?.[code]);
	console.log(`→ ${code}: repairing ${failingKeys.length} key(s) via ${cfg.provider}`);

	const passes = (key, value) => {
		const sv = String(getDeep(source, key) ?? '');
		if (typeof value !== 'string' || value.trim() === '') return false;
		for (const term of cfg.doNotTranslate) {
			if (sv.includes(term) && !value.includes(term)) return false;
		}
		const srcVars = (sv.match(/\{\{[^}]+\}\}/g) || []).sort().join('|');
		const tgtVars = (value.match(/\{\{[^}]+\}\}/g) || []).sort().join('|');
		if (srcVars !== tgtVars) return false;
		return !markupDrift(sv, value);
	};

	let repaired = 0;
	let baked = 0;

	// First pass: re-translate every failing key together, in the same chunks a
	// normal run would use. One key per request is affordable for the handful of
	// sentinel drops repair was written for, but the failure that actually fills
	// this list is a source string edited after translation, which fails the same
	// key in all 84 locales at once: 11 such keys is 924 requests, more than a
	// free lane's whole daily request budget, so repair could not finish. Batched,
	// the same work is one request per locale. Each returned value still has to
	// pass the same per-key check, so anything the batch mangles simply falls
	// through to the per-key retries below.
	const batched = {};
	for (const keys of chunkKeys(failingKeys, (cfg.splitToken || 1200) * 4, maxKeysPerChunk(code))) {
		const payload = {};
		const tokenMap = {};
		for (const k of keys) {
			const { masked, tokens } = masker.mask(String(getDeep(source, k) ?? ''));
			payload[k] = masked;
			tokenMap[k] = tokens;
		}
		let out;
		try {
			out = await translateChunk(code, langName, payload);
		} catch (err) {
			if (isFatalAuthFailure(err)) throw err;
			continue;
		}
		for (const k of keys) {
			const candidate = typeof out[k] === 'string' ? masker.unmask(out[k], tokenMap[k]) : null;
			if (candidate && passes(k, candidate)) batched[k] = candidate;
		}
	}

	for (const key of failingKeys) {
		let fixed = batched[key] ?? null;
		for (let attempt = 0; attempt < maxAttempts && fixed === null; attempt++) {
			const { masked, tokens } = masker.mask(String(getDeep(source, key) ?? ''));
			let out;
			try {
				out = await translateChunk(code, langName, { [key]: masked });
			} catch {
				continue;
			}
			const candidate =
				typeof out[key] === 'string' ? masker.unmask(out[key], tokens) : null;
			if (candidate && passes(key, candidate)) fixed = candidate;
		}
		if (fixed === null) {
			// Never converged: drop the broken value rather than baking English over
			// it. A baked English string counts as translated, so parity would never
			// list the key again; a missing one renders English at runtime just the
			// same, stays in the backlog, and the next translate run retries it.
			baked++;
			console.warn(`  ! ${code} ${key}: no passing translation after ${maxAttempts} attempts; key cleared for the next run`);
		} else {
			repaired++;
		}
		if (fixed !== null && (cfg.rtlLocales || []).includes(code)) fixed = mirrorForwardArrows(fixed);
		setDeep(existing, key, fixed === null ? undefined : fixed);
		writeJsonAtomic(localePath(code), JSON.stringify(existing, null, '\t') + '\n');
	}
	console.log(`  ${code}: repaired ${repaired}, cleared ${baked}`);
	return { code, repaired, baked };
}

async function main() {
	if (flag('lint')) return runLint();
	if (flag('prune')) return runPrune();
	if (flag('repair')) {
		writeManifest();
		const results = await pool(targets, 1, (c) => repairLocale(c));
		const r = results.reduce((s, x) => s + (x?.repaired || 0), 0);
		const b = results.reduce((s, x) => s + (x?.baked || 0), 0);
		console.log(`\ni18n-repair: ${r} key(s) repaired, ${b} cleared across ${targets.length} locale(s).`);
		return;
	}

	writeManifest();
	// An overnight run on a free tier will hit its quota. With --resume-wait the
	// locale sleeps and resumes from its persisted progress instead of ending
	// the run; auth and config failures still stop it immediately.
	const resumeWaitMs = Number(opt('resume-wait') || 0) * 1000;
	const resumeMax = Number(opt('resume-max') || 24);
	const runLocale = (code) =>
		runWithResume(() => translateLocale(code), {
			waitMs: resumeWaitMs,
			maxResumes: resumeMax,
			isResumable: (err) => Boolean(err?.isQuotaExhausted),
			onWait: ({ resumes, waitMs, err }) =>
				console.warn(`  ⏸ ${code}: ${err.message.slice(0, 100)}; resuming in ${waitMs / 1000}s (${resumes}/${resumeMax})`),
		});
	const results = await pool(targets, 1, runLocale); // locales sequential; chunks parallel within
	// The manifest lists only complete locales, and the pass above is what
	// completes them. Written only before it, the language menu always lagged one
	// run behind: a run that finished 16 locales left all 16 out of the menu.
	writeManifest();
	const n = results.reduce((s, r) => s + (r?.translated || 0), 0);
	const rejected = results.reduce((s, r) => s + (r?.rejected || 0), 0);
	const skipped = results.filter((r) => r?.skipped).map((r) => r.code);
	console.log(
		`\ni18n-translate: ${n} key(s) translated across ${targets.length} locale(s); ${rejected} rejected by the quality gate` +
			(skipped.length ? `; skipped (below the bar): ${skipped.join(', ')}` : '') +
			'.',
	);
}

// Run only when invoked as a CLI. Importing this module for its pure helpers
// (the markup tests import `configError` / `isFatalAuthFailure`) must not kick off
// a translation run - it did, and its failure called process.exit(1) from inside
// the test worker, so a fully green suite still reported a red exit code.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	main().catch((err) => {
		console.error(err.message || err);
		process.exit(1);
	});
}
