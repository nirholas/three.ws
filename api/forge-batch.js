/**
 * Forge batch: queue up to MAX_ITEMS /api/forge generations as one group that
 * runs ONE item at a time, so a batch never crowds other people off the shared
 * GPU and never spends past the person's own allowance.
 *
 *   POST /api/forge-batch                      { items: [ <an /api/forge POST body>, ... ] }
 *   GET  /api/forge-batch?batch=<id>           poll (and advance) one batch
 *   GET  /api/forge-batch?latest=1             the caller's most recent batch (resume after closing the page),
 *                                              or { batch_id: null } when there is none
 *   POST /api/forge-batch?batch=<id>&action=cancel[&item=<n>]   cancel what has not started
 *   POST /api/forge-batch?batch=<id>&action=retry&item=<n>      run a failed item again
 *
 * Every answer is the same batch view:
 *   { batch_id, status, max_active, summary, items: [{ index, label, status, ... }] }
 * Item status: pending (not started), waiting (the image step stated a wait;
 * retry_at says when it is tried again), queued / running (on the GPU), done,
 * failed (error, message, retryable), cancelled. Batch status: queued,
 * running, waiting, done, partial (some made, some not), failed, cancelled.
 *
 * Scene kits (/forge/kit, docs/scene-kit.md) ride the same queue as a batch of
 * kind 'kit': POST { kit: { idea, style, objects: [{ name, size_m }] }, items }
 * with one object per item, up to MAX_KIT_ITEMS. A kit is background work, so
 * it yields the reference-image rung to every visitor:
 *
 *   - Before each kit item is submitted the runner reads the reference line
 *     (api/_lib/forge-line.js). While anyone is waiting, or a provider's stated
 *     wait has not passed, the item stays `waiting` and nothing is submitted.
 *   - The item is sent with `x-forge-background: kit`, so /api/forge applies the
 *     same rule at its own gate (a racing visitor wins) and the kit never takes
 *     a place in the line.
 *   - A yield is not a refusal: it never counts toward MAX_REFUSALS, so a kit
 *     on a busy day waits instead of failing. The person can cancel it.
 *   - GET ?latest=1&kind=kit resumes the person's latest kit after a reload.
 *
 * Each item is a full, independent /api/forge submission (api/forge.js),
 * called over HTTP against this deployment's own origin with the caller's own
 * credential, so every gate, lane rule, allowance charge and cache that
 * /api/forge applies holds per item unchanged. This endpoint adds only the
 * queue around it:
 *
 *   - One at a time. The next item is submitted only when the previous one has
 *     finished. A holder tier or comp raises how many batches a person may open
 *     per hour, never how many of their jobs sit on the GPU at once.
 *   - One open batch per person, so two tabs cannot double the share.
 *   - Allowance. When /api/forge answers that the person's generation allowance
 *     is used up (or that the next one would cost money), the item and every
 *     item not yet started are marked allowance_reached and never submitted.
 *     A batch never pays for anything.
 *   - Throttles. When the image step states a wait (the reference line, a busy
 *     provider, a full Forge), the item waits that long and is tried again; the
 *     items behind it wait too. An item that keeps being refused without a place
 *     in line gives up after MAX_REFUSALS tries and the batch moves on.
 *   - Independence. A failed item never cancels the others. Each keeps its own
 *     status, message and retry.
 *
 * The queue advances when the batch is polled (the page polls it; coming back
 * to the page resumes it through ?latest=1). Nobody's batch keeps the GPU busy
 * after they have gone: the item already submitted finishes and is kept, the
 * rest wait for the person to return. Group state lives in Redis (fr:batch:)
 * for BATCH_TTL_S. Without Redis there is nowhere to keep the queue, so a batch
 * is refused with an honest 503 (single generations are unaffected); it never
 * degrades to firing every item at once.
 */

import { randomUUID } from 'node:crypto';
import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { getRedis } from './_lib/redis.js';
import { selfOrigin } from './_lib/self-origin.js';
import { TIERS, verifyTierPass } from './_lib/three-tier.js';
import { resolveCompAccess, COMP_TIER } from './_lib/comp-access.js';
import { requireCreator, resolveCreator, forwardCreatorAuth } from './_lib/creator-account.js';
import { screenText } from './_lib/content-safety.js';
import { REFERENCE_LINE, lineSnapshot } from './_lib/forge-line.js';

