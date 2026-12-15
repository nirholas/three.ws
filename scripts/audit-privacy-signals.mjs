#!/usr/bin/env node
// Proves, in a real browser, that the site keeps its tracking promises:
//
//   no choice       nothing tracks before the visitor decides
//   refused         nothing tracks after "Reject"
//   GPC             nothing tracks while Global Privacy Control is on
//   GPC + accepted  the live signal beats an "Accept" stored earlier
//                   (California, 11 CCR 7025: the signal wins over a site setting)
//
//   npm run audit:privacy                                  production, key pages
//   npm run audit:privacy -- --base http://localhost:3000
//   npm run audit:privacy -- --pages /,/forge,/report --wait 8000
//
// Two ways to track are checked: requests and storage. Analytics here goes
// through our own /ingest path so ad blockers leave it alone, so looking for
// other companies' hosts would miss it. As a control, the run first accepts
// analytics and expects to see it start. A page that carries the analytics loader
// but shows nothing even then is reported as "not proven", never as a pass.
//
// Every tracking request is counted and then blocked, so a run leaves nothing in
// the analytics. The site skips analytics for automated browsers, so this one
// does not announce itself as automated. It cannot see what our servers do with
// a request after it arrives.
//
// Exit codes: 0 every promise held, 1 something tracked, 2 usage error or no
// page could be checked.

import { pathToFileURL } from 'node:url';

export const CONSENT_KEY = 'threews:cookie-consent';
const DEFAULT_PAGES = ['/', '/forge', '/create', '/instant', '/report', '/legal/privacy'];

// Analytics, advertising, session replay and tag managers.
const TRACKER_HOSTS =
	/(?:^|\.)(?:posthog\.com|google-analytics\.com|googletagmanager\.com|googlesyndication\.com|doubleclick\.net|googleadservices\.com|facebook\.net|facebook\.com|analytics\.tiktok\.com|ads-twitter\.com|analytics\.twitter\.com|t\.co|linkedin\.com|licdn\.com|snapchat\.com|sc-static\.net|hotjar\.com|hotjar\.io|clarity\.ms|fullstory\.com|mouseflow\.com|segment\.com|segment\.io|mixpanel\.com|amplitude\.com|heapanalytics\.com|plausible\.io|cloudflareinsights\.com|criteo\.com|taboola\.com|outbrain\.com|adnxs\.com|rubiconproject\.com|scorecardresearch\.com|quantserve\.com|redditstatic\.com|pinimg\.com|bat\.bing\.com)$/i;
const TRACKER_STORAGE = /^(?:ph_|__ph_|_ga|_gid|_gcl|_fbp|_fbc|_hj|_clck|_clsk|mp_|amplitude|ajs_|_tt_|_uet)/;

/** Whether a request is tracking, given the site's own origin. */
export function isTracker(url, origin) {
	const u = new URL(url);
	if (u.origin === new URL(origin).origin) return /^\/ingest(?:\/|$)/.test(u.pathname);
	return TRACKER_HOSTS.test(u.hostname);
}

export const isTrackerStorage = (key) => TRACKER_STORAGE.test(key);

export const SCENARIOS = [
	{ id: 'control', label: 'accepted (control)', consent: 'granted', gpc: false, expectTracking: true },
	{ id: 'none', label: 'no choice', consent: null, gpc: false },
	{ id: 'refused', label: 'refused', consent: 'denied', gpc: false },
	{ id: 'gpc', label: 'GPC', consent: null, gpc: true },
	{ id: 'gpc-accepted', label: 'GPC + accepted earlier', consent: 'granted', gpc: true },
];

