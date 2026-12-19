// three.ws uptime probe: a Cloudflare Worker on a cron trigger that checks the
// site from outside the production server and emails (and optionally sends a
// Telegram message) when it stops answering 200, while it stays down, and when
// it comes back. The app's own alerts run inside the app, so a full outage
// alerted nobody on 2026-12-12 (docs/ops/outage-2026-12-12.md). This is the
// watcher that does not share the server's fate.
//
// Bindings (set by deploy.mjs):
//   STATE                   KV namespace holding the last known state
//   TARGETS                 comma-separated URLs that must answer 200
//   RESEND_API_KEY          secret, the platform's Resend key
//   ALERT_EMAILS            secret, comma-separated recipients
//   EMAIL_FROM              optional sender, default "three.ws <notifications@three.ws>"
//   TELEGRAM_BOT_TOKEN      optional secret
//   TELEGRAM_ALERTS_CHAT_ID optional secret, a private ops chat

const STATE_KEY = 'state';
const CHECK_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 20_000;
export const REALERT_MS = 60 * 60 * 1000;

/** Format a duration in ms as "3 h 4 min" or "52 s". */
export function formatDuration(ms) {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m} min`;
	const h = Math.floor(m / 60);
	return `${h} h ${m % 60} min`;
}

/**
 * Decide the next state and which notice (if any) to send.
 * @param {null | {status: 'up'|'down', since: string, lastNotified: string|null, announced: boolean}} prev
 * @param {{ok: boolean, detail: string}} result
 * @param {number} now epoch ms
 * @param {boolean} canNotify whether any alert channel is configured
 * @returns {{state: object, notice: null | 'watching' | 'down' | 'still-down' | 'up'}}
 */
export function nextState(prev, result, now, canNotify) {
	const iso = new Date(now).toISOString();
	const status = result.ok ? 'up' : 'down';
	const base = { status, lastCheck: iso, detail: result.detail };

	if (!prev || !prev.announced) {
		const since = prev && prev.status === status ? prev.since : iso;
		return {
			state: { ...base, since, lastNotified: canNotify ? iso : null, announced: canNotify },
			notice: canNotify ? 'watching' : null,
		};
	}
	if (prev.status === 'up' && status === 'down') {
		return { state: { ...base, since: iso, lastNotified: iso, announced: true }, notice: 'down' };
	}
	if (prev.status === 'down' && status === 'up') {
		return { state: { ...base, since: iso, lastNotified: iso, announced: true, downSince: prev.since }, notice: 'up' };
	}
	if (status === 'down') {
		const last = prev.lastNotified ? Date.parse(prev.lastNotified) : 0;
		if (now - last >= REALERT_MS) {
			return { state: { ...base, since: prev.since, lastNotified: iso, announced: true }, notice: 'still-down' };
		}
	}
	return { state: { ...base, since: prev.since, lastNotified: prev.lastNotified, announced: true }, notice: null };
}

/** The subject and body for a notice. */
export function message(notice, state, targets, now) {
	const where = targets.join(', ');
	switch (notice) {
		case 'down':
			return { subject: 'three.ws is DOWN', body: `${where} stopped answering 200 at ${state.since}.\n\n${state.detail}\n\nRunbook: docs/ops/oracle-production.md, "If the site is down".` };
		case 'still-down':
			return { subject: `three.ws still down (${formatDuration(now - Date.parse(state.since))})`, body: `${where} has not answered 200 since ${state.since}.\n\n${state.detail}` };
		case 'up':
			return { subject: 'three.ws is back up', body: `${where} answers 200 again after ${formatDuration(now - Date.parse(state.downSince))} down.` };
		case 'watching':
			return { subject: 'three.ws uptime probe is watching', body: `Checking ${where} every 5 minutes from Cloudflare, outside the production server. Right now: ${state.status.toUpperCase()} (${state.detail}). You will get a message when it goes down, every hour while it stays down, and when it recovers.` };
		default:
			return null;
	}
}

export function parseList(value) {
	return String(value || '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

async function checkOnce(url) {
	const probe = new URL(url);
	// A fresh query string keeps the Cloudflare cache from answering for a dead origin.
	probe.searchParams.set('_uptime', String(Date.now()));
	try {
		const res = await fetch(probe, {
			redirect: 'manual',
			signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
			headers: { 'user-agent': 'three-ws-uptime-probe/1', 'cache-control': 'no-cache' },
		});
		const ray = res.headers.get('cf-ray') || '';
		return { ok: res.status === 200, detail: `${url} answered ${res.status}${ray ? ` (cf-ray ${ray})` : ''}` };
	} catch (err) {
		return { ok: false, detail: `${url} failed: ${err && err.name === 'TimeoutError' ? `no answer in ${CHECK_TIMEOUT_MS / 1000} s` : String(err && err.message ? err.message : err)}` };
	}
}

async function checkAll(targets) {
	const results = await Promise.all(targets.map(checkOnce));
	const failed = results.filter((r) => !r.ok);
	return { ok: failed.length === 0, detail: (failed.length ? failed : results).map((r) => r.detail).join('; ') };
}

/** One check with a single retry, so a blip shorter than ~20 s does not page anyone. */
export async function probe(targets, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
	const first = await checkAll(targets);
	if (first.ok) return first;
	await sleep(RETRY_DELAY_MS);
	return checkAll(targets);
}

function channels(env) {
	return {
		email: env.RESEND_API_KEY && parseList(env.ALERT_EMAILS).length ? parseList(env.ALERT_EMAILS) : null,
		telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ALERTS_CHAT_ID ? true : false,
	};
}

async function send(env, msg) {
	const ch = channels(env);
	const sent = [];
	if (ch.email) {
		const res = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
			body: JSON.stringify({ from: env.EMAIL_FROM || 'three.ws <notifications@three.ws>', to: ch.email, subject: msg.subject, text: msg.body }),
		});
		if (res.ok) sent.push('email');
		else console.log(`resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
	}
	if (ch.telegram) {
		const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ chat_id: env.TELEGRAM_ALERTS_CHAT_ID, text: `${msg.subject}\n\n${msg.body}`, disable_web_page_preview: true }),
		});
		if (res.ok) sent.push('telegram');
		else console.log(`telegram ${res.status}: ${(await res.text()).slice(0, 300)}`);
	}
	return sent;
}

export default {
	async scheduled(_event, env) {
		const targets = parseList(env.TARGETS);
		if (!targets.length) throw new Error('TARGETS is empty');
		const prev = await env.STATE.get(STATE_KEY, 'json');
		const result = await probe(targets);
		const now = Date.now();
		const ch = channels(env);
		const { state, notice } = nextState(prev, result, now, Boolean(ch.email || ch.telegram));
		if (notice) {
			const sent = await send(env, message(notice, state, targets, now));
			state.lastNoticeSent = sent;
			// Nothing delivered: clear the mark so the next run tries again.
			if (!sent.length) {
				state.lastNotified = null;
				if (notice === 'watching') state.announced = false;
			}
		}
		await env.STATE.put(STATE_KEY, JSON.stringify(state));
		console.log(JSON.stringify({ status: state.status, notice, detail: state.detail }));
	},
};