const PREFIX = 'fr:batch:';
const BATCH_TTL_S = 24 * 3600;
const LOCK_TTL_S = 120;
const LOCK_WAIT_MS = 3000;
const LOCK_STEP_MS = 200;
export const MAX_ITEMS = 8;
// Objects in one scene kit. A kit is one scene, so it may hold more than a
// batch; it still runs one object at a time and yields to every visitor.
export const MAX_KIT_ITEMS = 12;
const KIT_IDEA_MAX = 300;
const KIT_STYLE_MAX = 240;
const KIT_NAME_MAX = 60;
// Items of one batch on the GPU at the same time. One, whatever the tier: the
// main lane is a single GPU shared with everyone else.
export const MAX_ACTIVE = 1;
// Refusals without a place in line (busy provider, Forge unavailable) before an
// item gives up and the batch moves on.
export const MAX_REFUSALS = 5;
// Turns waited with a real place in the reference line before giving up.
const MAX_LINE_WAITS = 40;
const DEFAULT_WAIT_S = 30;
const MAX_WAIT_S = 30 * 60;
const SUBMIT_TIMEOUT_MS = 90_000;
const POLL_TIMEOUT_MS = 15_000;
const PROMPT_MIN = 3;
const PROMPT_MAX = 1000;

// /api/forge refusals that mean "this person's own allowance is used up", or
// that the next model would cost money. Nothing more is submitted after one.
const ALLOWANCE_LIMITS = new Set(['generation_hourly', 'generation_daily']);
const ALLOWANCE_ERRORS = new Set(['daily_limit_reached', 'insufficient_credits', 'payment_required']);

const STARTED = new Set(['queued', 'running']);
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

const keyBatch = (id) => `${PREFIX}${id}`;
const keyLock = (id) => `${PREFIX}lock:${id}`;
const keyOpen = (owner) => `${PREFIX}${owner}:open`;
const keyLatest = (owner) => `${PREFIX}${owner}:latest`;
const keyLatestKit = (owner) => `${PREFIX}${owner}:latest-kit`;

// ── caller ───────────────────────────────────────────────────

function ownerKey(who, req) {
	return who.user ? `user:${who.user.id}` : `platform:${clientIp(req)}`;
}

// The $THREE holder tier (verified pass) or a comped account lifts how many
// batches a person may open per hour. Same resolution as forge.js's private
// freeLaneMultiplier, re-implemented from the same primitives.
async function rateMultiplier(req, body) {
	const token = req.headers?.['x-three-tier-pass'] || body?.tier_pass || null;
	let multiplier = 1;
	if (token) {
		const payload = verifyTierPass(token);
		const tier = payload ? TIERS.find((t) => t.level === payload.level) : null;
		multiplier = tier?.rateMultiplier || 1;
	}
	if (multiplier <= 1) {
		const { comped } = await resolveCompAccess(req);
		if (comped) multiplier = COMP_TIER.rateMultiplier || 1;
	}
	return multiplier;
}

// The caller's credential, network and client id ride on every self-call so
// /api/forge gates, charges and attributes each item to the same person. Built
// per request and never stored. Never the internal seed header: a batch is
// never platform-funded. A kit item also says it is background work, which can
// only make it wait longer (api/forge.js isBackgroundRequest).
function forwardHeaders(req, record = null) {
	return {
		'content-type': 'application/json',
		...(record?.kind === 'kit' ? { 'x-forge-background': 'kit' } : {}),
		'x-forwarded-for': clientIp(req),
		...forwardCreatorAuth(req),
		...(req.headers['x-three-tier-pass'] ? { 'x-three-tier-pass': req.headers['x-three-tier-pass'] } : {}),
		...(req.headers['x-forge-client'] ? { 'x-forge-client': req.headers['x-forge-client'] } : {}),
	};
}

// ── validation ───────────────────────────────────────────────

function itemImages(item) {
	if (Array.isArray(item.image_urls)) return item.image_urls.filter((u) => typeof u === 'string' && u.trim());
	return typeof item.image_url === 'string' && item.image_url.trim() ? [item.image_url.trim()] : [];
}

function itemPrompt(item) {
	return typeof item.prompt === 'string' ? item.prompt.trim() : '';
}

const normalize = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

function itemLabel(item) {
	const prompt = itemPrompt(item);
	if (prompt) return prompt.length > 80 ? `${prompt.slice(0, 79)}…` : prompt;
	const images = itemImages(item);
	if (!images.length) return '';
	const tail = images[0].split('?')[0].split('/').pop() || 'photo';
	return images.length > 1 ? `${images.length} photos (${tail})` : `Photo: ${tail}`;
}

