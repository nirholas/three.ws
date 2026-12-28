// @ts-check
// GET/POST /api/cron/free-model-audit: liveness audit of every hardcoded
// OpenRouter `:free` model id against OpenRouter's live model list.
//
// OpenRouter retires `:free` endpoints with no notice, and a retired id 404s
// its whole LLM chain rung (see the free-tier block in api/_lib/chat-models.js:
// on 2026-07-27 every id that block listed vanished at once). The anonymous
// /chat lane now resolves models from the live list at request time
// (api/_lib/openrouter-free.js), but the catalog, DEFAULT_FREE_MODEL, and
// OPENROUTER_SIBLINGS still carry hardcoded ids that other rungs depend on.
// This cron diffs those ids against the live list every 6 hours and pages the
// ops channel (api/_lib/alerts.js, dashboard-always + Telegram-when-configured)
// as soon as one dies, so a rotting rung is fixed before users hit it.
//
// An EMPTY live list means OpenRouter itself was unreachable, not that the ids
// died: mirror isLiveFreeModel()'s semantics, report status 'unknown', and flag
// nothing dead. Never call a model dead on our own outage.
//
// The same audit covers the two other lanes that pin catalog ids: NVIDIA NIM
// (its Nemotron pin has been re-pinned twice after silent 410s) and the
// keyless Kilo Code gateway. Their catalogs are not authoritative (NIM lists
// models the account cannot call, Kilo's list lags what it serves), so an id
// missing from a listing is only reported dead after a live 1-token call to
// it answers 404 or 410.
//
// The NIM listing is also diffed in the other direction: a model id that was
// not in the last snapshot is a fresh NVIDIA catalog release, and ops is paged
// once so it can be wired on day 0. NVIDIA's social and DevRel accounts
// amplify partners who ship its launches on release day; that is the only
// reliable route from Inception membership to an NVIDIA repost
// (docs/nvidia-visibility-map.md, "Day-0 adoption"). Each new id is also
// queued in nim_release_evals; /api/cron/nim-release-eval then classifies and
// evaluates it out of band, so this request stays a cheap listing diff.

import { json, method, wrapCron } from '../_lib/http.js';
import { cacheGet, cacheSet } from '../_lib/cache.js';
import { MODEL_CATALOG, DEFAULT_FREE_MODEL, OPENROUTER_SIBLINGS } from '../_lib/chat-models.js';
import { listFreeModels } from '../_lib/openrouter-free.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import { requireCron } from '../_lib/cron-auth.js';
import { env } from '../_lib/env.js';
import { NVIDIA_PINNED_MODELS, KILO_FREE_MODELS, OPENROUTER_ALT_FREE_MODELS } from '../_lib/llm.js';
import { OPENROUTER_VISION_MODEL_IDS } from '../_lib/vision.js';
import { ROSTER } from '../_lib/model-roster.js';
import { PROXY_MODEL_IDS } from '../llm/anthropic.js';
import { enqueueReleaseEvals } from '../_lib/nim-release-store.js';

const NIM_BASE = 'https://integrate.api.nvidia.com/v1';
const KILO_BASE = 'https://api.kilo.ai/api/gateway';
const LISTING_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 30_000;
const RELEASE_SNAPSHOT_KEY = 'free-model-audit:nim-catalog-seen';
// Long enough that four missed 6-hourly runs in a row cannot expire the
// snapshot and turn the next run into a silent re-seed that swallows a release.
const RELEASE_SNAPSHOT_TTL_S = 90 * 24 * 3600;

/**
 * Every OpenRouter `:free` id hardcoded in the codebase, with the constants
 * (and files) that reference it. Sources: MODEL_CATALOG's openrouter entries,
 * DEFAULT_FREE_MODEL (also the providerChain rung in api/_lib/llm.js via
 * OPENROUTER_FREE_MODEL), OPENROUTER_SIBLINGS (the per-model failover list
 * consumed by api/chat.js), the LLM chain's alternate OpenRouter rungs, the
 * vision lane's OpenRouter rungs, the model roster's OpenRouter routes, and the
 * embed proxy's routable ids.
 *
 * Until 2026-11-25 only the first three were read, so the rungs that actually
 * died that day (the chain's two alternates and the vision lane's dots-3) were
 * never audited. tests/openrouter-retired-free-ids.test.js now fails when a
 * `:free` literal in api/ is outside this list.
 * @returns {{ id: string, refs: string[] }[]}
 */
