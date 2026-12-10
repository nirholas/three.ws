// @ts-check
// Platform subsystem health — the single gatherer that answers "is the platform
// actually healthy right now?" beyond "did the endpoint return 200".
//
// The uptime monitor (api/cron/uptime-check.js) probes public-surface
// REACHABILITY. That's necessary but not sufficient: a surface can answer 200
// while Redis is on memory-fallback, the x402 ring is half-armed, Helius is in
// quota cooldown, or world.three.ws is unprotected — every one of these was
// live in the 2026-07-03 production log export yet invisible to a reachability
// probe. This module reads the in-process degradation state each subsystem
// already tracks (cache circuit breaker, Helius breaker, ring invariants) plus a
// live DB ping, the world-health cron's parked outcome, and the sniper worker's
// bot_heartbeat row, and rolls them into one structured verdict.
//
// Consumed by:
//   - api/healthz.js         → `subsystems` block (live, per-request)
//   - api/status.js          → public status feed + /status page
//   - api/cron/uptime-check.js → rolling health snapshots + escalation digest
//
// Every check is defensive: a check that throws becomes `unknown`, never an
// exception into the caller. Reads are cheap (module-state gauges + one DB ping),
// so this is safe on a per-request path.
//
// Status vocabulary:
//   ok        — healthy.
//   degraded  — functional but running on a fallback / throttled path.
//   down      — not functional (a hard dependency is unreachable).
//   paused    — intentionally off (an operator switch), not a fault.
//   unknown   — no signal yet (a cron hasn't reported, a probe was skipped).
//   retired   - formally decommissioned on purpose (see world-retirement.js). Listed
//               so the history is visible, but never counted, rolled up or alerted.
//   held      - switched off on purpose: every feeding cron is held off by the cron
//               profile, or the subsystem is listed in HEALTH_SWITCHED_OFF. Carries
//               `heldStatus` (the reading it replaced); never counted or rolled up.
// Only `degraded` and `down` count against the overall roll-up; `paused`,
// `unknown` and `retired` are surfaced but neutral. `retired` is also left out of
// `counts`.

import { createHash } from 'node:crypto';
import { isWorkerWarm } from '../worker-warmth.js';
import { cacheHealth, cacheGet } from '../cache.js';
import { heliusHealth } from '../balances.js';
import { rpcLaneHealth } from '../solana/connection.js';
import { readRpcSpend, summarizeRpcSpend } from '../solana/rpc-spend.js';
import { rateLimiterHealth } from '../rate-limit.js';
import { checkRingInvariants } from '../x402/ring-allowlist.js';
import { gatherX402SettleHealth } from './x402-settle-health.js';
import { gatherForgeHealth } from './forge-health-sensor.js';
import { gatherDatabaseStorageHealth } from './database-storage-health.js';
import { gatherObjectStorageHealth } from './object-storage-health.js';
import { gatherIndexLagHealth } from './index-lag.js';
import { gatherHomeHealth } from './home-health.js';
import { gatherMentionBotHealth } from '../x-mention-health.js';
import { gatherMcpProbeHealth } from '../mcp-probe-health.js';
import { gatherXaiCreditHealth } from '../xai-credit-health.js';
import { describeSolvency } from '../sniper-solvency.js';
import { isWorldRetired, WORLD_RETIRED_DETAIL, WORLD_RETIRED_ON } from '../world-retirement.js';
import { treasuryWalletOrNull } from '../token/config.js';
import { guardianConfig } from '../granite-guardian.js';
import { alertChannels, alertChannelGaps, parseAlertRecipients } from '../alert-channels.js';
import { isCronEnabled } from '../cron-profile.js';

const DB_PING_TIMEOUT_MS = 2_500;
const DB_SLOW_MS = 1_000;
const WORLD_HEALTH_CACHE_KEY = 'world:health';
// A parked world-health outcome older than this is treated as stale/unknown
// rather than trusted — the 15-min cron should refresh it well within the window.
const WORLD_STALE_MS = 90 * 60 * 1000;
// The world-health cron's cache write is best-effort and per-instance when Redis
// is failing, so /healthz can miss a real outage. Its sendOpsAlert calls land in
// the durable ops_alerts table keyed by sha256(signature).slice(0,16) (see
// signatureOf in ../alerts.js). A row refreshed within two 15-min cron ticks
// plus slack means the world is down right now.
const WORLD_DOWN_SIGNATURES = ['world-health:status-http', 'world-health:status-unreachable'].map(
	(t) => createHash('sha256').update(t).digest('hex').slice(0, 16),
);
const WORLD_ALERT_FRESH_MS = 40 * 60 * 1000;

/**
 * Durable fallback for checkWorld(): the freshest world-down alert detail, or
 * null when none is recent or the database cannot be read.
 * @returns {Promise<string|null>}
 */
async function recentWorldDownAlert() {
	try {
		const { sql } = await import('../db.js');
		const rows = await sql`
			select detail, last_seen from ops_alerts
			where signature in (${WORLD_DOWN_SIGNATURES[0]}, ${WORLD_DOWN_SIGNATURES[1]})
			order by last_seen desc limit 1
		`;
		const row = rows?.[0];
		if (!row?.last_seen) return null;
		const age = Date.now() - new Date(row.last_seen).getTime();
		if (!(age <= WORLD_ALERT_FRESH_MS)) return null;
		return row.detail || 'world unreachable';
	} catch {
		return null;
	}
}
// Sniper worker heartbeat (bot_heartbeat, worker='agent-sniper'). It beats every
// ~30s; /api/sniper/status calls it dead past 90s. For paging we use a wider
// window so a deploy blip doesn't page, but a real death pages within two ticks.
// The 2026-07-03 outage (heartbeat frozen 36h, oracle scoring flat-lined, zero
// alerts) is exactly the failure this check exists to catch.
const SNIPER_FRESH_MS = 90_000;
const SNIPER_DOWN_MS = 10 * 60 * 1000;
// OKX marketplace chat bot (workers/okx-chat-bot, bot_heartbeat worker='okx-chat-bot').
// It beats every ~30s and carries its own verdict in meta. Its defining failure is
// SILENT: the wallet session expires, every XMTP client goes offline, and chat is
// simply never delivered until OKX's own 30-minute chat test flags the listing
// offline. A stale heartbeat means the host itself is gone; a fresh one carrying
// meta.health='down' means the host is alive and telling us a human is needed.
const OKX_BOT_FRESH_MS = 2 * 60 * 1000;
const OKX_BOT_DOWN_MS = 10 * 60 * 1000;

