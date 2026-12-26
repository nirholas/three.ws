// "3D generation" panel for the dashboard overview and billing pages.
//
// Three facts in one compact panel: is free generation up right now, how much
// of the hourly free allowance is left, and what the last week came to. The
// status line is the one the Forge shows (src/forge-free-status.js), so it is
// still there when the usage numbers cannot be loaded.
//
// Data: GET /api/forge/usage, GET /api/forge?status=1.

import { esc, relTime } from '../api.js';
import { mountFreeStatus } from '../../forge-free-status.js';

const USAGE_URL = '/api/forge/usage';
// Coming back to the tab (from the Forge, usually) re-reads the numbers, but
// not on every glance.
const STALE_MS = 60_000;
const LOW_SHARE = 0.2;

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function allowanceHTML(free) {
	if (!free) return '<p class="gu-note">Your free allowance could not be read just now.</p>';
	const { limit, remaining } = free;
	const pct = limit > 0 ? Math.round((remaining / limit) * 100) : 0;
	const level = remaining === 0 ? 'out' : remaining / limit <= LOW_SHARE ? 'low' : 'ok';
	return `
		<div class="gu-head">
			<span id="gu-free-label">Free generations left this hour</span>
			<span class="gu-val"><strong>${remaining.toLocaleString()}</strong> of ${limit.toLocaleString()}</span>
		</div>
		<div class="gu-bar" role="meter" aria-labelledby="gu-free-label" aria-valuemin="0" aria-valuemax="${limit}"
			aria-valuenow="${remaining}" aria-valuetext="${remaining} of ${limit} left">
			<span class="gu-fill gu-fill-${level}" style="width:${pct}%"></span>
		</div>
		${level === 'out' ? '<p class="gu-note">You have used this hour\'s free generations. More open up within the hour.</p>' : ''}`;
}

function activityHTML(recent) {
	if (!recent) return '<p class="gu-note">Your recent generations could not be read just now.</p>';
	const { finished, running, failed, window_days: days, last_at: lastAt } = recent;
	if (!finished && !running && !failed) {
		return `<p class="gu-note">No generations in the last ${days} days. <a href="/forge">Make a 3D model</a></p>`;
	}
	const parts = [
		`${plural(finished, 'model', 'models')} made`,
		running ? `${running.toLocaleString()} running` : '',
		failed ? `${failed.toLocaleString()} failed` : '',
	].filter(Boolean);
	const last = lastAt ? ` Latest started ${esc(relTime(lastAt))}.` : '';
	return `<p class="gu-note">Last ${days} days: ${parts.join(', ')}.${last} <a href="/mine">Your models</a></p>`;
}

const usageHTML = (usage) => allowanceHTML(usage.free) + activityHTML(usage.recent);

const UNAVAILABLE_HTML = `
	<p class="gu-note" role="status">Your usage could not be loaded.
		<button type="button" class="gu-retry" data-gu-retry>Try again</button></p>`;

async function readUsage(headers) {
	const res = await fetch(USAGE_URL, { credentials: 'include', headers: { accept: 'application/json', ...headers } });
	if (!res.ok) throw new Error(`usage answered ${res.status}`);
	return res.json();
}

// A $THREE holder's free ceiling is higher once their tier pass is presented,
// the same header the Forge sends. Null when there is nothing to lift. The tier
// is read first because the server refuses a pass to an account with no wallet.
// Never opens a wallet prompt.
async function holderHeaders() {
	const { getAccess, getTierPass, attachTierPass } = await import('../../three-access.js');
	if (!((await getAccess())?.tier?.level > 0)) return null;
	return (await getTierPass()) ? attachTierPass({}) : null;
}

