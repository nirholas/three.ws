// GET /api/cron/digital-human-monitor: once an hour, hold one real spoken
// conversation with the live digital human (/audio2face) and alert when it
// breaks or regresses.
//
// The turn runs the page's own pipeline over the public origin (ASR -> pinned
// LLM -> Magpie + Audio2Face-3D stream), so a broken deploy, a dead NVCF
// function or a slow model shows up here before a visitor or a booth sees it.
// Thresholds live in api/_lib/digital-human-monitor.js (MONITOR_THRESHOLDS):
// any failed stage pages at once (critical); slow first audio twice in a row,
// or a face, voice or brain fallback three times in a row, raises a warning;
// the first healthy run after an alert posts a recovery note. A turn refused by
// a rate limit backs the probe off (1 h, 2 h, 4 h, then 6 h) instead of paging.
// Alerts go through sendOpsAlert (ops dashboard, Telegram, email) with its own
// deduplication.
//
// When DIGITAL_HUMAN_KIOSK_KEY is set the turn sends it, so the hourly probe
// draws on the booth bucket instead of the anonymous per-IP one.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { env } from '../_lib/env.js';
import { cacheGet, cacheSet } from '../_lib/cache.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import {
	runDigitalHumanCheck,
	classifyRun,
	judgeRun,
	inBackoff,
	MONITOR_THRESHOLDS,
} from '../_lib/digital-human-monitor.js';

export const maxDuration = 300;

const STATE_KEY = 'digital-human-monitor:state';
const STATE_TTL_S = 7 * 24 * 3600;

export default wrapCron(
	async (req, res) => {
		if (!method(req, res, ['GET'])) return;
		if (!requireCron(req, res)) return;

		const origin = env.APP_ORIGIN;
		const prev = await cacheGet(STATE_KEY).catch(() => null);
		if (inBackoff(prev)) {
			console.log(`[digital-human-monitor] ${JSON.stringify({ skipped: 'rate_limit_backoff', until: prev.backoffUntil })}`);
			return json(res, 200, { ok: true, skipped: 'rate_limit_backoff', until: prev.backoffUntil });
		}
		const out = await runDigitalHumanCheck({
			origin,
			kioskKey: env.DIGITAL_HUMAN_KIOSK_KEY || null,
		});
		const run = classifyRun(out);
		const { state, alerts } = judgeRun(run, prev || undefined);
		await cacheSet(STATE_KEY, state, STATE_TTL_S).catch(() => {});

		for (const a of alerts) {
			await sendOpsAlert(a.title, a.detail, { signature: a.signature, severity: a.severity });
		}

		const line = {
			origin,
			ok: !run.failed,
			failed: run.failed,
			firstAudioMs: run.firstAudioMs,
			totalMs: run.totalMs,
			faceDown: run.faceDown,
			voiceFallback: run.voiceFallback,
			brainFallback: run.brainFallback,
			lanes: [...new Set(out.lanes || [])],
			degraded: out.degraded || null,
			error: run.error,
			alerts: alerts.map((a) => a.signature),
		};
		(run.failed ? console.error : console.log)(`[digital-human-monitor] ${JSON.stringify(line)}`);

		return json(res, 200, {
			ok: true,
			healthy: !run.failed && state.alerting.length === 0,
			run: line,
			timings: out.timings || {},
			transcript: out.transcript ?? null,
			reply: out.reply ?? null,
			thresholds: MONITOR_THRESHOLDS,
			streaks: {
				failures: state.failures,
				slow: state.slow,
				faceDown: state.faceDown,
				voiceFallback: state.voiceFallback,
				brainFallback: state.brainFallback,
			},
			history: state.history,
		});
	},
	{ maxDurationMs: maxDuration * 1000 },
);