/**
 * One row of the health board. Every check returns at least name, label and
 * status; the rest depends on the check.
 *
 * @typedef {object} SubsystemCheck
 * @property {string} name
 * @property {string} label
 * @property {string} status
 * @property {string} [detail]
 * @property {string} [hint]
 * @property {string} [heldStatus] the unhealthy status a `held` record replaced
 * @property {boolean} [advisory] can degrade the roll-up but never take it down
 * @property {Record<string, any>} [metrics]
 * @property {Array<Record<string, any>>} [lanes]
 */

/** Statuses that pull the overall roll-up down, worst first. */
const UNHEALTHY = ['down', 'degraded'];

function worstOf(statuses) {
	if (statuses.includes('down')) return 'down';
	if (statuses.includes('degraded')) return 'degraded';
	return 'ok';
}

// Subsystems whose only feed is a set of crons. When the cron profile
// (api/_lib/cron-profile.js) holds every one of them off, a stale reading is the
// planned state, not an outage, so it is reported as `held` and left out of the
// roll-up the same way `retired` is.
const CRON_FED = Object.freeze({
	mcp_probe: ['mcp-probe'],
	agent_index: ['solana-attestations-crawl', 'erc8004-crawl'],
});

/**
 * Turn an unhealthy reading into `held` when every cron that feeds it is off.
 * Pure, exported for tests.
 * @param {SubsystemCheck} check  a subsystem record
 * @param {string[]} cronIds  the crons that keep it fresh
 * @param {Record<string, string|undefined>} [env]
 * @returns {SubsystemCheck}
 */
export function holdIfCronsOff(check, cronIds, env = process.env) {
	if (!check || !UNHEALTHY.includes(check.status)) return check;
	if (cronIds.some((id) => isCronEnabled(id, env))) return check;
	return {
		...check,
		status: 'held',
		heldStatus: check.status,
		detail: `held off by the cron profile (${cronIds.join(', ')} not running; CRON_PROFILE=all or CRON_EXTRA restores them). Last reading: ${check.detail}`,
	};
}

// Subsystems the owner switched off on purpose (HEALTH_SWITCHED_OFF, a comma
// list of subsystem names). The essentials-only cost plan turned services off by
// setting their Cloud Run ingress to internal or dropping them, which no probe can
// tell apart from an outage. A listed subsystem that reads unhealthy is reported
// `held`; one that reads healthy keeps its real status, so a stale entry never
// hides a working service. Remove the name to judge it normally again.

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {Set<string>}
 */
export function switchedOffSubsystems(env = process.env) {
	return new Set(
		String(env.HEALTH_SWITCHED_OFF || '')
			.split(',')
			.map((v) => v.trim().toLowerCase())
			.filter(Boolean),
	);
}

/**
 * Turn an unhealthy reading into `held` when the subsystem is switched off on
 * purpose. Pure, exported for tests.
 * @param {SubsystemCheck} check  a subsystem record
 * @param {Record<string, string|undefined>} [env]
 * @returns {SubsystemCheck}
 */
export function holdIfSwitchedOff(check, env = process.env) {
	if (!check || !UNHEALTHY.includes(check.status)) return check;
	if (!switchedOffSubsystems(env).has(check.name)) return check;
	return {
		...check,
		status: 'held',
		heldStatus: check.status,
		detail: `switched off on purpose (listed in HEALTH_SWITCHED_OFF; remove it there once the service is back). Last reading: ${check.detail}`,
	};
}

// ── Individual subsystem checks. Each returns a subsystem record and never
//    throws; a failure to determine state resolves to `unknown`. ──────────────

async function checkDatabase() {
	const base = { name: 'database', label: 'Database (Neon)' };
	try {
		const { sql } = await import('../db.js');
		const started = Date.now();
		await Promise.race([
			sql`SELECT 1`,
			new Promise((_, reject) =>
				setTimeout(() => reject(new Error('db ping exceeded deadline')), DB_PING_TIMEOUT_MS),
			),
		]);
		const ms = Date.now() - started;
		if (ms >= DB_SLOW_MS) {
			return { ...base, status: 'degraded', detail: `slow ping: ${ms}ms`, latencyMs: ms, hint: 'Neon compute may be saturated or cold — check the pooler and compute size.' };
		}
		return { ...base, status: 'ok', detail: `ping ${ms}ms`, latencyMs: ms };
	} catch (err) {
		return {
			...base,
			status: 'down',
			detail: err?.message || 'ping failed',
			hint: 'DATABASE_URL missing/rotated or Neon compute suspended. Audit writes and reads fail until restored.',
		};
	}
}

