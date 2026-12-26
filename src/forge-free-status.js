// The free generation status line: is it up, and what to do about it.
//
// Fills every <div data-forge-free-status> on the page from
// GET /api/forge?status=1 and keeps it current while the tab is in view. It
// loads on its own rather than through src/forge.js, so the line still answers
// when the engine catalog, or the composer itself, does not.

import { t as ft, onLocaleChange } from './forge-i18n.js';
import { freeStatusCopy, FREE_STATUS_CODES } from './forge-free-status-copy.js';
import { LOCAL_FORGE_HREF, localOfferLabel, statusHasNoFreeLane } from './forge-local-offer.js';
import { announcePolite } from './forge-sr.js';
import './forge-free-status.css';

const STATUS_URL = '/api/forge?status=1';
const REFRESH_MS = 120_000;
const TIMEOUT_MS = 20_000;

const TONE = Object.freeze({ healthy: 'ok', degraded: 'warn', unavailable: 'bad' });

/** The status body, or null when it could not be read. */
export async function readFreeStatus({ fetchImpl = globalThis.fetch } = {}) {
	try {
		const res = await fetchImpl(STATUS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (!res.ok) return null;
		const body = await res.json();
		return TONE[body?.state] && FREE_STATUS_CODES.includes(body.code) ? body : null;
	} catch {
		return null;
	}
}

// Where the advice can be followed, when that is not already on this page.
// With no free engine for a photo, building it on this computer is the main way on.
function nextStepLink(status) {
	const { code } = status || {};
	if (code === 'text_only' || statusHasNoFreeLane(status, 'photo')) {
		return { href: LOCAL_FORGE_HREF, label: localOfferLabel(), local: true };
	}
	if (code === 'photos_only' && !document.querySelector('[data-mode="image"]')) {
		return { href: '/forge?mode=image', label: ft('forge.status.open_photos', 'Use a photo') };
	}
	return null;
}

function paint(el, status) {
	const checking = status === undefined;
	const code = status?.code || 'unknown';
	const copy = checking
		? { headline: ft('forge.status.checking', 'Checking free generation…'), advice: '' }
		: freeStatusCopy(code);
	const link = checking ? null : nextStepLink(status);

	const dot = document.createElement('span');
	dot.className = 'ffs-dot';
	dot.setAttribute('aria-hidden', 'true');
	const headline = document.createElement('strong');
	headline.className = 'ffs-headline';
	headline.textContent = copy.headline;
	const advice = document.createElement('span');
	advice.className = 'ffs-advice';
	advice.textContent = copy.advice;
	if (link) {
		const a = document.createElement('a');
		a.href = link.href;
		a.textContent = link.label;
		if (link.local) {
			a.className = 'local-offer-btn';
			a.dataset.localGenerate = '';
		}
		advice.append(' ', a);
	}
	el.dataset.tone = checking ? 'checking' : TONE[status?.state] || 'unknown';
	el.replaceChildren(dot, headline, ' ', advice);
	return `${copy.headline} ${copy.advice}`;
}

/** Start one status line. Returns a function that stops it. */
export function mountFreeStatus(el, { fetchImpl, refreshMs = REFRESH_MS } = {}) {
	let status; // undefined while the first check runs, null when it failed
	let checkedAt = 0;
	let timer = null;
	let checking = false;
	let stopped = false;

	async function check() {
		clearTimeout(timer);
		if (stopped || checking || document.hidden) return;
		checking = true;
		const next = await readFreeStatus({ fetchImpl });
		checking = false;
		if (stopped) return;
		const first = status === undefined;
		const changed = first || next?.code !== status?.code;
		status = next;
		checkedAt = Date.now();
		if (changed) {
			const words = paint(el, status);
			// Read out a change, never the first answer: that one is in the page.
			if (!first) announcePolite(words);
		}
		timer = setTimeout(check, refreshMs);
	}
	const onVisible = () => {
		if (!document.hidden && Date.now() - checkedAt >= refreshMs) check();
	};

	paint(el, status);
	document.addEventListener('visibilitychange', onVisible);
	const offLocale = onLocaleChange(() => paint(el, status));
	check();
	return () => {
		stopped = true;
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', onVisible);
		offLocale();
	};
}

for (const el of document.querySelectorAll('[data-forge-free-status]')) mountFreeStatus(el);