export function collectHardcodedFreeIds() {
	/** @type {Map<string, string[]>} */
	const refs = new Map();
	const add = (id, ref) => {
		if (typeof id !== 'string' || !id.endsWith(':free')) return;
		const list = refs.get(id) || [];
		if (!list.includes(ref)) list.push(ref);
		refs.set(id, list);
	};

	for (const [id, entry] of Object.entries(MODEL_CATALOG)) {
		if (entry?.provider === 'openrouter') add(id, 'MODEL_CATALOG (api/_lib/chat-models.js)');
	}
	add(DEFAULT_FREE_MODEL, 'DEFAULT_FREE_MODEL (api/_lib/chat-models.js; providerChain rung in api/_lib/llm.js)');
	for (const id of OPENROUTER_SIBLINGS) {
		add(id, 'OPENROUTER_SIBLINGS (api/_lib/chat-models.js; failover list in api/chat.js)');
	}
	for (const id of OPENROUTER_ALT_FREE_MODELS) {
		add(id, 'OPENROUTER_ALT_FREE_MODELS (api/_lib/llm.js; alternate providerChain rungs)');
	}
	for (const id of OPENROUTER_VISION_MODEL_IDS) {
		add(id, 'OPENROUTER_VISION_MODELS (api/_lib/vision.js; /api/vision rungs)');
	}
	for (const model of ROSTER) {
		for (const route of model.routes || []) {
			if (route.lane === 'openrouter') add(route.model, `ROSTER ${model.id} route (api/_lib/model-roster.js)`);
		}
	}
	for (const id of PROXY_MODEL_IDS) {
		add(id, 'MODELS (api/llm/anthropic.js; embed proxy allowlist)');
	}

	return [...refs.entries()].map(([id, r]) => ({ id, refs: r }));
}

/**
 * Pure diff of hardcoded ids against the live free-model id list. An empty
 * live list means OpenRouter was unreachable (listFreeModels' stale window
 * expired too), so the verdict is 'unknown' and nothing is flagged dead.
 * @param {string[]} hardcodedIds
 * @param {string[]} liveIds
 * @returns {{ checked: number, live: number, dead: string[], status: 'ok'|'dead_rungs'|'unknown' }}
 */
export function diffFreeModels(hardcodedIds, liveIds) {
	const checked = hardcodedIds.length;
	if (!liveIds.length) return { checked, live: 0, dead: [], status: 'unknown' };
	const liveSet = new Set(liveIds);
	const dead = hardcodedIds.filter((id) => !liveSet.has(id));
	return { checked, live: checked - dead.length, dead, status: dead.length ? 'dead_rungs' : 'ok' };
}

/**
 * Model ids from an OpenAI-compatible `/models` listing. An unreachable or
 * malformed listing returns [] so diffFreeModels reports 'unknown'.
 * @param {string} base
 * @param {string|null} key
 * @returns {Promise<string[]>}
 */
async function listCatalogIds(base, key) {
	return (await listCatalog(base, key)).map((m) => m.id);
}

/**
 * The `/models` listing as `{ id, ownedBy }` entries ([] when unreachable).
 * @param {string} base
 * @param {string|null} key
 * @returns {Promise<Array<{ id: string, ownedBy: string|null }>>}
 */
export async function listCatalog(base, key) {
	try {
		const r = await fetch(`${base}/models`, {
			headers: key ? { authorization: `Bearer ${key}` } : {},
			signal: AbortSignal.timeout(LISTING_TIMEOUT_MS),
		});
		if (!r.ok) return [];
		const body = await r.json();
		if (!Array.isArray(body?.data)) return [];
		return body.data
			.filter((m) => typeof m?.id === 'string')
			.map((m) => ({ id: m.id, ownedBy: typeof m.owned_by === 'string' ? m.owned_by : null }));
	} catch {
		return [];
	}
}

/**
 * A catalog miss is only a retirement if the model itself says so: 404 or 410
 * on a 1-token completion. A 429, a 5xx, or a timeout is a busy lane, not a
 * dead id.
 * @param {string} base
 * @param {string|null} key
 * @param {string} model
 * @returns {Promise<boolean>}
 */