function checkCache() {
	const base = { name: 'cache', label: 'Cache (Upstash Redis)' };
	try {
		const h = cacheHealth();
		if (!h.configured) {
			return { ...base, status: 'ok', detail: 'in-memory (no Redis configured)', backend: h.backend };
		}
		if (h.degraded) {
			const why = h.circuitOpen
				? `circuit open, reopens in ${Math.round(h.circuitReopensInMs / 1000)}s`
				: 'SET writes suppressed';
			// An exhausted plan allowance and a slow store both read as "degraded",
			// but only one of them is fixable by a timeout knob. Name the real cause.
			const hint = h.quotaExhausted
				? 'Upstash has spent its plan-wide command allowance — commands are REJECTED, not slow. ' +
					'No timeout or region change helps; the counter resets on the plan boundary. ' +
					'Raise the Upstash plan or cut command volume. Reads serve from memory meanwhile.'
				: 'Upstash is timing out — use a same-region cache store or raise CACHE_REDIS_CMD_TIMEOUT_MS. Reads keep serving.';
			return {
				...base,
				status: 'degraded',
				detail: `${why}; serving from memory (${h.totalSetFailures} SET fails, ${h.totalCircuitOpens} opens since start)${h.quotaExhausted ? ' — plan command allowance exhausted' : ''}`,
				backend: h.backend,
				metrics: { totalSetFailures: h.totalSetFailures, totalCircuitOpens: h.totalCircuitOpens },
				quotaExhausted: h.quotaExhausted,
				hint,
			};
		}
		return { ...base, status: 'ok', detail: `upstash healthy`, backend: h.backend, metrics: { totalSetFailures: h.totalSetFailures, totalCircuitOpens: h.totalCircuitOpens } };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// The rate limiter guards every money-moving endpoint on the platform, yet it had
// no health surface: when its Redis went blind the only symptom was paid endpoints
// quietly failing closed. Report which backend is actually deciding right now.
function checkRateLimiter() {
	const base = { name: 'rate_limiter', label: 'Rate limiter (Upstash + Postgres fallback)' };
	try {
		const h = rateLimiterHealth();
		if (!h.configured) {
			if (h.durableFallback) {
				return { ...base, status: 'degraded', detail: 'no Redis; money/auth buckets counting in Postgres', backend: 'postgres', hint: 'Configure UPSTASH_REDIS_REST_URL/TOKEN for sliding-window precision.' };
			}
			// No backend at all. Outside production that is the ordinary dev posture
			// (the memory limiter, permissive by design). In production it means every
			// money bucket denies — a real outage.
			return h.enforcing
				? { ...base, status: 'down', detail: 'no Redis and no Postgres — money buckets fail closed', backend: 'none', hint: 'Set DATABASE_URL and/or UPSTASH_REDIS_REST_URL. Paid endpoints deny until then.' }
				: { ...base, status: 'ok', detail: 'in-memory (no Redis configured)', backend: 'memory' };
		}
		if (h.quotaExhausted) {
			return {
				...base,
				status: 'degraded',
				detail: `Upstash command allowance exhausted; ${h.durableFallback ? 'money/auth buckets counting in Postgres' : 'money buckets FAILING CLOSED'}`,
				backend: h.durableFallback ? 'postgres' : 'none',
				quotaExhausted: true,
				hint: 'Commands are rejected until the plan period rolls over. Raise the Upstash plan or cut command volume.',
			};
		}
		if (h.circuitOpen) {
			return {
				...base,
				status: 'degraded',
				detail: `redis circuit open, retries in ${Math.round(h.circuitReopensInMs / 1000)}s; ${h.durableFallback ? 'serving from Postgres' : 'money buckets failing closed'}`,
				backend: h.durableFallback ? 'postgres' : 'none',
				scriptIncompatible: h.scriptIncompatible,
				hint: h.scriptIncompatible
					? 'Redis script incompatibility (not transient): the backend rejects the @upstash/ratelimit Lua shebang. Pin @upstash/ratelimit below 2.1.0; see rate-limit.js.'
					: 'Transient Redis fault. The breaker probes on an escalating backoff and closes on the first success.',
			};
		}
		return { ...base, status: 'ok', detail: 'upstash healthy', backend: 'upstash' };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

function checkHelius() {
	const base = { name: 'helius', label: 'Helius RPC (balances)' };
	try {
		const h = heliusHealth();
		if (!h.configured) {
			return { ...base, status: 'ok', detail: 'public RPC (no Helius key)' };
		}
		if (h.degraded) {
			return {
				...base,
				status: 'degraded',
				detail: `quota cooldown ${Math.round(h.cooldownRemainingMs / 60_000)}min left; on public RPC (${h.quotaTripsSinceStart} trips since start)`,
				metrics: { quotaTripsSinceStart: h.quotaTripsSinceStart },
				hint: 'Helius plan quota exhausted — raise the plan/quota. Balances still serve from the public RPC.',
			};
		}
		return { ...base, status: 'ok', detail: 'premium RPC healthy', metrics: { quotaTripsSinceStart: h.quotaTripsSinceStart } };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// Every PAID Solana lane at once, not just Helius. On 2026-07-29 the Helius
// plan, QuickNode's daily cap and Alchemy's monthly cap were all exhausted
// simultaneously and nothing surfaced it: the only RPC sensor watched Helius
// through per-instance memory, so a fresh instance cheerfully reported "premium
// RPC healthy" while every premium lane was returning -32429 / -32003 / 429.
// Falling through to free public nodes keeps the platform up but throttled, and
// that is precisely the state an operator must be told about, because clearing
// it costs money and only the owner can spend it.
// Render a cooldown as a coarse "back in …". Whole hours past an hour, whole
// minutes below it: an exhausted quota recovers on a 6h window, and reporting it
// to the minute implies a precision the breaker does not have.
function backIn(ms) {
	if (ms >= 3_600_000) {
		// Round to whole minutes FIRST, then split. Splitting first and rounding the
		// remainder lets 59.7 minutes render as "5h60m", which is not a time.
		const totalMin = Math.round(ms / 60_000);
		const h = Math.floor(totalMin / 60);
		const m = totalMin % 60;
		return m ? `${h}h${m}m` : `${h}h`;
	}
	if (ms >= 60_000) return `${Math.round(ms / 60_000)}m`;
	return `${Math.max(1, Math.round(ms / 1000))}s`;
}

// A one-line census of what is parked and when it comes back, appended to the
// detail so it lands on /status and in healthz alike. Without it "1/3 paid lanes
// serving" reads as an unexplained outage during what is in fact a normal quota
// cooldown, and the next reader re-diagnoses "all lanes dead" from scratch. Cap
// the list so a wide chain cannot turn one status line into a paragraph.
const COOLING_LANES_SHOWN = 3;
function coolingCensus(lanes) {
	const cooling = lanes
		.filter((l) => l.cooling)
		.sort((a, b) => a.cooldownRemainingMs - b.cooldownRemainingMs);
	if (cooling.length === 0) return '';
	const shown = cooling
		.slice(0, COOLING_LANES_SHOWN)
		.map((l) => `${l.url.replace(/^https?:\/\//, '')} back in ${backIn(l.cooldownRemainingMs)}`);
	const rest = cooling.length - shown.length;
	return `; ${shown.join(', ')}${rest > 0 ? `, +${rest} more cooling` : ''}`;
}

function checkRpcLaneState() {
	const base = { name: 'rpc_lanes', label: 'Solana RPC lanes' };
	try {
		const h = rpcLaneHealth();
		const metrics = {
			paidTotal: h.paidTotal,
			paidCooling: h.paidCooling,
			total: h.total,
			cooling: h.cooling,
		};
		// Per-lane state, so healthz answers "which lane, and when is it back?"
		// without anyone having to re-probe the providers by hand. Masked to
		// scheme+host by rpcLaneHealth, so no API key leaves the process.
		const lanes = h.lanes.map((l) => ({
			url: l.url,
			paid: l.paid,
			cooling: l.cooling,
			recoversAt: l.recoversAt,
			recoversIn: l.cooling ? backIn(l.cooldownRemainingMs) : null,
			blockedMethods: l.blockedMethods.map((b) => b.method),
		}));
		const census = coolingCensus(h.lanes);
		if (h.paidTotal === 0) {
			return {
				...base,
				status: 'ok',
				detail: `${h.total} keyless lanes (no paid RPC configured)${census}`,
				metrics,
				lanes,
			};
		}
		if (h.allPaidCooling) {
			return {
				...base,
				status: 'degraded',
				detail: `all ${h.paidTotal} paid lanes exhausted; serving from ${h.total - h.cooling} free lanes${census}`,
				metrics,
				lanes,
				hint: 'Every paid Solana RPC plan is over quota at once. Calls still succeed on free public nodes but are throttled, which shows up as intermittent 5xx and slow settles. Each lane above carries its own recovery time, a quota cooldown clears itself, so check those before assuming an outage. Owner action if they are not clearing: top up or upgrade the RPC plans.',
			};
		}
		return {
			...base,
			status: 'ok',
			detail: `${h.paidTotal - h.paidCooling}/${h.paidTotal} paid lanes serving${census}`,
			metrics,
			lanes,
		};
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// How long healthz waits for the 24h call ledger before reporting the lanes
// without it. The ledger is a few dozen shared-cache reads; a slow cache must
// never hold the whole health board hostage.
const RPC_SPEND_HEALTH_TIMEOUT_MS = 1500;

/**
 * Lane state plus the last 24h of real provider calls (cache and coalesced
 * reads excluded): `calls_24h`, the top caller, and per-lane `calls_24h`. The
 * spend half is best-effort: if the ledger is unreadable or slow the check still
 * reports lane state, with `spend: 'unavailable'` in its metrics.
 */
async function checkRpcLanes() {
	/** @type {SubsystemCheck} */
	const state = checkRpcLaneState();
	if (state.status === 'unknown') return state;
	let summary = null;
	let timer;
	try {
		summary = await Promise.race([
			readRpcSpend({ hours: 24 }).then(({ rows }) => summarizeRpcSpend(rows, 5)),
			new Promise((resolve) => {
				timer = setTimeout(() => resolve(null), RPC_SPEND_HEALTH_TIMEOUT_MS);
			}),
		]);
	} catch {
		summary = null;
	} finally {
		clearTimeout(timer);
	}
	if (!summary) return { ...state, metrics: { ...state.metrics, spend: 'unavailable' } };
	const byLane = new Map(summary.byLane.map((l) => [l.lane, l.calls]));
	const laneHostOf = (url) => {
		try {
			return new URL(url).host;
		} catch {
			return url;
		}
	};
	const top = summary.topCaller;
	return {
		...state,
		detail: `${state.detail}; ${summary.calls} calls/24h${top ? `, top ${top.caller} (${top.calls})` : ''}`,
		metrics: {
			...state.metrics,
			calls_24h: summary.calls,
			saved_24h: summary.saved,
			top_caller: top ? top.caller : null,
			top_caller_calls_24h: top ? top.calls : 0,
		},
		lanes: (state.lanes || []).map((l) => ({ ...l, calls_24h: byLane.get(laneHostOf(l.url)) || 0 })),
	};
}

function checkRing() {
	const base = { name: 'x402_ring', label: 'x402 autonomous ring' };
	try {
		// An explicit operator pause is a chosen state, not a fault — report it as
		// `paused` so it's visible without dragging the platform to "degraded".
		// Two switches pause the loop: the long-standing X402_AUTONOMOUS_ENABLED=false
		// (api/cron/x402-autonomous-loop.js) and the dedicated X402_RING_PAUSED=true
		// tamper-quiet pause. Recognise either so the status word stays accurate
		// whichever an operator reaches for.
		if (process.env.X402_AUTONOMOUS_ENABLED === 'false' || process.env.X402_RING_PAUSED === 'true') {
			const via = process.env.X402_RING_PAUSED === 'true' ? 'X402_RING_PAUSED=true' : 'X402_AUTONOMOUS_ENABLED=false';
			return { ...base, status: 'paused', detail: `spend loop paused (${via})` };
		}
		const { ok, violations } = checkRingInvariants();
		if (ok) {
			return { ...base, status: 'ok', detail: 'armed; closed-loop guards satisfied' };
		}
		// Enabled but guards unsatisfied: the loop fails CLOSED (no spend) and this
		// is the half-armed config the log export surfaced. Degraded, not down —
		// nothing is broken, money simply isn't moving.
		return {
			...base,
			status: 'degraded',
			detail: `half-armed — guards unset: ${violations.map((v) => v.flag).join(', ')}`,
			hint: 'Set X402_AUTONOMOUS_ENABLED=false to pause cleanly, or finish the ring guard env to go live. See docs/ops/production-log-triage.md.',
		};
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

async function checkWorld() {
	const base = { name: 'world', label: 'world.three.ws (Hyperfy)' };
	try {
		// A retired surface short-circuits before the parked outcome and the alert
		// fallback, so stale rows from before retirement can never resurrect "down".
		if (await isWorldRetired()) {
			return { ...base, status: 'retired', detail: WORLD_RETIRED_DETAIL, retiredOn: WORLD_RETIRED_ON };
		}
		const parked = await cacheGet(WORLD_HEALTH_CACHE_KEY);
		if (!parked || typeof parked !== 'object') {
			const alert = await recentWorldDownAlert();
			if (alert) return { ...base, status: 'down', detail: alert };
			return { ...base, status: 'unknown', detail: 'no world-health report yet' };
		}
		const age = parked.checkedAt ? Date.now() - parked.checkedAt : Infinity;
		if (age > WORLD_STALE_MS) {
			const alert = await recentWorldDownAlert();
			if (alert) return { ...base, status: 'down', detail: alert };
			return { ...base, status: 'unknown', detail: 'world-health report is stale' };
		}
		if (parked.status === 'down') {
			return { ...base, status: 'down', detail: (parked.problems || []).join('; ') || 'world unreachable' };
		}
		if (parked.protected === false) {
			return {
				...base,
				status: 'degraded',
				detail: 'UNPROTECTED — ADMIN_CODE not set; every visitor has build rights',
				hint: 'Set ADMIN_CODE on the world service and re-run deploy/world/apply-hardening.sh.',
			};
		}
		if (parked.status === 'degraded') {
			return { ...base, status: 'degraded', detail: (parked.problems || []).join('; ') || 'degraded' };
		}
		return { ...base, status: 'ok', detail: 'protected; assets present' };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

/**
 * Classify the sniper worker's heartbeat row into a subsystem record. Pure —
 * exported for tests; checkSniper() feeds it the live bot_heartbeat row.
 * @param {{ mode?: string, last_beat_at?: string|Date, meta?: object }|null|undefined} beat
 * @param {number} [now]
 */
export function classifySniperBeat(beat, now = Date.now()) {
	const base = { name: 'sniper', label: 'Sniper worker (Cloud Run)' };
	if (!beat) {
		return { ...base, status: 'unknown', detail: 'no heartbeat reported yet' };
	}
	const lastBeatMs = beat.last_beat_at ? new Date(beat.last_beat_at).getTime() : 0;
	const ageMs = lastBeatMs ? now - lastBeatMs : Number.POSITIVE_INFINITY;
	/** @type {Record<string, any>} */
	const meta = beat.meta && typeof beat.meta === 'object' ? beat.meta : {};
	if (ageMs > SNIPER_DOWN_MS) {
		const ageNote = Number.isFinite(ageMs) ? `${Math.round(ageMs / 60_000)} min old` : 'never recorded';
		return {
			...base,
			status: 'down',
			detail: `heartbeat ${ageNote} (mode=${beat.mode || 'unknown'}) — worker dead or its DB writes are failing; oracle scoring and all sniping are stopped`,
			hint: 'Restart the Cloud Run service: npm run deploy:sniper from a gcloud-authed machine (project aerial-vehicle-466722-p5). See deploy/sniper/README.md.',
		};
	}
	if (ageMs > SNIPER_FRESH_MS) {
		return { ...base, status: 'degraded', detail: `heartbeat ${Math.round(ageMs / 1000)}s old — worker slow or mid-restart` };
	}
	// Money before mechanics. A worker whose wallets cannot pay for an entry is
	// not performing its function, however healthy its feed is. That combination
	// (fresh heartbeat, live feed, empty wallets) reported 'ok' here for ten days
	// while the fleet booked a thousand failed buys. Checked before the feed for
	// the same reason it outranks it in /api/sniper/status: it is the more
	// specific diagnosis and the one nothing else was watching.
	const solvency = meta.solvency && typeof meta.solvency === 'object' ? meta.solvency : null;
	if (solvency?.state === 'starved' || solvency?.state === 'degraded') {
		const fullyStarved = solvency.state === 'starved';
		return {
			...base,
			status: fullyStarved ? 'down' : 'degraded',
			detail: `worker alive but out of trading capital. ${describeSolvency(solvency)}`,
			hint: solvency.masterCanCover === false
				? 'The funding master cannot cover the refills: move SOL to it, then the auto-funder tops the agent wallets up within 5 minutes.'
				: 'The auto-funder should refill these wallets on its next 5-minute tick; if it does not, check SNIPER_AUTO_FUND caps and the master balance.',
		};
	}

	const watchdogMs = Number(meta.feedWatchdogMs) || 180_000;
	if (meta.feedConnected !== true || Number(meta.lastEventAgeMs) > watchdogMs) {
		return {
			...base,
			status: 'degraded',
			detail: 'worker alive but the PumpPortal feed is not live — no launches are being scored',
			hint: 'The worker self-reconnects; if this persists past an hour, check PumpPortal status and the worker logs.',
		};
	}
	return {
		...base,
		status: 'ok',
		detail: `live (mode=${beat.mode || 'unknown'}, ${meta.strategies ?? '?'} strategies armed)`,
	};
}

async function checkSniper() {
	const base = { name: 'sniper', label: 'Sniper worker (Cloud Run)' };
	try {
		const { sql } = await import('../db.js');
		const rows = /** @type {Array<{ mode?: string, last_beat_at?: string|Date, meta?: object }>} */ (
			await sql`
				SELECT mode, last_beat_at, meta FROM bot_heartbeat
				WHERE worker = 'agent-sniper'
				LIMIT 1
			`
		);
		return classifySniperBeat(rows[0]);
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'heartbeat unreadable' };
	}
}

/**
 * Classify the OKX chat bot's heartbeat row. Pure, exported for tests;
 * checkOkxChatBot() feeds it the live bot_heartbeat row.
 *
 * The bot self-diagnoses (it is the only thing that can run `onchainos wallet
 * status`), so this reads its reported verdict rather than re-deriving one. What
 * it adds is the freshness check: a bot that stops beating cannot report that it
 * is broken, and that silence is the failure mode with the worst blast radius.
 *
 * @param {{ mode?: string, last_beat_at?: string|Date, meta?: object }|null|undefined} beat
 * @param {number} [now]
 */
export function classifyOkxChatBotBeat(beat, now = Date.now()) {
	const base = { name: 'okx_chat_bot', label: 'OKX marketplace chat bot (agent #2632)' };
	if (!beat) {
		return { ...base, status: 'unknown', detail: 'no heartbeat reported yet' };
	}
	const lastBeatMs = beat.last_beat_at ? new Date(beat.last_beat_at).getTime() : 0;
	const ageMs = lastBeatMs ? now - lastBeatMs : Number.POSITIVE_INFINITY;
	/** @type {Record<string, any>} */
	const meta = beat.meta && typeof beat.meta === 'object' ? beat.meta : {};
	// Who is beating, reported on every branch that has a beat at all. Not
	// decoration: scripts/lib/okx-bot-host-guard.mjs reads these two fields to
	// refuse a local revive that would put a second writer on the one shared
	// identity, and it reads them from THIS public endpoint precisely so that
	// check needs no database and no gcloud login.
	const host = typeof meta.host === 'string' && meta.host ? meta.host : null;
	const hostDurable = typeof meta.hostDurable === 'boolean' ? meta.hostDurable : null;
	const identity = { host, hostDurable };

	if (ageMs > OKX_BOT_DOWN_MS) {
		const ageNote = Number.isFinite(ageMs) ? `${Math.round(ageMs / 60_000)} min old` : 'never recorded';
		return {
			...base,
			...identity,
			status: 'down',
			detail: `heartbeat ${ageNote}, the chat-bot host is gone, so marketplace chat is not delivered at all`,
			hint: 'Redeploy the host: gcloud builds submit --config workers/okx-chat-bot/cloudbuild.yaml . (see workers/okx-chat-bot/README.md). For a local stopgap, npm run okx:bot.',
		};
	}
	if (ageMs > OKX_BOT_FRESH_MS) {
		return { ...base, ...identity, status: 'degraded', detail: `heartbeat ${Math.round(ageMs / 1000)}s old, host slow or mid-restart` };
	}

	const reported = typeof meta.health === 'string' ? meta.health : 'unknown';
	if (reported === 'ok') {
		const online = `online (${meta.activeClients ?? '?'} XMTP client(s), provider=${beat.mode || meta.provider || 'unknown'}${host ? `, host=${host}` : ''})`;
		// A host that beats but cannot survive on its own is a stopgap, not the
		// fix. Reporting it green is how "the bot is up" and "the bot is up until
		// this workspace sleeps" became the same sentence.
		if (meta.hostDurable === false) {
			return {
				...base,
				...identity,
				status: 'degraded',
				detail: `${online}; that host is a stopgap and dies with its workspace, so chat delivery is not durable yet`,
				hint: 'Deploy the always-on host: gcloud builds submit --config workers/okx-chat-bot/cloudbuild.yaml . (see workers/okx-chat-bot/README.md).',
			};
		}
		return { ...base, ...identity, status: 'ok', detail: online };
	}
	if (reported === 'unknown') {
		return { ...base, ...identity, status: 'unknown', detail: String(meta.detail || 'bot could not determine its own state') };
	}
	return {
		...base,
		...identity,
		status: reported === 'down' ? 'down' : 'degraded',
		detail: String(meta.detail || `bot reports ${reported}`),
		hint: meta.needsHumanLogin
			? 'The OKX wallet session expired and only a human can renew it (email OTP as claude@three.ws). The live login URL and the exact three commands are on the host: curl -s $OKX_BOT_URL/readyz | jq .remedy'
			: meta.reason === 'ai_provider_unauthorized'
				? 'The AI credential is configured but the provider refuses it (an expired key, or an account that cannot bill). Chat still arrives and no reply is ever authored. The three ways out are on the host: curl -s $OKX_BOT_URL/readyz | jq .remedy'
				: 'Read the host logs: gcloud logging read \'resource.labels.service_name="okx-chat-bot"\' --freshness=1h --project aerial-vehicle-466722-p5.',
	};
}

async function checkOkxChatBot() {
	const base = { name: 'okx_chat_bot', label: 'OKX marketplace chat bot (agent #2632)' };
	try {
		const { sql } = await import('../db.js');
		const rows = /** @type {Array<{ mode?: string, last_beat_at?: string|Date, meta?: object }>} */ (
			await sql`
				SELECT mode, last_beat_at, meta FROM bot_heartbeat
				WHERE worker = 'okx-chat-bot'
				LIMIT 1
			`
		);
		return classifyOkxChatBotBeat(rows[0]);
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'heartbeat unreadable' };
	}
}

function checkX402Config() {
	const base = { name: 'x402_config', label: 'x402 payment config' };
	try {
		const hasSolanaPayTo = !!process.env.X402_PAY_TO_SOLANA || !!process.env.X402_PAY_TO;
		const hasSolanaFeePayer = !!process.env.X402_FEE_PAYER_SOLANA;
		if (hasSolanaPayTo && !hasSolanaFeePayer) {
			return {
				...base,
				status: 'degraded',
				detail: 'X402_PAY_TO_SOLANA set without X402_FEE_PAYER_SOLANA — Solana accepts are dropped',
				hint: 'Set X402_FEE_PAYER_SOLANA or Solana-only paid endpoints (dance-tip, club-cover) fail closed.',
			};
		}
		const configured = !!process.env.X402_PAY_TO_BASE || (hasSolanaPayTo && hasSolanaFeePayer);
		if (!configured) {
			return { ...base, status: 'unknown', detail: 'no pay-to addresses configured' };
		}
		return { ...base, status: 'ok', detail: 'pay-to + fee payer configured' };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// The $THREE fund-routing config: the treasury every platform cut pays and the
// key that signs a quote. Both are required in production and, by design, fail
// CLOSED at FIRST USE rather than at boot (api/_lib/token/config.js,
// api/_lib/token/quote.js), so a wrong address can never quietly take real money.
// The cost of that design is that an unset one has no boot signature at all:
// every page answers 200 and /api/token/quote answers "briefly unavailable"
// forever. Production ran exactly that way, invisibly, until 2026-09-20. This
// check gives the condition the signature it never had.
async function checkThreeTokenRail() {
	const base = { name: 'three_token_rail', label: '$THREE payment rail config' };
	try {
		const missing = [];
		if (!treasuryWalletOrNull()) missing.push('THREE_TREASURY_WALLET');
		if (!process.env.THREE_QUOTE_SECRET) missing.push('THREE_QUOTE_SECRET');
		if (process.env.NODE_ENV !== 'production') {
			return {
				...base,
				status: 'unknown',
				detail: missing.length
					? `${missing.length} var(s) unset; dev fallbacks apply outside production`
					: 'configured',
			};
		}
		if (missing.length) {
			return {
				...base,
				status: 'down',
				detail: `${missing.join(', ')} unset, every $THREE-priced purchase fails closed`,
				missing,
				hint: 'Set them on the Cloud Run service (wallets as literals, the quote key as a Secret Manager reference). Until then /api/token/quote answers 503.',
			};
		}
		return { ...base, status: 'ok', detail: 'treasury + quote signing key configured' };
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// Granite Guardian, the governance model behind /api/guardian/assess, the agent
// identity integrity check and governSend. Unconfigured it fails SOFT by design
// (identity-check treats it as allowed, assess answers 503
// guardian_unconfigured), so production ran without it from launch with every
// reachability probe green. This gives that state a signature, and probes the
// self-hosted vLLM lane's /health (unauthenticated, no tokens spent) when one is
// wired. The watsonx lane is a config read only: probing it would mint an IAM
// token on every health gather.
const GUARDIAN_PROBE_TIMEOUT_MS = 2_500;

// Ops alert push channels (api/_lib/alert-channels.js). Every alert always
// lands in ops_alerts, but with no Telegram chat and no recipient list nobody is
// told: a leak or a halted payer waits for someone to run a query. Pure config
// read, no probe: delivery is proven by scripts/alerts-self-test.mjs.
function checkAlertsPush() {
	const base = { name: 'alerts_push', label: 'Ops alert push (Telegram, email)' };
	const channels = alertChannels();
	const gaps = alertChannelGaps();
	const recipients = parseAlertRecipients(process.env.OPS_ALERT_EMAILS).valid.length;
	const dropped = gaps.invalidEmails.length ? `; OPS_ALERT_EMAILS has entries that are not addresses: ${gaps.invalidEmails.join(', ')}` : '';
	const metrics = { telegram: channels.telegram, email: channels.email, email_recipients: recipients };
	if (channels.telegram || channels.email) {
		const on = [channels.telegram && 'telegram', channels.email && `email (${recipients} recipient${recipients === 1 ? '' : 's'})`].filter(Boolean).join(' and ');
		const half = [
			!channels.telegram && gaps.telegram.length === 1 && `telegram is half-set, missing ${gaps.telegram[0]}`,
			!channels.email && gaps.email.length === 1 && `email is half-set, missing ${gaps.email[0]}`,
		].filter(Boolean);
		return { ...base, status: 'ok', detail: `alerts push to ${on}${half.length ? `; ${half.join('; ')}` : ''}${dropped}`, metrics };
	}
	const missing = [...gaps.email, ...gaps.telegram];
	if (process.env.NODE_ENV !== 'production') {
		return { ...base, status: 'unknown', detail: `no push channel configured outside production${dropped}`, missing, metrics };
	}
	const setVars = [
		'OPS_ALERT_EMAILS=<ops address>[,<another>]',
		gaps.email.includes('RESEND_API_KEY') && 'RESEND_API_KEY=<resend key>',
	].filter(Boolean).join(',');
	return {
		...base,
		status: 'degraded',
		detail: `no push channel configured: alerts are recorded in ops_alerts but reach nobody until someone queries the table${dropped}`,
		missing,
		hint: `gcloud run services update three-ws-api --region us-central1 --project three-ws --update-env-vars ${setVars} (or set TELEGRAM_BOT_TOKEN and TELEGRAM_ALERTS_CHAT_ID for a private ops chat), then run node scripts/alerts-self-test.mjs.`,
		metrics,
	};
}

async function checkGraniteGuardian() {
	const base = { name: 'granite_guardian', label: 'Granite Guardian (governance model)' };
	try {
		const cfg = guardianConfig();
		const lanes = [cfg.wx.configured && 'watsonx', cfg.local.configured && 'self-hosted'].filter(Boolean);
		if (!lanes.length) {
			const missing = cfg.local.url ? ['GRANITE_GUARDIAN_API_KEY or GCP_RECONSTRUCTION_KEY'] : ['GRANITE_GUARDIAN_URL'];
			if (process.env.NODE_ENV !== 'production') {
				return { ...base, status: 'unknown', detail: 'no Granite Guardian lane configured outside production', missing };
			}
			return {
				...base,
				status: 'down',
				detail: 'no Granite Guardian lane configured: /api/guardian/assess answers 503 guardian_unconfigured and the identity check passes unassessed',
				missing,
				hint: 'Deploy workers/granite-guardian (see its README) and set GRANITE_GUARDIAN_URL on three-ws-api with --update-env-vars, or set WATSONX_API_KEY and WATSONX_PROJECT_ID for the hosted lane.',
			};
		}
		if (!cfg.local.configured) {
			return { ...base, status: 'ok', detail: `watsonx lane configured (${cfg.wxModel})`, metrics: { lanes } };
		}
		// The uptime check polls healthz several times a minute; probing a
		// sleeping GPU here kept granite-guardian's L4 up around the clock for a
		// few dozen real calls a day. Read /health only while it is running.
		if ((await isWorkerWarm(cfg.local.url)) === false) {
			return { ...base, status: 'ok', detail: `self-hosted ${cfg.local.model} scaled to zero; the next assessment cold-starts it${cfg.wx.configured ? ', watsonx configured' : ''}`, metrics: { lanes, idle: true } };
		}
		const started = Date.now();
		let failure = null;
		try {
			const res = await fetch(`${cfg.local.url}/health`, { signal: AbortSignal.timeout(GUARDIAN_PROBE_TIMEOUT_MS) });
			if (!res.ok) failure = `self-hosted /health answered ${res.status}`;
		} catch (err) {
			failure = `self-hosted /health unreachable: ${err?.name === 'TimeoutError' ? `no answer in ${GUARDIAN_PROBE_TIMEOUT_MS}ms` : err?.cause?.code || err?.message || 'fetch failed'}`;
		}
		const metrics = { lanes, latency_ms: Date.now() - started };
		if (!failure) {
			return { ...base, status: 'ok', detail: `self-hosted ${cfg.local.model} healthy${cfg.wx.configured ? ', watsonx configured' : ''}`, metrics };
		}
		if (cfg.wx.configured) {
			return { ...base, status: 'degraded', detail: `${failure}; assessments fall back to watsonx`, metrics };
		}
		return {
			...base,
			status: 'down',
			detail: `${failure}; /api/guardian/assess cannot answer`,
			metrics,
			hint: 'Check the granite-guardian Cloud Run service in europe-west4 (startup can take up to 20 minutes while weights load).',
		};
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'unreadable' };
	}
}

// Agora economy liveness. workers/agora-citizens ticks every ~45s and projects each
// action into agora_activity, so the newest row's age IS the daemon's pulse. A
// stopped daemon has no reachability signature: /agora keeps answering 200 with
// an idle city (that is how it sat empty for weeks). The agora economy is
// devnet-only, so this is ADVISORY: it surfaces on /healthz and /status as
// `advisory: true`, and the roll-up never lets it turn the platform `down`
// (the worst it contributes is `degraded`).
const AGORA_FRESH_MS = 30 * 60 * 1000;
const AGORA_DOWN_MS = 6 * 60 * 60 * 1000;

/**
 * Classify the age of the newest agora_activity row. Pure, exported for tests.
 * @param {string|Date|null|undefined} lastActivityAt
 * @param {number} [now]
 */
export function classifyAgoraEconomy(lastActivityAt, now = Date.now()) {
	const base = { name: 'agora_economy', label: 'Agora economy (citizens daemon, devnet)', advisory: true };
	const at = lastActivityAt ? new Date(lastActivityAt).getTime() : NaN;
	if (!Number.isFinite(at)) {
		return { ...base, status: 'unknown', detail: 'no agora_activity recorded yet' };
	}
	const ageMs = Math.max(0, now - at);
	const mins = Math.round(ageMs / 60_000);
	if (ageMs > AGORA_DOWN_MS) {
		return {
			...base,
			status: 'down',
			detail: `last citizen activity ${Math.round(ageMs / 3_600_000)}h ago: the agora-citizens daemon is not running`,
			hint: 'Check the agora-citizens Cloud Run service (min and max instances 1) and its logs: gcloud run services describe agora-citizens --region us-central1. Runbook: workers/agora-citizens/README.md.',
		};
	}
	if (ageMs > AGORA_FRESH_MS) {
		return {
			...base,
			status: 'degraded',
			detail: `last citizen activity ${mins} min ago (the daemon ticks every ~45s)`,
			hint: 'The daemon may be crash-looping or its devnet RPC is throttled: read the agora-citizens logs.',
		};
	}
	return { ...base, status: 'ok', detail: `last citizen activity ${mins} min ago` };
}

async function checkAgoraEconomy() {
	const base = { name: 'agora_economy', label: 'Agora economy (citizens daemon, devnet)', advisory: true };
	try {
		const { sql } = await import('../db.js');
		const rows = await sql`select max(created_at) as last_at from agora_activity`;
		return classifyAgoraEconomy(rows?.[0]?.last_at);
	} catch (err) {
		return { ...base, status: 'unknown', detail: err?.message || 'agora_activity unreadable' };
	}
}

/**
 * Gather every subsystem's health and roll it into one verdict.
 * @param {{ probeDb?: boolean }} [opts] set probeDb:false to skip the live DB
 *   ping (e.g. a caller that already knows the DB is out and wants a fast read).
 * @returns {Promise<{ status: 'ok'|'degraded'|'down', checkedAt: number,
 *   counts: Record<string, number>, degraded: string[], subsystems: Array<object> }>}
 */
export async function gatherSubsystemHealth({ probeDb = true } = {}) {
	const checks = [
		probeDb ? checkDatabase() : Promise.resolve({ name: 'database', label: 'Database (Neon)', status: 'unknown', detail: 'ping skipped' }),
		// Size vs the retention high-water mark. Above it the write-heavy crons
		// skip silently, so it gets its own signature. DB-gated.
		probeDb ? gatherDatabaseStorageHealth() : Promise.resolve({ name: 'database_storage', label: 'Database storage vs high-water mark', status: 'unknown', detail: 'size read skipped' }),
		Promise.resolve(checkCache()),
		Promise.resolve(checkRateLimiter()),
		Promise.resolve(checkHelius()),
		// Whole paid RPC tier, not just Helius (see checkRpcLanes).
		checkRpcLanes(),
		Promise.resolve(checkRing()),
		// Settle SUCCESS RATE, not just "armed" — reads x402_autonomous_log. Needs
		// the DB, so it shares the probeDb gate; skipped-DB callers get `unknown`.
		probeDb ? gatherX402SettleHealth() : Promise.resolve({ name: 'x402_settle', label: 'x402 settlement success', status: 'unknown', detail: 'settle read skipped' }),
		// Object storage credentials. Not DB-gated: it is a signed one-key list
		// against the bucket. A rejected credential takes down 3D generation AND
		// every avatar/thumbnail/GLB read at once, and on 2026-09-07 it did so with
		// no health signature at all, because the forge sensor below can only see
		// generations that got far enough to write a row.
		gatherObjectStorageHealth(),
		// Generation SUCCESS RATE, not just lane liveness — reads forge_creations.
		// DB-gated like the settle sensor; skipped-DB callers get `unknown`.
		probeDb ? gatherForgeHealth() : Promise.resolve({ name: 'forge_generation', label: 'Forge 3D generation', status: 'unknown', detail: 'forge read skipped' }),
		// Agent index freshness. A dead crawl cron has NO reachability signature:
		// every surface still answers 200 while the directory quietly stops
		// learning about the chains. Reads cursor tables only, so it shares the
		// probeDb gate with the other DB-backed sensors.
		probeDb ? gatherIndexLagHealth() : Promise.resolve({ name: 'agent_index', label: 'Agent index freshness', status: 'unknown', detail: 'index read skipped' }),
		// Home Assistant bridge. Every rate it reports is computed ACROSS tenants,
		// because one person's house being offline is a UI state for that person
		// and never an outage: see api/_lib/ops/home-health.js. DB-gated like the
		// other rate sensors.
		probeDb ? gatherHomeHealth() : Promise.resolve({ name: 'home', label: 'Home Assistant bridge', status: 'unknown', detail: 'home read skipped' }),
		checkWorld(),
		Promise.resolve(checkX402Config()),
		// Same shape as checkX402Config: a pure config read, no probe. It sits here
		// because an unset $THREE receiver takes down every paid $THREE surface at
		// once while leaving every reachability probe green.
		checkThreeTokenRail(),
		checkGraniteGuardian(),
		Promise.resolve(checkAlertsPush()),
		probeDb ? checkSniper() : Promise.resolve({ name: 'sniper', label: 'Sniper worker (Cloud Run)', status: 'unknown', detail: 'probe skipped' }),
		// The marketplace chat bot goes offline SILENTLY (expired wallet session =
		// no XMTP delivery), and until it was hosted it had no health surface at
		// all: the listing was flagged offline by OKX before anyone here noticed.
		probeDb ? checkOkxChatBot() : Promise.resolve({ name: 'okx_chat_bot', label: 'OKX marketplace chat bot (agent #2632)', status: 'unknown', detail: 'probe skipped' }),
		// X @-mention reply bot. Reads x_mention_events only (webhook + any future
		// poller both write through it), so it shares the probeDb gate.
		probeDb ? gatherMentionBotHealth() : Promise.resolve({ name: 'x_mention_bot', label: 'X mention bot', status: 'unknown', detail: 'mention bot read skipped' }),
		// Grok-facing MCP connectors: the last two synthetic handshakes per server
		// from mcp_probe_results (api/cron/mcp-probe.js). DB-backed, so DB-gated.
		probeDb ? gatherMcpProbeHealth() : Promise.resolve({ name: 'mcp_probe', label: 'Grok MCP connectors (synthetic probe)', status: 'unknown', detail: 'probe read skipped' }),
		// xAI startups credit: burn, expiry and daily cap from the xai_usage ledger.
		// Advisory: an alert here degrades the roll-up but never takes the platform down.
		probeDb ? gatherXaiCreditHealth() : Promise.resolve({ name: 'xai_credit', label: 'xAI startups credit', advisory: true, status: 'unknown', detail: 'probe skipped' }),
		// Advisory: the Agora citizens daemon (devnet toy economy). See checkAgoraEconomy.
		probeDb ? checkAgoraEconomy() : Promise.resolve({ name: 'agora_economy', label: 'Agora economy (citizens daemon, devnet)', advisory: true, status: 'unknown', detail: 'probe skipped' }),
	];
	/** @type {SubsystemCheck[]} */
	const subsystems = (await Promise.all(checks)).map((s) =>
		holdIfSwitchedOff(CRON_FED[s?.name] ? holdIfCronsOff(s, CRON_FED[s.name]) : s),
	);

	const counts = subsystems.reduce((acc, s) => {
		if (s.status === 'retired' || s.status === 'held') return acc;
		acc[s.status] = (acc[s.status] || 0) + 1;
		return acc;
	}, /** @type {Record<string, number>} */ ({}));

	// Advisory subsystems can degrade the roll-up but never take it `down`.
	const status = worstOf(subsystems.map((s) => (s.advisory && s.status === 'down' ? 'degraded' : s.status)));
	const degraded = subsystems.filter((s) => UNHEALTHY.includes(s.status)).map((s) => s.name);

	return { status, checkedAt: Date.now(), counts, degraded, subsystems };
}
