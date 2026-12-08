// The digital human's synthetic monitor: one real spoken turn against the live
// site, judged against stated thresholds. The cron (api/cron/digital-human-monitor.js)
// runs it hourly; the booth runbook (docs/digital-human-booth.md) explains the
// alerts it raises.
//
// The turn is the exact pipeline the page runs (src/voice/digital-human-pipeline.js):
// a recorded question (data/digital-human/question-16k.wav) goes to /api/asr,
// the reply streams from /api/chat with the page's pinned model, and each
// sentence is voiced and animated by /api/a2f. It goes over the public origin,
// through the load balancer, exactly as a visitor's browser does.

import { readFileSync } from 'node:fs';
import {
	createDigitalHumanClient,
	runTurn,
	DIGITAL_HUMAN_LLM,
} from '../../src/voice/digital-human-pipeline.js';

// The thresholds the monitor alerts on. Step 0 of order 866 measured first audio
// at p50 4.2 s / p95 13.2 s on the default chain; with the pinned model the page
// should speak well inside 6 s, so two hourly runs past it in a row is a real
// regression, not one slow cold start.
export const MONITOR_THRESHOLDS = Object.freeze({
	// Critical, at once: the visitor would get no answer or no voice.
	// Warn: first audio later than this many ms ...
	firstAudioMs: 6000,
	// ... on this many consecutive runs.
	slowRuns: 2,
	// Warn: no Audio2Face frames (the mouth followed the audio instead) this many runs in a row.
	faceDownRuns: 3,
	// Warn: the Magpie stream lane failed and the clip lane spoke, this many runs in a row.
	voiceFallbackRuns: 3,
	// Warn: the pinned model failed and the default chain answered, this many runs in a row.
	brainFallbackRuns: 3,
});

export const MONITOR_TIMEOUT_MS = 150_000;
const HISTORY = 24;
// A turn refused by a rate limit is not an outage: back off 1 h, 2 h, 4 h, then
// every 6 h until a run gets through, and warn only if it happens twice running.
const RATE_CODES = new Set(['rate_limited', 'http_429', 'too_many_requests']);
const BACKOFF_MAX_H = 6;

export const MONITOR_SYSTEM_PROMPT =
	'You are the three.ws digital human talking out loud with a visitor. Answer in one to three short spoken sentences. No markdown, no lists, no emoji, no URLs.';

let fixture = null;
/** The recorded question, 16 kHz mono WAV, shipped in the container under data/. */
export function questionAudio() {
	fixture ||= new Uint8Array(
		readFileSync(new URL('../../data/digital-human/question-16k.wav', import.meta.url)),
	);
	return fixture;
}

/**
 * Run one real turn. Never throws: a thrown pipeline error comes back as a
 * failed result so the judge sees it.
 */
export async function runDigitalHumanCheck({
	origin,
	kioskKey = null,
	fetch: f = globalThis.fetch.bind(globalThis),
	audio = questionAudio(),
	timeoutMs = MONITOR_TIMEOUT_MS,
	now = () => performance.now(),
} = {}) {
	const headers = { origin, 'user-agent': 'three.ws-digital-human-monitor' };
	if (kioskKey) headers['x-kiosk-key'] = kioskKey;
	const client = createDigitalHumanClient({ origin, headers, fetch: f });
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	const t0 = now();
	try {
		return await runTurn({
			client,
			audio,
			systemPrompt: MONITOR_SYSTEM_PROMPT,
			llm: DIGITAL_HUMAN_LLM,
			sink: {},
			signal: ctrl.signal,
			t0,
			now,
		});
	} catch (err) {
		const timedOut = ctrl.signal.aborted;
		return {
			transcript: null,
			reply: null,
			timings: {},
			lanes: [],
			degraded: 'error',
			errors: [
				{
					stage: err?.stage || 'turn',
					code: timedOut ? 'monitor_timeout' : err?.code || 'error',
					message: timedOut ? `turn did not finish in ${timeoutMs} ms` : String(err?.message || err),
				},
			],
			failedStage: timedOut ? 'timeout' : err?.stage || 'turn',
		};
	} finally {
		clearTimeout(timer);
	}
}

/** Reduce a turn result to the facts the judge needs. */
export function classifyRun(out) {
	const t = out?.timings || {};
	const lanes = out?.lanes || [];
	const errors = out?.errors || [];
	const firstAudio = Number.isFinite(t.ttsFirstAudio) ? t.ttsFirstAudio : null;
	const spoke = lanes.some((l) => l === 'stream' || l === 'clip' || l === 'blocking');
	let failed = null;
	if (out?.failedStage) failed = out.failedStage;
	else if (out?.degraded === 'llm') failed = 'llm';
	else if (!spoke || firstAudio === null) failed = 'voice';
	return {
		failed,
		firstAudioMs: firstAudio,
		totalMs: Number.isFinite(t.total) ? t.total : null,
		faceDown: !failed && !Number.isFinite(t.a2fFirstFrame),
		voiceFallback: !failed && lanes.includes('clip'),
		brainFallback: errors.some((e) => e.stage === 'llm' && e.lane === 'pinned'),
		rateLimited: Boolean(failed) && errors.some((e) => RATE_CODES.has(e.code)),
		error: errors[0] ? `${errors[0].stage || '?'}:${errors[0].code || '?'}` : null,
	};
}