async function confirmRetired(base, key, model) {
	try {
		const r = await fetch(`${base}/chat/completions`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
			body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		return r.status === 404 || r.status === 410;
	} catch {
		return false;
	}
}

/**
 * Audit one non-OpenRouter lane: diff its pins against the catalog, then
 * confirm each miss with a live call before calling it dead. `pingListed` makes
 * that call for listed ids too, for a host whose listing cannot be trusted:
 * NVIDIA went on listing Nemotron 3 Ultra while it answered 404 (2026-12-28).
 * @param {{ lane: string, base: string, key: string|null, ids: readonly string[], pingListed?: boolean }} spec
 */
export async function auditCatalogLane({ lane, base, key, ids, pingListed = false }) {
	const result = diffFreeModels([...ids], await listCatalogIds(base, key));
	if (result.status === 'unknown' || (result.status !== 'dead_rungs' && !pingListed)) return { lane, ...result };
	const confirmed = [];
	for (const id of pingListed ? ids : result.dead) {
		if (await confirmRetired(base, key, id)) confirmed.push(id);
	}
	return {
		lane,
		checked: result.checked,
		live: result.checked - confirmed.length,
		dead: confirmed,
		status: confirmed.length ? 'dead_rungs' : 'ok',
	};
}

/**
 * Pure diff of the NIM catalog against the ids seen on earlier runs. No
 * previous snapshot seeds silently (a cold cache is not a release), and an
 * empty listing is our outage, not NVIDIA retiring the catalog. `seen` is the
 * union of both lists, so an id a listing briefly drops cannot re-alert when
 * it comes back.
 * @param {string[]|null} previous
 * @param {string[]} liveIds
 * @returns {{ status: 'seeded'|'unknown'|'new'|'none', added: string[], nvidiaAdded: string[], seen: string[] }}
 */
export function diffNvidiaReleases(previous, liveIds) {
	const prior = Array.isArray(previous) ? previous : null;
	if (!liveIds.length) return { status: 'unknown', added: [], nvidiaAdded: [], seen: prior ? [...prior].sort() : [] };
	const seen = [...new Set([...(prior || []), ...liveIds])].sort();
	if (!prior) return { status: 'seeded', added: [], nvidiaAdded: [], seen };
	const priorSet = new Set(prior);
	const added = [...new Set(liveIds)].filter((id) => !priorSet.has(id)).sort();
	return {
		status: added.length ? 'new' : 'none',
		added,
		nvidiaAdded: added.filter((id) => id.startsWith('nvidia/')),
		seen,
	};
}

/**
 * Diff the live NIM catalog against the stored snapshot, queue an evaluation
 * for every new id, page ops once, and persist the union. The snapshot is
 * untouched when the catalog is unreachable. The evaluation itself never runs
 * here: it is only enqueued (an idempotent insert), and
 * /api/cron/nim-release-eval works the queue.
 * @param {{ base: string, key: string|null, cacheKey?: string,
 *   get?: (k: string) => Promise<any>, set?: (k: string, v: any, ttl: number) => Promise<any>,
 *   alert?: typeof sendOpsAlert,
 *   list?: (base: string, key: string|null) => Promise<Array<{ id: string, ownedBy: string|null }>>,
 *   enqueue?: typeof enqueueReleaseEvals }} opts
 */
export async function watchNvidiaReleases({
	base,
	key,
	cacheKey = RELEASE_SNAPSHOT_KEY,
	get = cacheGet,
	set = cacheSet,
	alert = sendOpsAlert,
	list = listCatalog,
	enqueue = enqueueReleaseEvals,
}) {
	const previous = await get(cacheKey);
	const catalog = await list(base, key);
	const result = diffNvidiaReleases(previous, catalog.map((m) => m.id));
	if (result.status === 'unknown') return result;
	await set(cacheKey, result.seen, RELEASE_SNAPSHOT_TTL_S);
	if (result.status !== 'new') return result;

	const owners = new Map(catalog.map((m) => [m.id, m.ownedBy]));
	/** @type {{ queued: string[], error: string|null }} */
	const evals = { queued: [], error: null };
	try {
		const rows = await enqueue(result.added.map((id) => ({ id, ownedBy: owners.get(id) ?? null })));
		evals.queued = rows.map((r) => r.model_id);
	} catch (err) {
		// The page still goes out: a queue outage must not swallow a release.
		evals.error = String(/** @type {Error} */ (err)?.message || err).slice(0, 200);
		console.warn(`[free-model-audit] could not queue NIM release evals: ${evals.error}`);
	}

	const others = result.added.filter((id) => !result.nvidiaAdded.includes(id));
	const lines = [
		...(result.nvidiaAdded.length ? ['NVIDIA releases:', ...result.nvidiaAdded.map((id) => `  ${id}`)] : []),
		...(others.length ? ['Partner models newly hosted on NIM:', ...others.map((id) => `  ${id}`)] : []),
	];
	const evalLine = evals.error
		? `Evaluation could not be queued (${evals.error}); run: node scripts/nvidia-lane-eval.mjs --model <id>`
		: `Queued ${evals.queued.length} lane evaluation(s); the verdict, report, config diff and post draft follow in a separate alert per model.`;
	console.log(`[free-model-audit] new NIM catalog id(s): ${result.added.join(', ')}`);
	await alert(
		`🆕 ${result.added.length} new model(s) on NVIDIA NIM`,
		`${lines.join('\n')}\n${evalLine}\nWire the relevant one today and post it tagging @NVIDIAAIDev: day-0 adoption is what NVIDIA reshares. Runbook: docs/nvidia-visibility-map.md#day-0-adoption-the-route-to-an-nvidia-repost`,
		{ signature: 'llm:nim-new-release' },
	);
	return { ...result, evals };
}

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;

	const hardcoded = collectHardcodedFreeIds();
	const liveModels = await listFreeModels();
	const result = diffFreeModels(
		hardcoded.map((h) => h.id),
		liveModels.map((m) => m.id),
	);
	const dead = result.dead.map((id) => hardcoded.find((h) => h.id === id)).filter(Boolean);

	if (result.status === 'dead_rungs') {
		const lines = dead.map((d) => `${d.id}\n  referenced by: ${d.refs.join('; ')}`);
		// Cloud Run log line first: the alert push is best-effort, the log is not.
		console.warn(`[free-model-audit] ${dead.length} retired OpenRouter :free id(s):\n${lines.join('\n')}`);
		// sendOpsAlert always records to the ops dashboard; the Telegram push only
		// fires when TELEGRAM_BOT_TOKEN + TELEGRAM_ALERTS_CHAT_ID are configured,
		// so a missing credential degrades to log + dashboard, never a throw.
		await sendOpsAlert(
			`⚠️ OpenRouter retired ${dead.length} hardcoded :free model id(s)`,
			`${lines.join('\n')}\nUpdate the listed constants: each dead id 404s its LLM chain rung until replaced.`,
			{ signature: 'llm:free-model-audit' },
		);
	} else if (result.status === 'unknown') {
		console.warn('[free-model-audit] OpenRouter model list unreachable; skipping liveness verdict this run');
	}

	const lanes = [];
	if (env.NVIDIA_API_KEY) {
		lanes.push(await auditCatalogLane({ lane: 'nvidia', base: NIM_BASE, key: env.NVIDIA_API_KEY, ids: NVIDIA_PINNED_MODELS, pingListed: true }));
	}
	lanes.push(await auditCatalogLane({ lane: 'kilo', base: KILO_BASE, key: env.KILO_API_KEY, ids: KILO_FREE_MODELS }));
	for (const l of lanes) {
		if (l.status === 'dead_rungs') {
			console.warn(`[free-model-audit] ${l.lane}: retired pinned id(s): ${l.dead.join(', ')}`);
			await sendOpsAlert(
				`⚠️ ${l.lane} retired ${l.dead.length} pinned model id(s)`,
				`${l.dead.join('\n')}\nreferenced by: api/_lib/llm.js (${l.lane === 'nvidia' ? 'NVIDIA_PINNED_MODELS' : 'KILO_RUNGS'})\nEach dead id fails its LLM chain rung until replaced.`,
				{ signature: `llm:free-model-audit:${l.lane}` },
			);
		} else if (l.status === 'unknown') {
			console.warn(`[free-model-audit] ${l.lane} model list unreachable; skipping liveness verdict this run`);
		}
	}

	const releases = await watchNvidiaReleases({ base: NIM_BASE, key: env.NVIDIA_API_KEY || null });
	if (releases.status === 'unknown') {
		console.warn('[free-model-audit] NIM catalog unreachable; skipping the release watch this run');
	}

	return json(res, 200, {
		checked: result.checked,
		live: result.live,
		dead,
		status: result.status,
		lanes,
		nimReleases: {
			status: releases.status,
			added: releases.added,
			nvidiaAdded: releases.nvidiaAdded,
			evalsQueued: 'evals' in releases ? releases.evals.queued : [],
		},
	});
});