// The checks that need no network, per item, in the same terms /api/forge uses
// (a prompt of 3-1000 characters, or a photo with an optional prompt).
export function localIssues(rawItems) {
	const seen = new Map();
	return rawItems.map((item, index) => {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			return { index, issues: [{ code: 'invalid_item', message: 'Each item must be an object shaped like an /api/forge request.' }] };
		}
		const prompt = itemPrompt(item);
		const images = itemImages(item);
		const issues = [];
		if (!images.length) {
			if (!prompt) issues.push({ code: 'empty', message: 'This line is empty. Describe one subject or remove the line.' });
			else if (prompt.length < PROMPT_MIN) issues.push({ code: 'too_short', message: `Describe the subject in at least ${PROMPT_MIN} characters.` });
		}
		if (prompt.length > PROMPT_MAX) {
			issues.push({ code: 'too_long', message: `Keep it to ${PROMPT_MAX} characters (this one is ${prompt.length}).` });
		}
		if (!issues.length) {
			const key = `${normalize(prompt)}|${images.join('|')}`;
			if (seen.has(key)) {
				issues.push({ code: 'duplicate', message: `Same as item ${seen.get(key) + 1}. Remove one of them.` });
			} else {
				seen.set(key, index);
			}
		}
		return { index, label: itemLabel(item), issues };
	});
}

const cleanLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// A kit's own fields: the idea, the shared style line and one { name, size_m }
// per item. Returns { kit } or { error } (a message for the person).
export function readKit(raw, itemCount) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'kit must be an object with idea, style and objects.' };
	const idea = cleanLine(raw.idea, KIT_IDEA_MAX);
	const style = cleanLine(raw.style, KIT_STYLE_MAX);
	if (idea.length < 3) return { error: 'Describe the scene idea in at least 3 characters.' };
	if (!Array.isArray(raw.objects) || raw.objects.length !== itemCount) {
		return { error: 'kit.objects must hold one { name, size_m } per item.' };
	}
	const objects = [];
	for (const [i, o] of raw.objects.entries()) {
		const name = cleanLine(o?.name, KIT_NAME_MAX);
		const size = Number(o?.size_m);
		if (name.length < 2) return { error: `Object ${i + 1} needs a name.` };
		if (!Number.isFinite(size) || size < 0.02 || size > 30) {
			return { error: `Object ${i + 1} needs a size between 0.02 and 30 meters.` };
		}
		objects.push({ name, size_m: Math.round(size * 1000) / 1000 });
	}
	return { kit: { idea, style, objects } };
}

// The text screen (NemoGuard, the same check publishing uses) over every prompt
// that passed the local checks. A classifier that is not configured or fails is
// not a verdict: /api/forge keeps its own gates for every item.
async function screenPrompts(rawItems, checked) {
	await Promise.all(
		checked.map(async (row) => {
			if (row.issues.length) return;
			const prompt = itemPrompt(rawItems[row.index]);
			if (!prompt) return;
			const verdict = await screenText(prompt).catch(() => null);
			if (verdict?.flagged) {
				row.issues.push({
					code: 'content_blocked',
					message: 'This description was flagged by the content check. Rephrase it or remove the line.',
					...(verdict.categories?.length ? { categories: verdict.categories } : {}),
				});
			}
		}),
	);
	return checked;
}

// ── store ────────────────────────────────────────────────────