const EMPTY_STATE = Object.freeze({
	slow: 0,
	faceDown: 0,
	voiceFallback: 0,
	brainFallback: 0,
	failures: 0,
	rateLimited: 0,
	backoffUntil: null,
	alerting: [],
	history: [],
});

/**
 * Judge one classified run against the previous state.
 * @returns {{ state: object, alerts: {severity: 'critical'|'warn'|'info', signature: string, title: string, detail: string}[] }}
 */
export function judgeRun(run, prev = EMPTY_STATE, thresholds = MONITOR_THRESHOLDS, at = new Date().toISOString()) {
	const p = { ...EMPTY_STATE, ...(prev || {}) };
	const bump = (n, on) => (on ? n + 1 : 0);
	const slowNow = !run.failed && run.firstAudioMs > thresholds.firstAudioMs;
	const limited = Boolean(run.failed && run.rateLimited);
	const rateLimited = bump(p.rateLimited, limited);
	const state = {
		slow: bump(p.slow, slowNow),
		faceDown: bump(p.faceDown, run.faceDown),
		voiceFallback: bump(p.voiceFallback, run.voiceFallback),
		brainFallback: bump(p.brainFallback, run.brainFallback),
		failures: bump(p.failures, Boolean(run.failed) && !limited),
		rateLimited,
		backoffUntil: limited
			? new Date(Date.parse(at) + Math.min(BACKOFF_MAX_H, 2 ** (rateLimited - 1)) * 3600_000).toISOString()
			: null,
		alerting: [],
		history: [{ at, ...run }, ...(p.history || [])].slice(0, HISTORY),
	};

	const alerts = [];
	const raise = (key, severity, title, detail) => {
		state.alerting.push(key);
		alerts.push({ severity, signature: `digital-human-monitor:${key}`, title, detail });
	};
	const facts = `first audio ${run.firstAudioMs ?? '-'} ms, turn ${run.totalMs ?? '-'} ms${run.error ? `, first error ${run.error}` : ''}`;

	if (limited) {
		if (rateLimited >= 2)
			raise(
				'rate_limited',
				'warn',
				'Digital human monitor: rate-limited',
				`The hourly round trip was refused by a rate limit ${rateLimited} times in a row (${facts}); it is backing off until ${state.backoffUntil}. Set DIGITAL_HUMAN_KIOSK_KEY so the probe uses the booth bucket.`,
			);
	} else if (run.failed) {
		raise(
			`failed:${run.failed}`,
			'critical',
			`Digital human: a visitor's turn fails at ${run.failed}`,
			`The hourly round trip on /audio2face failed at stage "${run.failed}" (${facts}). ${state.failures} failed run(s) in a row. Rehearse and recover with docs/digital-human-booth.md.`,
		);
	}
	if (state.slow >= thresholds.slowRuns) {
		raise(
			'slow',
			'warn',
			'Digital human: first audio is slow',
			`First audio took ${run.firstAudioMs} ms (threshold ${thresholds.firstAudioMs} ms) on ${state.slow} runs in a row. ${facts}.`,
		);
	}
	if (state.faceDown >= thresholds.faceDownRuns) {
		raise(
			'face',
			'warn',
			'Digital human: Audio2Face is not animating the face',
			`No Audio2Face-3D frames on ${state.faceDown} runs in a row; the mouth is following the audio instead. ${facts}.`,
		);
	}
	if (state.voiceFallback >= thresholds.voiceFallbackRuns) {
		raise(
			'voice',
			'warn',
			'Digital human: the Magpie stream lane keeps failing',
			`The clip lane spoke on ${state.voiceFallback} runs in a row because the streamed voice failed. ${facts}.`,
		);
	}
	if (state.brainFallback >= thresholds.brainFallbackRuns) {
		raise(
			'brain',
			'warn',
			`Digital human: ${DIGITAL_HUMAN_LLM.label} keeps failing`,
			`The default model chain answered on ${state.brainFallback} runs in a row because the pinned model failed before its first token. ${facts}.`,
		);
	}

	const healthy = !run.failed && state.alerting.length === 0;
	if (healthy && (p.alerting || []).length) {
		alerts.push({
			severity: 'info',
			signature: 'digital-human-monitor:recovered',
			title: 'Digital human: recovered',
			detail: `The hourly round trip is healthy again after: ${p.alerting.join(', ')}. ${facts}.`,
		});
	}
	return { state, alerts };
}

/** True while a rate-limit backoff is in force: the cron skips this tick. */
export function inBackoff(state, now = Date.now()) {
	const until = Date.parse(state?.backoffUntil || '');
	return Number.isFinite(until) && until > now;
}
