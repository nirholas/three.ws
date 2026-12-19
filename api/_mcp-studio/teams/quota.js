// Daily allowances per workspace, and the CPU slots the in-process renders share.
//
// Limits key on the workspace (the signed-in account), never on the IP: every
// Grok Bot user reaches us from the same shared egress, so a per-IP cap would
// ration all of Grok Bot as one caller. The counters live in Redis and degrade
// onto the durable Postgres counter on a Redis outage
// (../../_lib/rate-limit.js studioTeamsDaily), so an outage neither lifts a cap
// nor refuses a free tool.

import { limits } from '../../_lib/rate-limit.js';
import { BG_SLOTS, BG_SLOT_WAIT_MS, CPU_SLOTS, DAILY_LIMITS, SLOT_WAIT_MS } from './config.js';

// Which allowance each tool spends (restyle_model depends on the style, see
// bucketFor). Tools not listed (get_job, ar_link, list_my_models) only read,
// and ride the transport cap alone.
export const TOOL_BUCKET = Object.freeze({
	create_model: 'model',
	edit_model: 'model',
	restyle_model: 'model',
	make_game_ready: 'output',
	rig_and_animate: 'output',
	make_printable: 'output',
	make_poster: 'output',
	make_turntable: 'output',
	get_photo_upload_url: 'upload',
});

// restyle_model regenerates on the GPU lanes for a look (clay, toon, custom),
// but the geometric styles are CPU or worker jobs on an existing model, so they
// spend an output, not a model.
const OUTPUT_STYLES = new Set(['low_poly', 'voxel', 'brick', 'voronoi']);

/** The allowance a call spends, or null for a tool that only reads. */
export function bucketFor(tool, args = {}) {
	if (tool === 'restyle_model' && OUTPUT_STYLES.has(String(args?.style || ''))) return 'output';
	return TOOL_BUCKET[tool] || null;
}

// Results that did no work for the workspace. A call that ends in one of these
// gets its unit back, so a refusal, an offline lane or a generator queue never
// costs the allowance. not_printable is not on the list: print/prepare tries a
// repair before it says a model cannot be closed. render_failed is: it is only
// the report of an earlier (charged) render, and this call renders nothing. Anything else (done, pending, a generation that ran and
// failed, a timeout that may have finished downstream) keeps the charge.
export const REFUNDED_REASONS = new Set([
	'busy',
	'lane_unavailable',
	'invalid_input',
	'url_refused',
	'content_policy',
	'fetch_failed',
	'storage_unavailable',
	'sign_in_required',
	'render_failed',
]);

const BUCKET_WORDS = {
	model: 'new or regenerated 3D models',
	output: 'outputs (game-ready LODs, printable files, posters, turntables, rigs)',
	upload: 'photo uploads',
	platform_model: 'new 3D models across every workspace',
};

function resetIso(result, now) {
	const reset = Number(result?.reset);
	return new Date(Number.isFinite(reset) && reset > now ? reset : now + 60_000).toISOString();
}

/**
 * Spend one unit of the tool's daily allowance for workspace `ws`.
 * @returns {Promise<{ ok: true } | { ok: false, refusal: object }>}
 */
export async function spendDaily(tool, ws, { args = {}, now = Date.now(), limiter = limits.studioTeamsDaily, refunder = limits.studioTeamsDailyRefund } = {}) {
	const bucket = bucketFor(tool, args);
	if (!bucket) return { ok: true, spent: [] };
	const own = await limiter(bucket, ws, DAILY_LIMITS[bucket]);
	if (!own.success) return { ok: false, spent: [], refusal: dailyRefusal(bucket, DAILY_LIMITS[bucket], resetIso(own, now), now, 'workspace') };
	if (bucket === 'model') {
		const platform = await limiter('platform_model', 'all', DAILY_LIMITS.platform_model);
		if (!platform.success) {
			// The workspace's own unit was taken a line above; nothing will run.
			await refundDaily([{ bucket, key: ws }], { refunder });
			return { ok: false, spent: [], refusal: dailyRefusal('platform_model', DAILY_LIMITS.platform_model, resetIso(platform, now), now, 'platform') };
		}
		return { ok: true, spent: [{ bucket, key: ws }, { bucket: 'platform_model', key: 'all' }] };
	}
	return { ok: true, spent: [{ bucket, key: ws }] };
}

/**
 * Hand back the units `spendDaily` took, for a call that did no work. Best
 * effort: a refund that cannot reach the store is dropped (the workspace keeps
 * one unit less for the day), never turned into an error for the caller.
 */
export async function refundDaily(spent, { refunder = limits.studioTeamsDailyRefund } = {}) {
	for (const { bucket, key } of spent || []) {
		try {
			await refunder(bucket, key, DAILY_LIMITS[bucket]);
		} catch {
			// dropped on purpose; see above
		}
	}
}

/** The tool result a capped call answers with: what, how many, and when it resets. */
export function dailyRefusal(bucket, max, resetAt, now, scope) {
	const retryAfter = Math.max(1, Math.ceil((Date.parse(resetAt) - now) / 1000));
	const who = scope === 'platform' ? 'the free studio as a whole' : 'this workspace';
	const message =
		`Daily limit reached: three.ws 3D Studio allows ${max} ${BUCKET_WORDS[bucket]} per day for ${who}, ` +
		`and they are used up. The allowance resets at ${resetAt} (in about ${Math.ceil(retryAfter / 3600)} h). ` +
		'Nothing was started and nothing was charged. Tell the user when it resets.';
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { ok: false, reason: 'daily_limit', limit: bucket, max, scope, reset_at: resetAt, retry_after: retryAfter, retryable: true, message },
		isError: true,
	};
}

// ── CPU slots ───────────────────────────────────────────────────────────────
//
// Two pools per process: "fg" for renders a tool call is waiting on (posters,
// previews, rig bakes) and "bg" for background turntables, so a long turntable
// never holds the slot an answering call needs.

const POOLS = {
	fg: { max: CPU_SLOTS, waitMs: SLOT_WAIT_MS, active: 0, waiting: [] },
	bg: { max: BG_SLOTS, waitMs: BG_SLOT_WAIT_MS, active: 0, waiting: [] },
};

/** Current slot use, for tests and the health line. */
export function slotState(pool = 'fg') {
	const p = POOLS[pool];
	return { active: p.active, waiting: p.waiting.length, max: p.max };
}

/**
 * Run `work` once a CPU slot in `pool` is free. Waits at most `waitMs`; past
 * that it throws a `busy` error the tool turns into a retryable result, so a
 * burst of renders queues briefly instead of piling onto one process.
 */
export async function withCpuSlot(work, { pool = 'fg', waitMs } = {}) {
	const p = POOLS[pool] || POOLS.fg;
	const limit = waitMs ?? p.waitMs;
	if (p.active >= p.max) {
		await new Promise((resolve, reject) => {
			const entry = { resolve, timer: null };
			entry.timer = setTimeout(() => {
				const at = p.waiting.indexOf(entry);
				if (at !== -1) p.waiting.splice(at, 1);
				reject(Object.assign(new Error('every render slot is busy; try again in a few seconds'), { code: 'busy', retryAfter: 10 }));
			}, limit);
			entry.timer.unref?.();
			p.waiting.push(entry);
		});
	} else {
		p.active += 1;
	}
	try {
		return await work();
	} finally {
		const next = p.waiting.shift();
		if (next) {
			clearTimeout(next.timer);
			next.resolve();
		} else {
			p.active -= 1;
		}
	}
}