async function readJsonKey(r, key) {
	const raw = await r.get(key);
	if (raw == null) return null;
	return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

async function loadBatch(r, id) {
	try {
		return await readJsonKey(r, keyBatch(id));
	} catch {
		return null;
	}
}

async function saveBatch(r, record) {
	record.updated_at = Date.now();
	await r.set(keyBatch(record.batch_id), JSON.stringify(record), { ex: BATCH_TTL_S });
}

async function takeLock(r, key, token, waitMs) {
	const deadline = Date.now() + waitMs;
	for (;;) {
		if ((await r.set(key, token, { nx: true, ex: LOCK_TTL_S })) === 'OK') return true;
		if (Date.now() + LOCK_STEP_MS > deadline) return false;
		await new Promise((resolve) => setTimeout(resolve, LOCK_STEP_MS));
	}
}

async function releaseLock(r, key, token) {
	try {
		if ((await r.get(key)) === token) await r.del(key);
	} catch {
		/* the lock expires on its own after LOCK_TTL_S */
	}
}

// Claim the person's single open-batch slot. A slot naming a batch that has
// finished or expired is stale and is taken over.
async function claimOpenSlot(r, owner, batchId) {
	const key = keyOpen(owner);
	if ((await r.set(key, batchId, { nx: true, ex: BATCH_TTL_S })) === 'OK') return { ok: true };
	const holder = await r.get(key);
	if (holder === batchId) return { ok: true };
	const other = holder ? await loadBatch(r, holder) : null;
	if (other && !batchFinished(other.items)) return { ok: false, batchId: holder };
	await r.set(key, batchId, { ex: BATCH_TTL_S });
	return { ok: true };
}

async function freeOpenSlot(r, owner, batchId) {
	const key = keyOpen(owner);
	if ((await r.get(key)) === batchId) await r.del(key);
}

// ── scheduling ───────────────────────────────────────────────

const batchFinished = (items) => items.every((i) => TERMINAL.has(i.status));

function failItem(item, error, message, retryable, now) {
	Object.assign(item, { status: 'failed', ok: false, error, message, retryable, finished_at: now });
	delete item.retry_at;
	delete item.line;
}

function waitSeconds(data, res) {
	const stated = Number(data?.retry_after ?? data?.check_again_seconds ?? res?.headers?.get?.('retry-after'));
	return Math.min(MAX_WAIT_S, Number.isFinite(stated) && stated > 0 ? Math.ceil(stated) : DEFAULT_WAIT_S);
}

// What one /api/forge submit answer means for the batch.
export function classifySubmit(status, data, { background = false } = {}) {
	if (status >= 200 && status < 300) return 'accepted';
	const error = data?.error || '';
	if (status === 409 && error === 'idempotency_in_progress') return 'collect';
	// Background work told to wait: the reference line is busy (forge_yielding),
	// or the image provider stated a wait for this very request.
	if (background && (error === 'forge_yielding' || (status === 429 && data?.limit === 'provider_busy'))) return 'yield';
	if (ALLOWANCE_ERRORS.has(error) || ALLOWANCE_LIMITS.has(data?.limit) || status === 402) return 'allowance';
	if (status === 429) return data?.queued ? 'line' : 'refused';
	if (status === 503 && (data?.retry_after != null || error === 'forge_full')) return data?.queued ? 'line' : 'refused';
	return 'failed';
}

// One item is one generation however often it is sent. Its submit key rides on
// every /api/forge submit for it (api/_lib/forge-idempotency.js): a resend after
// a timed-out submit (the first may still be starting a job), after a stated
// wait, or from a poll that overlaps another collects the job /api/forge
// already started instead of starting and charging a second. retryItem drops
// the key only when the item had a job that failed, so that retry is new work.
function submitKey(item) {
	if (!item.submit_key) item.submit_key = `batch-item.${randomUUID()}`;
	return item.submit_key;
}

async function submitItem(base, headers, item, now, { background = false } = {}) {
	item.attempts = (item.attempts || 0) + 1;
	item.started_at = now;
	let res;
	try {
		res = await fetch(`${base}/api/forge`, {
			method: 'POST',
			headers: { ...headers, 'idempotency-key': submitKey(item) },
			body: JSON.stringify(item.body),
			signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
		});
	} catch (err) {
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		failItem(
			item,
			timedOut ? 'timeout' : 'provider_error',
			timedOut ? 'The 3D generator took too long to accept this item. Retry it.' : 'The 3D generator could not be reached. Retry it.',
			true,
			now,
		);
		return 'failed';
	}
	const data = await res.json().catch(() => ({}));
	const kind = classifySubmit(res.status, data, { background });

	// An earlier send of this same item is still starting its job: collect it
	// shortly. Not a refusal (no counter moves) and bounded by the claim's own
	// lifetime on the server.
	if (kind === 'collect') {
		item.attempts -= 1;
		const wait = Math.min(MAX_WAIT_S, Math.max(1, Math.ceil(Number(data.retry_after) || 2)));
		Object.assign(item, {
			status: 'waiting',
			retry_at: new Date(now + wait * 1000).toISOString(),
			message: 'This item is still being started. Collecting it in a moment.',
		});
		delete item.line;
		return 'waiting';
	}

	if (kind === 'yield') {
		item.attempts -= 1;
		yieldItem(item, now, waitSeconds(data, res), data.message);
		return 'waiting';
	}

	if (kind === 'accepted') {
		const status = data.status === 'done' || (!data.job_id && data.glb_url) ? 'done' : 'queued';
		Object.assign(item, {
			ok: true,
			status,
			job_id: data.job_id ?? null,
			creation_id: data.creation_id ?? null,
			glb_url: data.glb_url ?? null,
			path: data.path ?? null,
			tier: data.tier ?? null,
			backend: data.backend ?? null,
		});
		delete item.error;
		delete item.message;
		delete item.retryable;
		delete item.retry_at;
		delete item.line;
		if (status === 'done') item.finished_at = now;
		return status === 'done' ? 'done' : 'started';
	}

	if (kind === 'allowance') {
		failItem(item, 'allowance_reached', allowanceMessage(data), true, now);
		return 'allowance';
	}

	if (kind === 'line' || kind === 'refused') {
		const counter = kind === 'line' ? 'line_waits' : 'refusals';
		item[counter] = (item[counter] || 0) + 1;
		const cap = kind === 'line' ? MAX_LINE_WAITS : MAX_REFUSALS;
		if (item[counter] >= cap) {
			failItem(
				item,
				data.error === 'rate_limited' || data.error === 'forge_queued' ? 'provider_busy' : data.error || 'provider_busy',
				`${data.message || 'The 3D generator kept turning this item away.'} Gave up after ${item[counter]} tries; retry it later.`,
				true,
				now,
			);
			return 'failed';
		}
		const wait = waitSeconds(data, res);
		Object.assign(item, {
			status: 'waiting',
			retry_at: new Date(now + wait * 1000).toISOString(),
			message: data.message || `The image step is busy. Trying again in ${wait}s.`,
		});
		if (kind === 'line' && data.position != null) {
			item.line = { position: data.position, ahead: data.ahead ?? null, eta_seconds: data.eta_seconds ?? null };
		} else {
			delete item.line;
		}
		return 'waiting';
	}

	failItem(
		item,
		data.error || 'generation_failed',
		data.message || `The 3D generator answered ${res.status} for this item.`,
		res.status >= 500 || res.status === 408,
		now,
	);
	return 'failed';
}

const YIELD_MESSAGE = 'Visitors are waiting for the image step, so this kit is paused to let them go first.';

// A kit item steps aside for visitors. Not a refusal: no counter moves.
function yieldItem(item, now, seconds, message) {
	item.yields = (item.yields || 0) + 1;
	const wait = Math.min(MAX_WAIT_S, Math.max(15, Math.ceil(seconds)));
	Object.assign(item, {
		status: 'waiting',
		yielding: true,
		retry_at: new Date(now + wait * 1000).toISOString(),
		message: message || YIELD_MESSAGE,
	});
	delete item.line;
}

// The kit's own gate, read before anything is submitted: is anyone in line for
// the reference rung, or has a provider's stated wait not passed?
async function kitMustYield(item, now, snapshot = lineSnapshot) {
	const snap = await snapshot(REFERENCE_LINE, { now }).catch(() => null);
	if (!snap?.active) return false;
	const seconds = Math.max(15, Math.ceil(Math.max(0, snap.saturatedUntil - now) / 1000));
	const ahead = snap.depth > 0 ? ` ${snap.depth} ${snap.depth === 1 ? 'person is' : 'people are'} in line now.` : '';
	yieldItem(item, now, seconds, `${YIELD_MESSAGE}${ahead}`);
	return true;
}

function allowanceMessage(data) {
	const when = data?.reset_at
		? ` It resets at ${new Date(data.reset_at).toUTCString()}.`
		: data?.retry_after
			? ` It frees up in about ${Math.max(1, Math.round(Number(data.retry_after) / 60))} min.`
			: '';
	return `Your generation allowance is used up, so this item was not started.${when} Retry it then.`;
}

function normalizeJobStatus(status) {
	if (status === 'done' || status === 'failed') return status;
	if (status === 'error' || status === 'cancelled') return 'failed';
	return status === 'queued' || status === 'pending' ? 'queued' : 'running';
}

async function pollActive(base, headers, item, now) {
	let res;
	try {
		res = await fetch(`${base}/api/forge?job=${encodeURIComponent(item.job_id)}`, {
			headers,
			signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
		});
	} catch {
		return; // transient: keep the last known status, the next poll asks again
	}
	const data = await res.json().catch(() => null);
	if (res.status === 404 || res.status === 400) {
		failItem(item, 'job_lost', data?.message || 'The job for this item can no longer be found. Retry it.', true, now);
		return;
	}
	if (!res.ok || !data) return;
	const status = normalizeJobStatus(data.status);
	item.status = status;
	if (data.glb_url) item.glb_url = data.glb_url;
	if (data.creation_id) item.creation_id = data.creation_id;
	if (status === 'done') item.finished_at = now;
	if (status === 'failed') failItem(item, 'generation_failed', data.error || data.message || 'This model failed to generate.', true, now);
}

// Move the batch forward as far as it can go right now: refresh the item on
// the GPU, then start the next item in order once nothing of this batch is
// running and no stated wait is still pending.
async function advance(base, headers, record) {
	const now = Date.now();
	for (const item of record.items) {
		if (STARTED.has(item.status) && item.job_id) await pollActive(base, headers, item, now);
	}
	// At most one submission per request. A cached or refused item answers at
	// once but still costs a full /api/forge round trip; chaining them here would
	// let one request outlive LOCK_TTL_S, and a concurrent poll could then take
	// the lock and submit alongside it. The next poll submits the next item.
	const active = record.items.filter((i) => STARTED.has(i.status)).length;
	if (active >= MAX_ACTIVE) return;
	const next = record.items.find((i) => i.status === 'pending' || i.status === 'waiting');
	if (!next) return;
	if (next.status === 'waiting' && Date.parse(next.retry_at) > now) return;
	const background = record.kind === 'kit';
	if (background && (await kitMustYield(next, now))) return;
	if (next.yielding) delete next.yielding;
	const outcome = await submitItem(base, headers, next, now, { background });
	if (outcome === 'allowance') {
		for (const rest of record.items) {
			if (rest.status === 'pending' || rest.status === 'waiting') {
				failItem(rest, 'allowance_reached', next.message, true, now);
			}
		}
	}
}

// ── view ─────────────────────────────────────────────────────

function summarize(items) {
	const count = (s) => items.filter((i) => i.status === s).length;
	return {
		total: items.length,
		done: count('done'),
		failed: count('failed'),
		cancelled: count('cancelled'),
		pending: count('pending'),
		waiting: count('waiting'),
		active: items.filter((i) => STARTED.has(i.status)).length,
	};
}

export function batchStatus(items) {
	const s = summarize(items);
	if (batchFinished(items)) {
		if (s.done === s.total) return 'done';
		if (s.done > 0) return 'partial';
		return s.cancelled === s.total ? 'cancelled' : 'failed';
	}
	if (s.active) return 'running';
	if (s.waiting) return 'waiting';
	return 'queued';
}

// The forwarded request body and the throttle bookkeeping stay server-side.
const INTERNAL_ITEM_FIELDS = new Set(['body', 'refusals', 'line_waits', 'yields', 'submit_key']);
function publicItem(item) {
	return Object.fromEntries(Object.entries(item).filter(([k]) => !INTERNAL_ITEM_FIELDS.has(k)));
}

function view(record) {
	const items = record.items.map(publicItem);
	return {
		batch_id: record.batch_id,
		kind: record.kind || 'batch',
		...(record.kit ? { kit: { idea: record.kit.idea, style: record.kit.style } } : {}),
		created_at: new Date(record.created_at).toISOString(),
		status: batchStatus(record.items),
		max_active: MAX_ACTIVE,
		summary: summarize(record.items),
		items,
	};
}

// ── handlers ─────────────────────────────────────────────────

function noQueue(res) {
	res.setHeader('retry-after', '60');
	return json(res, 503, {
		error: 'batch_unavailable',
		message: 'The batch queue is unavailable right now, so nothing was started. Generate one model at a time, or try the batch again in a minute.',
		retry_after: 60,
	});
}

async function startBatch(req, res, who) {
	const body = await readJson(req, 64_000).catch(() => null);
	const rawItems = Array.isArray(body?.items) ? body.items : null;
	if (!rawItems || !rawItems.length) {
		return json(res, 400, {
			error: 'missing_items',
			message: `Pass items: an array of 1..${MAX_ITEMS} /api/forge request bodies.`,
		});
	}
	const isKit = body?.kit != null;
	const maxItems = isKit ? MAX_KIT_ITEMS : MAX_ITEMS;
	if (rawItems.length > maxItems) {
		return json(res, 400, {
			error: 'too_many_items',
			message: isKit
				? `A scene kit holds at most ${MAX_KIT_ITEMS} objects. Remove some, or make a second kit when this one is done.`
				: `A batch holds at most ${MAX_ITEMS} items; split it into more than one batch.`,
			max_items: maxItems,
		});
	}
	const kitRead = isKit ? readKit(body.kit, rawItems.length) : null;
	if (kitRead?.error) return json(res, 400, { error: 'invalid_kit', message: kitRead.error });

	const checked = localIssues(rawItems);
	const multiplier = await rateMultiplier(req, body);
	const owner = ownerKey(who, req);
	const rl = await limits.forgeBatchSubmit(owner, multiplier);
	if (!rl.success) return rateLimited(res, rl, 'You have started a lot of batches this hour. Try again later.');

	await screenPrompts(rawItems, checked);
	if (checked.some((row) => row.issues.length)) {
		return json(res, 400, {
			error: 'invalid_items',
			message: 'Some lines need fixing before the batch can start. Nothing was started.',
			items: checked,
		});
	}

	const r = getRedis();
	if (!r) return noQueue(res);

	const batchId = randomUUID();
	let lockToken = null;
	try {
		const slot = await claimOpenSlot(r, owner, batchId);
		if (!slot.ok) {
			return json(res, 409, {
				error: 'batch_in_progress',
				batch_id: slot.batchId,
				message: isKit
					? 'You already have a kit or batch running. Let it finish or cancel it, then start this kit.'
					: 'You already have a batch running. Let it finish or cancel what has not started, then start another.',
			});
		}
		const kit = kitRead?.kit || null;
		const record = {
			batch_id: batchId,
			owner,
			created_at: Date.now(),
			...(kit ? { kind: 'kit', kit: { idea: kit.idea, style: kit.style } } : {}),
			items: rawItems.map((item, index) => ({
				index,
				prompt: itemPrompt(item) || null,
				label: kit ? kit.objects[index].name : checked[index].label,
				...(kit ? { name: kit.objects[index].name, size_m: kit.objects[index].size_m } : {}),
				status: 'pending',
				body: item,
			})),
		};
		lockToken = randomUUID();
		await takeLock(r, keyLock(batchId), lockToken, 0);
		await saveBatch(r, record);
		await r.set(kit ? keyLatestKit(owner) : keyLatest(owner), batchId, { ex: BATCH_TTL_S });
		await advance(selfOrigin(req), forwardHeaders(req, record), record);
		await saveBatch(r, record);
		if (batchFinished(record.items)) await freeOpenSlot(r, owner, batchId);
		return json(res, 200, view(record));
	} catch (err) {
		console.error(`[forge-batch] queue store failed: ${err?.message || err}`);
		return noQueue(res);
	} finally {
		if (lockToken) await releaseLock(r, keyLock(batchId), lockToken);
	}
}

function notFound(res) {
	return json(res, 404, {
		error: 'batch_not_found',
		message: 'This batch is unknown or has expired. Your finished models are still in your creations.',
	});
}

// Load the caller's own batch under its lock, let `fn` change it, store it.
async function withBatch(req, res, who, batchId, fn, { waitMs = LOCK_WAIT_MS, readOnlyWhenBusy = false } = {}) {
	const r = getRedis();
	if (!r) return noQueue(res);
	const owner = ownerKey(who, req);
	const record = await loadBatch(r, batchId);
	if (!record || record.owner !== owner) return notFound(res);

	const token = randomUUID();
	if (!(await takeLock(r, keyLock(batchId), token, waitMs))) {
		if (readOnlyWhenBusy) return json(res, 200, view(record));
		res.setHeader('retry-after', '2');
		return json(res, 409, {
			error: 'batch_busy',
			message: 'An item of this batch is starting right now. Try again in a moment.',
			retry_after: 2,
		});
	}
	try {
		const fresh = (await loadBatch(r, batchId)) || record;
		const refusal = await fn(fresh, r, owner);
		if (refusal) {
			if (refusal.headers) for (const [k, v] of Object.entries(refusal.headers)) res.setHeader(k, v);
			return json(res, refusal.status, refusal.body);
		}
		await saveBatch(r, fresh);
		if (batchFinished(fresh.items)) await freeOpenSlot(r, owner, batchId);
		return json(res, 200, view(fresh));
	} finally {
		await releaseLock(r, keyLock(batchId), token);
	}
}

async function pollBatch(req, res, who, batchId) {
	const rl = await limits.forgeBatchStatus(ownerKey(who, req));
	if (!rl.success) return rateLimited(res, rl);
	// Another poll already holds the lock and is moving the batch forward: answer
	// with the stored state instead of waiting on it.
	return withBatch(
		req,
		res,
		who,
		batchId,
		async (record) => {
			if (!batchFinished(record.items)) await advance(selfOrigin(req), forwardHeaders(req, record), record);
		},
		{ waitMs: 0, readOnlyWhenBusy: true },
	);
}

// The scene kit's delivery (api/scene-kit.js) reads a kit the caller owns,
// in the same public shape a poll returns. Null when it is not theirs or gone.
export async function loadOwnedBatch(req, who, batchId) {
	const r = getRedis();
	if (!r) return { queue: false, batch: null };
	const record = await loadBatch(r, batchId);
	if (!record || record.owner !== ownerKey(who, req)) return { queue: true, batch: null };
	return { queue: true, batch: view(record) };
}

// The page asks this on every load, signed in or not, so "nothing to resume"
// is a plain answer rather than a 404 or 401 the browser reports as an error.
const NOTHING_TO_RESUME = 'No batch in the last 24 hours.';
const NO_KIT_TO_RESUME = 'No scene kit in the last 24 hours.';

async function latestBatch(req, res, kind) {
	const kitOnly = kind === 'kit';
	const nothing = kitOnly ? NO_KIT_TO_RESUME : NOTHING_TO_RESUME;
	const found = await resolveCreator(req, res);
	const who = found.user || found.platform ? found : null;
	if (!who) return json(res, 200, { batch_id: null, signed_in: false, message: nothing });
	const r = getRedis();
	if (!r) return noQueue(res);
	const owner = ownerKey(who, req);
	const batchId = await r.get(kitOnly ? keyLatestKit(owner) : keyLatest(owner)).catch(() => null);
	if (!batchId) return json(res, 200, { batch_id: null, signed_in: true, message: nothing });
	return pollBatch(req, res, who, batchId);
}

// A refusal from inside withBatch: answered without storing the batch.
const refuse = (status, body) => ({ status, body });

function itemIndex(url, record) {
	const raw = url.searchParams.get('item');
	if (raw == null || raw === '') return null;
	const n = Number(raw);
	return Number.isInteger(n) && n >= 0 && n < record.items.length ? n : -1;
}

async function cancelItems(req, res, who, batchId, url) {
	return withBatch(req, res, who, batchId, async (record) => {
		const idx = itemIndex(url, record);
		if (idx === -1) return refuse(400, { error: 'invalid_item', message: 'No such item in this batch.' });
		const cancellable = (i) => i.status === 'pending' || i.status === 'waiting';
		const now = Date.now();
		const cancel = (i) => {
			Object.assign(i, { status: 'cancelled', finished_at: now });
			delete i.retry_at;
			delete i.yielding;
			delete i.line;
			delete i.message;
		};
		if (idx != null) {
			const item = record.items[idx];
			if (!cancellable(item)) {
				return refuse(409, {
					error: 'not_cancellable',
					message:
						STARTED.has(item.status)
							? 'This item is already on the GPU and will finish. Only items that have not started can be cancelled.'
							: `This item is already ${item.status}.`,
				});
			}
			cancel(item);
		} else {
			record.items.filter(cancellable).forEach(cancel);
		}
		return null;
	});
}

async function retryItem(req, res, who, batchId, url) {
	return withBatch(req, res, who, batchId, async (record, r, owner) => {
		const idx = itemIndex(url, record);
		if (idx == null || idx === -1) return refuse(400, { error: 'invalid_item', message: 'Pass &item=<n> to retry one item.' });
		const item = record.items[idx];
		if (item.status !== 'failed' || !item.retryable) {
			return refuse(409, {
				error: 'not_retryable',
				message:
					item.status === 'failed'
						? 'This item cannot succeed as it is. Fix the request and start a new batch.'
						: `This item is ${item.status}; only a failed item can be retried.`,
			});
		}
		const slot = await claimOpenSlot(r, owner, batchId);
		if (!slot.ok) {
			return refuse(409, {
				error: 'batch_in_progress',
				batch_id: slot.batchId,
				message: 'Another batch of yours is running. Retry this item when it has finished.',
			});
		}
		// A job that ran and failed is done with: the retry is a new generation
		// under a new key. With no job yet (a timed-out or refused submit) the
		// key stays, so a job the lost submit did start is collected, not doubled.
		if (item.job_id) delete item.submit_key;
		for (const k of ['error', 'message', 'retryable', 'retry_at', 'line', 'job_id', 'glb_url', 'finished_at', 'refusals', 'line_waits']) {
			delete item[k];
		}
		Object.assign(item, { status: 'pending', ok: true });
		await advance(selfOrigin(req), forwardHeaders(req, record), record);
		return null;
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const url = new URL(req.url, 'http://localhost');
	if (req.method === 'GET' && url.searchParams.get('latest')) return latestBatch(req, res, url.searchParams.get('kind'));

	const who = await requireCreator(req, res, { action: 'make 3D models' });
	if (!who) return;

	const batchId = (url.searchParams.get('batch') || '').trim();
	const action = (url.searchParams.get('action') || '').trim();

	if (req.method === 'POST') {
		if (!action) return startBatch(req, res, who);
		if (!batchId) return json(res, 400, { error: 'missing_batch', message: 'Pass ?batch=<id> with an action.' });
		if (action === 'cancel') return cancelItems(req, res, who, batchId, url);
		if (action === 'retry') return retryItem(req, res, who, batchId, url);
		return json(res, 400, { error: 'invalid_action', message: 'action must be cancel or retry.' });
	}

	if (!batchId) {
		return json(res, 400, { error: 'missing_batch', message: 'Pass ?batch=<id> to poll a batch, or ?latest=1 for your most recent one.' });
	}
	return pollBatch(req, res, who, batchId);
});