async function visit(browser, base, path, scenario, wait) {
	const context = await browser.newContext({ extraHTTPHeaders: scenario.gpc ? { 'sec-gpc': '1' } : {} });
	try {
		await context.addInitScript(
			({ key, consent, gpc }) => {
				Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
				if (gpc) Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true });
				if (consent) localStorage.setItem(key, JSON.stringify({ analytics: consent, ts: new Date().toISOString(), v: 1 }));
			},
			{ key: CONSENT_KEY, consent: scenario.consent, gpc: scenario.gpc },
		);
		const page = await context.newPage();
		const hits = new Set();
		await page.route(
			(url) => /^https?:$/.test(url.protocol) && isTracker(url.href, base),
			(route) => {
				const url = new URL(route.request().url());
				hits.add(`${url.hostname}${url.pathname.split('/').slice(0, 3).join('/')}`);
				return route.abort();
			},
		);
		const res = await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
		if (!res || res.status() >= 400) throw new Error(`HTTP ${res?.status() ?? 'none'}`);
		// Analytics starts when the page is idle, or on the first interaction.
		await page.mouse.move(40, 40);
		await page.mouse.wheel(0, 300);
		await page.waitForTimeout(wait);
		const keys = await page.evaluate(() => Object.keys(localStorage));
		const cookies = (await context.cookies()).map((c) => c.name);
		for (const k of [...keys, ...cookies]) if (isTrackerStorage(k)) hits.add(`stored ${k.replace(/phc_[A-Za-z0-9]+/, 'phc')}`);
		const loader = await page.evaluate(() => typeof window.__threewsStartAnalytics === 'function');
		return { hits: [...hits], loader };
	} finally {
		await context.close();
	}
}

/** Turn the raw hits for one page into verdicts. */
export function judge(results) {
	const control = results.control;
	// Proven when accepting starts analytics, or when the page has none to start.
	const proven = Boolean(control?.hits) && (control.hits.length > 0 || !control.loader);
	const note = control?.hits && !control.loader ? 'this page loads no analytics' : '';
	return SCENARIOS.filter((s) => !s.expectTracking).map((s) => {
		const hits = results[s.id]?.hits;
		if (!hits) return { id: s.id, label: s.label, verdict: 'error', detail: String(results[s.id]) };
		if (hits.length) return { id: s.id, label: s.label, verdict: 'TRACKED', detail: hits.join(', ') };
		return { id: s.id, label: s.label, verdict: proven ? 'ok' : 'not proven', detail: proven ? note : 'analytics did not start even when accepted' };
	});
}

async function main(argv) {
	const opt = (name, fallback) => {
		const i = argv.indexOf(`--${name}`);
		return i < 0 ? fallback : argv[i + 1];
	};
	const base = opt('base', 'https://three.ws');
	const pages = String(opt('pages', DEFAULT_PAGES.join(','))).split(',').map((p) => p.trim()).filter(Boolean);
	const wait = Number(opt('wait', 6000));
	if (!URL.canParse(base) || !pages.length || !(wait >= 500 && wait <= 60_000)) {
		console.error('audit-privacy-signals: --base must be a URL, --pages a comma-separated list, --wait 500 to 60000');
		return 2;
	}
	const { chromium } = await import('playwright');
	const browser = await chromium.launch();
	let tracked = 0;
	let checked = 0;
	try {
		for (const path of pages) {
			const results = {};
			for (const s of SCENARIOS) {
				results[s.id] = await visit(browser, base, path, s, wait).catch((err) => String(err?.message || err).split('\n')[0]);
			}
			console.log(`\n${path}`);
			for (const v of judge(results)) {
				if (v.verdict === 'TRACKED') tracked += 1;
				if (v.verdict === 'ok') checked += 1;
				console.log(`  ${v.label.padEnd(24)} ${v.verdict}${v.detail ? `: ${v.detail}` : ''}`);
			}
		}
	} finally {
		await browser.close();
	}
	console.log(`\n${tracked ? `${tracked} check(s) found tracking that should not be there.` : checked ? `${checked} check(s) held.` : 'Nothing could be proven.'}`);
	return tracked ? 1 : checked ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
