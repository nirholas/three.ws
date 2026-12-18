// Daily allowances per workspace, and the CPU slots the in-process renders share.
//
// Limits key on the workspace (the signed-in account), never on the IP: every
// Grok Bot user reaches us from the same shared egress, so a per-IP cap would
// ration all of Grok Bot as one caller. The counters live in Redis and degrade
// onto the durable Postgres counter on a Redis outage
// (../../_lib/rate-limit.js studioTeamsDaily), so an outage neither lifts a cap
// nor refuses a free tool.

import { limits } from '../../_lib/rate-limit.js';
import { CPU_SLOTS, DAILY_LIMITS, SLOT_WAIT_MS } from './config.js';

// Which allowance each tool spends. Tools not listed (get_job, ar_link,
// list_my_models) only read, and ride the transport cap alone.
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
export async function spendDaily(tool, ws, { now = Date.now(), limiter = limits.studioTeamsDaily } = {}) {
	const bucket = TOOL_BUCKET[tool];
	if (!bucket) return { ok: true };
	const own = await limiter(bucket, ws, DAILY_LIMITS[bucket]);
	if (!own.success) return { ok: false, refusal: dailyRefusal(bucket, DAILY_LIMITS[bucket], resetIso(own, now), now, 'workspace') };
	if (bucket === 'model') {
		const platform = await limiter('platform_model', 'all', DAILY_LIMITS.platform_model);
		if (!platform.success) {
			return { ok: false, refusal: dailyRefusal('platform_model', DAILY_LIMITS.platform_model, resetIso(platform, now), now, 'platform') };
		}
	}
	return { ok: true };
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

let active = 0;
const waiting = [];

/** Current slot use, for tests and the health line. */
export function slotState() {
	return { active, waiting: waiting.length, max: CPU_SLOTS };
}

/**
 * Run `work` once a CPU slot is free. Waits at most `waitMs`; past that it
 * throws a `busy` error the tool turns into a retryable result, so a burst of
 * renders queues briefly instead of piling onto one process.
 */
export async function withCpuSlot(work, { waitMs = SLOT_WAIT_MS } = {}) {
	if (active >= CPU_SLOTS) {
		await new Promise((resolve, reject) => {
			const entry = { resolve, timer: null };
			entry.timer = setTimeout(() => {
				const at = waiting.indexOf(entry);
				if (at !== -1) waiting.splice(at, 1);
				reject(Object.assign(new Error('every render slot is busy; try again in a few seconds'), { code: 'busy', retryAfter: 10 }));
			}, waitMs);
			entry.timer.unref?.();
			waiting.push(entry);
		});
	} else {
		active += 1;
	}
	try {
		return await work();
	} finally {
		const next = waiting.shift();
		if (next) {
			clearTimeout(next.timer);
			next.resolve();
		} else {
			active -= 1;
		}
	}
}
