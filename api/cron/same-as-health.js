// @ts-check
// GET /api/cron/same-as-health: once a day, fetch every official profile the
// schema.org Organization publishes in its sameAs (data/listings.json, entries
// flagged same_as with status live) and page ops when one is no longer ours.
//
// The sameAs array is written into the pages at build time, so a profile only
// leaves it when someone runs `npm run listings:verify`. Until then a deleted,
// renamed or hijacked account keeps being declared as three.ws on every page.
// This cron is the reminder, not the fix: the fix is a verify, a build and a
// deploy, and the alert says so.
//
//   gone          404 or 410. Pages once per profile (signature dedup).
//   inconclusive  blocked, errored or rendered client side. Many directories
//                 answer automated fetches with 403, so one bad day is noise;
//                 INCONCLUSIVE_ALERT_AFTER consecutive days pages, then once a
//                 week while it lasts.
//   manual        entries flagged manual (a marketplace that 403s every bot)
//                 are never fetched; they are listed in the response for a
//                 person to check.
//
// Runbook: docs/ops/bing-and-indexnow.md, "Organization sameAs".

import { readFileSync } from 'node:fs';
import { cacheGet, cacheSet } from '../_lib/cache.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sameAsEntries, verifyListing } from '../_lib/listings-verify.js';

/** Consecutive inconclusive days before a profile pages. */
export const INCONCLUSIVE_ALERT_AFTER = 3;
/** While a profile stays inconclusive, page again every this many days. */
const INCONCLUSIVE_REPEAT_DAYS = 7;
const STREAK_TTL_S = 10 * 24 * 60 * 60;
const streakKey = (id) => `same-as:inconclusive:${id}`;

function loadListings() {
	return JSON.parse(readFileSync(new URL('../../data/listings.json', import.meta.url), 'utf8'));
}

const fixSteps = (id) =>
	`Confirm in a browser, then: npm run listings:verify -- --id ${id} && npm run listings:build, and deploy so the profile leaves the Organization sameAs.`;

export default wrapCron(async (req, res) => {
	if (!method(req, res, 'GET')) return;
	if (!requireCron(req, res)) return;

	const published = sameAsEntries(loadListings());
	const manual = published.filter((e) => e.manual);
	const toFetch = published.filter((e) => !e.manual);
	const results = await Promise.all(toFetch.map(async (e) => ({ e, r: await verifyListing(e) })));

	const gone = [];
	const inconclusive = [];
	let healthy = 0;
	for (const { e, r } of results) {
		if (r.ok === true) {
			healthy++;
			await cacheSet(streakKey(e.id), 0, STREAK_TTL_S);
			continue;
		}
		if (r.ok === false) {
			gone.push(e.id);
			await sendOpsAlert(`Official profile gone: ${e.name}`, `${e.verify_url || e.url} answered: ${r.note}.\n${fixSteps(e.id)}`, {
				severity: 'warn',
				signature: `same-as-gone:${e.id}`,
			});
			continue;
		}
		const streak = (Number(await cacheGet(streakKey(e.id))) || 0) + 1;
		await cacheSet(streakKey(e.id), streak, STREAK_TTL_S);
		inconclusive.push({ id: e.id, note: r.note, streak });
		const due = streak >= INCONCLUSIVE_ALERT_AFTER && (streak - INCONCLUSIVE_ALERT_AFTER) % INCONCLUSIVE_REPEAT_DAYS === 0;
		if (due) {
			await sendOpsAlert(
				`Official profile unverifiable for ${streak} days: ${e.name}`,
				`${e.verify_url || e.url}: ${r.note}. It is still published in the Organization sameAs.\n${fixSteps(e.id)}`,
				{ severity: 'warn', signature: `same-as-inconclusive:${e.id}` },
			);
		}
	}

	return json(res, 200, {
		ok: true,
		checked: toFetch.length,
		healthy,
		gone,
		inconclusive,
		manual: manual.map((e) => e.id),
	});
});