/** Fill `host` with the panel and keep it current. Returns a function that stops it. */
export function mountGenerationUsage(host) {
	injectStyles();
	host.innerHTML = `
		<section class="dn-panel gu-panel" aria-label="3D generation">
			<div class="gu-top">
				<div class="dn-panel-title">3D generation</div>
				<a class="dn-btn gu-open" href="/forge">Open Forge</a>
			</div>
			<div class="forge-free-status gu-status"></div>
			<div data-gu-body aria-busy="true">
				<div class="dn-skeleton" style="height:12px;width:55%;margin-bottom:9px"></div>
				<div class="dn-skeleton" style="height:6px;width:100%;margin-bottom:11px"></div>
				<div class="dn-skeleton" style="height:12px;width:70%"></div>
			</div>
		</section>`;
	const body = host.querySelector('[data-gu-body]');
	const stopStatus = mountFreeStatus(host.querySelector('.gu-status'));
	let holder = false;
	let loadedAt = 0;
	let stopped = false;
	let latest = 0;

	async function load() {
		const mine = ++latest;
		loadedAt = Date.now();
		// The pass is short-lived, so it is asked for on every read (it is cached).
		const usage = await (holder ? holderHeaders() : Promise.resolve(null)).then(readUsage).catch(() => null);
		if (stopped || mine !== latest) return;
		body.removeAttribute('aria-busy');
		body.innerHTML = usage && (usage.free || usage.recent) ? usageHTML(usage) : UNAVAILABLE_HTML;
	}

	const onClick = (e) => {
		if (e.target.closest('[data-gu-retry]')) load();
	};
	const onVisible = () => {
		if (!document.hidden && Date.now() - loadedAt >= STALE_MS) load();
	};
	host.addEventListener('click', onClick);
	document.addEventListener('visibilitychange', onVisible);

	load();
	holderHeaders()
		.then((h) => {
			if (!h || stopped) return;
			holder = true;
			load();
		})
		.catch((err) => console.warn('[dashboard] holder tier check failed:', err?.message));

	return () => {
		stopped = true;
		stopStatus();
		host.removeEventListener('click', onClick);
		document.removeEventListener('visibilitychange', onVisible);
	};
}

function injectStyles() {
	if (document.getElementById('gu-styles')) return;
	const s = document.createElement('style');
	s.id = 'gu-styles';
	s.textContent = `
		.gu-panel { padding: 16px 18px; }
		.gu-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
		.gu-top .dn-panel-title { margin: 0; }
		.gu-open { flex-shrink: 0; padding: 5px 11px; font-size: 12px; }
		.gu-status { min-height: 0; margin-bottom: 12px; }
		.gu-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 12.5px; color: var(--nxt-ink-dim); }
		.gu-val { white-space: nowrap; font-variant-numeric: tabular-nums; }
		.gu-val strong { color: var(--nxt-ink); font-weight: 600; }
		.gu-bar { height: 6px; margin-top: 7px; border-radius: var(--nxt-radius-pill); background: var(--nxt-accent-soft); overflow: hidden; }
		.gu-fill { display: block; height: 100%; border-radius: inherit; background: var(--nxt-success); transition: width var(--duration-base, 200ms) ease; }
		.gu-fill-low { background: var(--nxt-warn); }
		.gu-fill-out { background: var(--nxt-danger); }
		.gu-note { margin: 10px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--nxt-ink-dim); }
		.gu-note a, .gu-retry { color: var(--nxt-ink); text-decoration: underline; text-underline-offset: 2px; }
		.gu-retry { padding: 0; border: 0; background: none; font: inherit; cursor: pointer; }
		.gu-note a:hover, .gu-retry:hover { text-decoration-thickness: 2px; }
		.gu-note a:active, .gu-retry:active { opacity: 0.8; }
		.gu-note a:focus-visible, .gu-retry:focus-visible { outline: 2px solid var(--nxt-accent); outline-offset: 2px; border-radius: 2px; }
		@media (prefers-reduced-motion: reduce) { .gu-fill { transition: none; } }
	`;
	document.head.appendChild(s);
}
