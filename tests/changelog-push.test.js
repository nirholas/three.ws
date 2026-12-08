import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	entryKey,
	pendingEntries,
	formatTelegramMessage,
	formatXPost,
	formatXPostCompact,
	weightedLength,
	xLength,
	classifyXError,
	backfillHash,
	backfillProvenance,
	loadXBackfill,
	loadXPriority,
	planXTick,
	postingWindowAt,
	publishXPost,
	xLaneConfig,
	xFilterReason,
	xPriority,
	loadXFilter,
	pushTelegramLane,
	pushXLane,
} from '../api/_lib/changelog-push.js';

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

const entry = (over = {}) => ({
	date: day(0),
	title: 'A test release',
	summary: 'Something shipped.',
	tags: ['feature'],
	...over,
});

describe('entryKey', () => {
	it('is date:title', () => {
		expect(entryKey({ date: '2026-07-16', title: 'X' })).toBe('2026-07-16:X');
	});
});

describe('pendingEntries', () => {
	it('filters posted, launches, and entries older than the cutoff', () => {
		const feed = {
			entries: [
				entry({ title: 'fresh' }),
				entry({ title: 'already posted' }),
				entry({ title: 'a launch', type: 'launch' }),
				entry({ title: 'ancient', date: day(-30) }),
			],
		};
		const posted = new Set([`${day(0)}:already posted`]);
		const { pending, backlog } = pendingEntries(feed, posted, 10);
		expect(pending.map((e) => e.title)).toEqual(['fresh']);
		expect(backlog).toBe(1);
	});

	it('posts a repeated entry once, so a duplicated feed line is not a repeated announcement', () => {
		// The posted-set only suppresses entries sent on an earlier tick, so two
		// feed entries sharing one key both survive it and the send loop posts
		// each. data/changelog.json has carried such pairs.
		const feed = {
			entries: [entry({ title: 'shipped twice' }), entry({ title: 'shipped twice' }), entry({ title: 'other' })],
		};
		const { pending, backlog } = pendingEntries(feed, new Set(), 10);
		expect(pending.map((e) => e.title)).toEqual(['shipped twice', 'other']);
		expect(backlog).toBe(2);
	});

	it('sorts chronologically and slices oldest-first by default, newest-first with newestWin', () => {
		const feed = {
			entries: [
				entry({ title: 'today', date: day(0) }),
				entry({ title: 'yesterday', date: day(-1) }),
				entry({ title: 'two days ago', date: day(-2) }),
			],
		};
		const none = new Set();
		expect(pendingEntries(feed, none, 2).pending.map((e) => e.title)).toEqual(['two days ago', 'yesterday']);
		expect(pendingEntries(feed, none, 2, { newestWin: true }).pending.map((e) => e.title)).toEqual(['yesterday', 'today']);
	});
});

describe('formatTelegramMessage', () => {
	it('escapes HTML and carries the detail link, date, and hashtags', () => {
		const msg = formatTelegramMessage(entry({ title: 'A <b>bold</b> & brave release', tags: ['fix', 'infra'] }));
		expect(msg).toContain('A &lt;b&gt;bold&lt;/b&gt; &amp; brave release');
		expect(msg).toContain(`https://three.ws/changelog/${day(0)}-a-b-bold-b-brave-release`);
		expect(msg).toContain('#fix #infra');
		expect(msg).toContain(day(0));
	});
});

describe('formatXPost', () => {
	it('is the Telegram announcement in plain text without the Update: lead, with the permalink as the last URL', () => {
		const e = entry({ date: '2026-12-07', title: 'A motion with Loop off can be played again', summary: 'It stops on its last frame.', tags: ['fix'] });
		const t = formatXPost(e, { count: 6, compareUrl: 'https://github.com/nirholas/three.ws/compare/aaa...bbb' });
		expect(t).toBe(
			[
				'A motion with Loop off can be played again',
				'',
				'It stops on its last frame.',
				'',
				'shipped in 6 commits: https://github.com/nirholas/three.ws/compare/aaa...bbb',
				'',
				'https://three.ws/changelog/2026-12-07-a-motion-with-loop-off-can-be-played-again · 2026-12-07 · #fix',
			].join('\n'),
		);
		// X builds the link card from the last URL, which must be the three.ws page.
		expect(t.match(/https:\/\/\S+/g).at(-1)).toMatch(/^https:\/\/three\.ws\/changelog\//);
	});

	it('drops the commits line when the work behind the entry is unknown, and says commit for one', () => {
		expect(formatXPost(entry())).not.toContain('shipped in');
		expect(formatXPost(entry(), { count: 1, compareUrl: 'https://github.com/nirholas/three.ws/commit/abc' })).toContain('shipped in 1 commit: ');
	});
});

describe('formatXPostCompact', () => {
	it('keeps the full title and trims a long summary to 280 as X counts it', () => {
		const t = formatXPostCompact(entry({ summary: 'word '.repeat(200).trim() }));
		expect(t.startsWith('A test release\n\n')).toBe(true);
		expect(xLength(t)).toBeLessThanOrEqual(280);
		expect(t).toContain('…');
		expect(t).toMatch(/https:\/\/three\.ws\/changelog\/\S+$/);
	});

	it('leaves a short entry whole', () => {
		const t = formatXPostCompact(entry());
		expect(t).toContain('Something shipped.');
		expect(t).not.toContain('…');
		expect(weightedLength('a')).toBe(1);
	});
});

describe('backfill snapshot', () => {
	it('decodes a commit range and a single commit, and nothing else', () => {
		expect(backfillProvenance('5:00c953b818e3:f25b70e428e6')).toEqual({
			count: 5,
			compareUrl: 'https://github.com/nirholas/three.ws/compare/00c953b818e3...f25b70e428e6',
		});
		expect(backfillProvenance('1:f3b9ad656c50')).toEqual({ count: 1, compareUrl: 'https://github.com/nirholas/three.ws/commit/f3b9ad656c50' });
		expect(backfillProvenance(0)).toBeNull();
		expect(backfillProvenance(undefined)).toBeNull();
	});

	it('ships a snapshot whose values all decode', () => {
		const { through, entries } = loadXBackfill();
		expect(through).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(entries.size).toBeGreaterThan(1000);
		for (const [hash, value] of entries) {
			expect(hash).toMatch(/^[0-9a-f]{12}$/);
			if (value !== 0) expect(backfillProvenance(value)).not.toBeNull();
		}
	});
});

describe('xPriority', () => {
	const priority = loadXPriority();
	const plain = { tags: [], summary: 'Nothing special.' };

	it('ships rules that compile, each citing the volume study, and no weight for topics it found no effect for', () => {
		const raw = JSON.parse(readFileSync(join(process.cwd(), 'data', 'changelog-x-priority.json'), 'utf8'));
		expect(priority.rules.length).toBe(raw.rules.length);
		for (const r of raw.rules) expect(r.reason.length).toBeGreaterThan(20);
		expect(raw.source.report).toBe('docs/x-archive/trythreews-volume-impact.md');
		expect(raw.measuredNoEffect.length).toBeGreaterThan(0);
		// Naming the coin showed no clear volume effect, so it earns nothing on its own.
		expect(xPriority({ ...plain, title: 'Your $THREE holder tier now shows across the site' }, priority)).toBe(0);
	});

	it('scores a title match in full, a summary-only match at half, and a repair note as a penalty', () => {
		const inTitle = xPriority({ ...plain, title: 'Agents are now on a new partner network' }, priority);
		const inSummary = xPriority({ ...plain, title: 'Agents', summary: 'Now on a new partner network.' }, priority);
		expect(inTitle).toBeGreaterThan(0);
		expect(inTitle).toBe(2 * inSummary);
		expect(xPriority({ ...plain, title: 'Private worlds' }, priority)).toBe(0);
		expect(xPriority({ ...plain, title: 'Private worlds open again' }, priority)).toBeLessThan(0);
		expect(xPriority({ ...plain, title: 'Fixed private worlds' }, priority)).toBeLessThan(0);
	});

	it('adds the tag weights and the link bonus for a real page, not the changelog itself', () => {
		const base = { title: 'Private worlds', summary: 'x', tags: ['feature'] };
		const tagged = xPriority(base, priority);
		expect(tagged).toBe(priority.tags.feature.weight);
		expect(xPriority({ ...base, link: '/worlds' }, priority)).toBe(tagged + priority.linkBonus);
		expect(xPriority({ ...base, link: '/changelog' }, priority)).toBe(tagged);
	});

	it('ranks partner news over plain feature work, whatever the tags', () => {
		const partner = xPriority({ title: 'three.ws avatars are now listed in a partner catalog', summary: 'x', tags: ['improvement'] }, priority);
		const plainWork = xPriority({ title: 'Forge downloads open in Blender', summary: 'x', tags: ['feature', 'sdk'] }, priority);
		expect(partner).toBeGreaterThan(plainWork);
	});
});

describe('postingWindowAt', () => {
	const at = (iso) => Date.parse(iso);
	const us = [{ fromUtcHour: 15, toUtcHour: 18 }];

	it('opens at the start hour, closes at the end hour, and names the next opening', () => {
		expect(postingWindowAt(us, at('2026-12-08T15:00:00Z'))).toEqual({ open: true, openedAt: at('2026-12-08T15:00:00Z'), opensAt: at('2026-12-09T15:00:00Z') });
		expect(postingWindowAt(us, at('2026-12-08T17:59:00Z')).open).toBe(true);
		expect(postingWindowAt(us, at('2026-12-08T18:00:00Z'))).toEqual({ open: false, openedAt: null, opensAt: at('2026-12-09T15:00:00Z') });
		expect(postingWindowAt(us, at('2026-12-08T09:00:00Z')).opensAt).toBe(at('2026-12-08T15:00:00Z'));
	});

	it('runs a window past midnight when its end hour comes before its start', () => {
		const late = [{ fromUtcHour: 22, toUtcHour: 2 }];
		expect(postingWindowAt(late, at('2026-12-09T01:30:00Z'))).toMatchObject({ open: true, openedAt: at('2026-12-08T22:00:00Z') });
		expect(postingWindowAt(late, at('2026-12-09T02:00:00Z')).open).toBe(false);
	});
});

describe('planXTick', () => {
	const now = Date.parse('2026-12-08T16:00:00Z'); // inside the 15:00 to 18:00 UTC window
	const cfg = { dailyCap: 15, backfillDaily: 5, liveDaily: 10 };
	const filter = loadXFilter();
	const priority = loadXPriority();
	const anyHour = { ...priority, windows: [], burstGapMs: 0 };
	const old = (title, date = '2026-07-01', over = {}) => ({ date, title, summary: 'Old work.', tags: ['fix'], ...over });
	const fresh = (title, over = {}) => ({ date: '2026-12-08', title, summary: 'New work.', tags: ['fix'], ...over });
	const snapshotOf = (...entries) => ({ through: '2026-12-02', entries: new Map(entries.map((e) => [backfillHash(e), 0])) });

	it('ships the posting window the study found, and a burst gap', () => {
		expect(priority.windows).toEqual([{ fromUtcHour: 15, toUtcHour: 18 }]);
		expect(priority.burstGapMs).toBe(20 * 60_000);
	});

	it('backfills only what Telegram carried, and breaks equal scores newest first', () => {
		const posted1 = old('first on telegram', '2026-06-01');
		const posted2 = old('second on telegram', '2026-07-01');
		const neverOnTelegram = old('never announced', '2026-05-01');
		const feed = { entries: [fresh('c'), fresh('b'), fresh('a'), fresh('z'), posted2, neverOnTelegram, posted1] };
		const plan = planXTick({ feed, state: {}, cfg, filter, backfill: snapshotOf(posted1, posted2), priority, now });
		expect(plan.live.map((e) => e.title)).toEqual(['c', 'b', 'a']);
		expect(plan.backfill.map((e) => e.title)).toEqual(['second on telegram']);
		expect(plan.backlog).toEqual({ live: 4, backfill: 2 });
	});

	it('posts the highest score first in both shares, whatever the date', () => {
		const oldPartner = old('Agents are now verified on a partner directory', '2026-06-18', { tags: ['feature'] });
		const oldFeature = old('Traders can price the latency of their calls', '2026-09-03', { tags: ['feature'] });
		const newerPlain = old('Docs pages load faster', '2026-11-20', { tags: ['improvement'] });
		const feed = {
			entries: [
				fresh('A crash on the settings page no longer happens'),
				fresh('three.ws now on a partner storefront', { tags: ['feature'] }),
				newerPlain,
				oldFeature,
				oldPartner,
			],
		};
		const backfill = snapshotOf(oldPartner, oldFeature, newerPlain);
		const plan = planXTick({ feed, state: {}, cfg: { ...cfg, liveDaily: 1 }, filter, backfill, priority, now });
		expect(plan.live.map((e) => e.title)).toEqual(['three.ws now on a partner storefront']);
		expect(plan.backfillQueue.map((e) => e.title)).toEqual([oldPartner.title, oldFeature.title, newerPlain.title]);
		expect(plan.backfill).toEqual([oldPartner]);
	});

	it('treats everything from `through` on as Telegram-posted, and ages skipped live entries into the backfill', () => {
		const workerEra = old('worker posted this', '2026-12-03');
		const plan = planXTick({ feed: { entries: [workerEra] }, state: {}, cfg, filter, backfill: snapshotOf(), priority, now });
		expect(plan.backfill.map((e) => e.title)).toEqual(['worker posted this']);
	});

	it('never repeats an entry, never posts launches, and keeps the safety filter', () => {
		const done = old('already on x');
		const feed = {
			entries: [
				fresh('launch page', { type: 'launch' }),
				fresh('security work', { tags: ['security'] }),
				fresh('wallet internals', { summary: 'The payer wallets now hold funds.' }),
				fresh('other coin', { summary: 'Quoting $ABC on the chart.' }),
				done,
			],
		};
		const plan = planXTick({ feed, state: { done: [backfillHash(done)] }, cfg, filter, backfill: snapshotOf(done), priority, now });
		expect(plan.live).toEqual([]);
		expect(plan.backfill).toEqual([]);
	});

	it('holds both shares outside the posting window and says when it opens', () => {
		const feed = { entries: [fresh('live one'), old('history')] };
		const backfill = snapshotOf(feed.entries[1]);
		const morning = Date.parse('2026-12-08T09:00:00Z');
		const plan = planXTick({ feed, state: {}, cfg, filter, backfill, priority, now: morning });
		expect(plan.live).toEqual([]);
		expect(plan.backfill).toEqual([]);
		expect(plan.window).toEqual({ open: false, openedAt: null, opensAt: '2026-12-08T15:00:00.000Z' });
		expect(plan.backlog).toEqual({ live: 1, backfill: 1 });
	});

	it('bursts backfill inside the window: one per tick, a burst gap apart, up to the window share', () => {
		const feed = { entries: [old('history one'), old('history two')] };
		const backfill = snapshotOf(...feed.entries);
		const tenMinAgo = now - 10 * 60_000;
		const halfHourAgo = now - 30 * 60_000;
		// Ten minutes after the last one: inside the burst gap, so wait.
		let plan = planXTick({ feed, state: { recent: [tenMinAgo], backfillRecent: [tenMinAgo], lastBackfillAt: tenMinAgo }, cfg, filter, backfill, priority, now });
		expect(plan.backfill).toEqual([]);
		// Half an hour after: due, even though 24h/5 has not passed.
		plan = planXTick({ feed, state: { recent: [halfHourAgo], backfillRecent: [halfHourAgo], lastBackfillAt: halfHourAgo }, cfg, filter, backfill, priority, now });
		expect(plan.backfill).toHaveLength(1);
		expect(plan.window.open).toBe(true);
		// Two windows split the day's 6: three already went out since this one opened, so wait.
		const twoWindows = { ...priority, windows: [{ fromUtcHour: 15, toUtcHour: 18 }, { fromUtcHour: 0, toUtcHour: 3 }] };
		const three = [22, 44, 58].map((m) => now - m * 60_000);
		const state = { recent: three, backfillRecent: three, lastBackfillAt: three[0] };
		plan = planXTick({ feed, state, cfg: { ...cfg, backfillDaily: 6 }, filter, backfill, priority: twoWindows, now });
		expect(plan.backfill).toEqual([]);
		// One window gets the whole 6, so the fourth is due.
		plan = planXTick({ feed, state, cfg: { ...cfg, backfillDaily: 6 }, filter, backfill, priority, now });
		expect(plan.backfill).toHaveLength(1);
	});

	it('without windows, spaces backfill posts evenly and holds each share to its daily budget', () => {
		const feed = { entries: [fresh('live one'), old('history')] };
		const backfill = snapshotOf(feed.entries[1]);
		const hourAgo = now - 3_600_000;
		// A backfill post an hour ago: the next is not due for 24h/5.
		let plan = planXTick({ feed, state: { recent: [hourAgo], backfillRecent: [hourAgo], lastBackfillAt: hourAgo }, cfg, filter, backfill, priority: anyHour, now });
		expect(plan.backfill).toEqual([]);
		expect(plan.live.map((e) => e.title)).toEqual(['live one']);
		expect(plan.window).toBeNull();
		// Ten live posts in 24h: live is full, backfill still gets its share.
		const tenLive = Array.from({ length: 10 }, (_, i) => now - (i + 1) * 60_000);
		plan = planXTick({ feed, state: { recent: tenLive }, cfg, filter, backfill, priority: anyHour, now });
		expect(plan.live).toEqual([]);
		expect(plan.backfill.map((e) => e.title)).toEqual(['history']);
		// The whole cap spent: nothing at all.
		const full = Array.from({ length: 15 }, (_, i) => now - (i + 1) * 60_000);
		plan = planXTick({ feed, state: { recent: full, backfillRecent: full.slice(0, 5) }, cfg, filter, backfill, priority: anyHour, now });
		expect(plan.live).toEqual([]);
		expect(plan.backfill).toEqual([]);
	});
});

describe('publishXPost', () => {
	it('sends the full post, and resends compact only when X says it is too long', async () => {
		const sent = [];
		const longRefused = async (text) => {
			sent.push(text);
			if (xLength(text) > 280) throw Object.assign(new Error('Forbidden'), { code: 403, data: { detail: 'Your Tweet text is too long.' } });
			return 'id-1';
		};
		const e = entry({ summary: 'word '.repeat(120).trim() });
		expect(await publishXPost(longRefused, e)).toBe('id-1');
		expect(sent).toHaveLength(2);
		expect(sent[0]).toBe(formatXPost(e));
		expect(sent[1]).toBe(formatXPostCompact(e));
	});

	it('does not retry an auth failure', async () => {
		let calls = 0;
		const unauthorized = async () => {
			calls++;
			throw Object.assign(new Error('Unauthorized'), { code: 401, data: { title: 'Unauthorized' } });
		};
		await expect(publishXPost(unauthorized, entry())).rejects.toThrow('Unauthorized');
		expect(calls).toBe(1);
	});
});

describe('xLaneConfig', () => {
	it('defaults to 15 a day with 5 for the backfill, and ignores blank or bad values', () => {
		expect(xLaneConfig({})).toEqual({ dailyCap: 15, backfillDaily: 5, liveDaily: 10 });
		expect(xLaneConfig({ X_CHANGELOG_DAILY_CAP: '', X_CHANGELOG_BACKFILL_DAILY: 'lots' })).toEqual({ dailyCap: 15, backfillDaily: 5, liveDaily: 10 });
	});

	it('takes overrides and never gives the backfill more than the whole cap', () => {
		expect(xLaneConfig({ X_CHANGELOG_DAILY_CAP: '90', X_CHANGELOG_BACKFILL_DAILY: '70' })).toEqual({ dailyCap: 90, backfillDaily: 70, liveDaily: 20 });
		expect(xLaneConfig({ X_CHANGELOG_DAILY_CAP: '4', X_CHANGELOG_BACKFILL_DAILY: '9' })).toEqual({ dailyCap: 4, backfillDaily: 4, liveDaily: 0 });
	});
});

describe('the X filter', () => {
	const filter = loadXFilter();
	const verdict = (over) => xFilterReason(entry(over), filter);

	it('passes a plain product feature', () => {
		expect(verdict({ title: 'Text avatars now wear what you describe', summary: 'Describe an outfit and the avatar wears it.', tags: ['feature'] })).toBeNull();
	});

	it('keeps agent wallets, x402, funds, and keys off X', () => {
		expect(verdict({ title: 'Agents now buy real work from brand-new wallets', tags: ['feature'] })).not.toBeNull();
		expect(verdict({ summary: 'Paid calls settle over x402.', tags: ['feature'] })).not.toBeNull();
		expect(verdict({ summary: 'The pool only pays from wallets that hold funds.', tags: ['improvement'] })).not.toBeNull();
		expect(verdict({ summary: 'Rotate your API keys from the dashboard.', tags: ['feature'] })).not.toBeNull();
	});

	// 2026-12-08: the lane ranked "New accounts see why /pay cannot make them a
	// held wallet" second in its queue. A wallet three.ws holds is a custodial
	// wallet, which the wallet rule keeps off X, but the rule only knew the word
	// "custodial".
	it('keeps wallets three.ws holds off X however the entry words it', () => {
		const lane = (over) => xFilterReason(entry(over), filter, { requireTags: false });
		expect(lane({ title: 'New accounts see why /pay cannot make them a held wallet', tags: ['fix'] })).not.toBeNull();
		expect(lane({ summary: 'Accounts from that date do not get a wallet held by three.ws.', tags: ['fix'] })).not.toBeNull();
		expect(lane({ summary: 'Platform-held wallets now show their balance.', tags: ['improvement'] })).not.toBeNull();
		expect(lane({ summary: 'Connect the wallet you hold yourself to pay.', tags: ['feature'] })).toBeNull();
	});

	it('skips security work, bare fixes, and plumbing', () => {
		expect(verdict({ tags: ['security', 'feature'] })).not.toBeNull();
		expect(verdict({ tags: ['fix'] })).not.toBeNull();
		expect(verdict({ tags: ['infra', 'docs'] })).not.toBeNull();
	});

	it('lets the changelog lane post fixes while every safety rule still holds', () => {
		const lane = (over) => xFilterReason(entry(over), filter, { requireTags: false });
		expect(lane({ tags: ['fix'] })).toBeNull();
		expect(lane({ tags: ['security', 'fix'] })).not.toBeNull();
		expect(lane({ summary: 'Paid calls settle over x402.', tags: ['fix'] })).not.toBeNull();
	});

	it('allows $THREE and blocks any other ticker', () => {
		expect(verdict({ summary: 'Every coin on the launchpad is bought with $THREE.', tags: ['feature'] })).toBeNull();
		expect(verdict({ summary: 'Now quoting $ABC next to the chart.', tags: ['feature'] })).not.toBeNull();
	});
});

describe('classifyXError', () => {
	const now = 1_800_000_000_000;

	it('backs off until the exhausted 24h window resets, not the 15-minute one', () => {
		const err = {
			code: 429,
			rateLimit: { limit: 200, remaining: 150, reset: now / 1000 + 900, userDay: { limit: 17, remaining: 0, reset: now / 1000 + 36_000 } },
		};
		expect(classifyXError(err, now)).toEqual({ kind: 'rate_limited', until: now + 36_000_000 });
	});

	it('falls back to a fixed wait when a 429 carries no usable reset', () => {
		const verdict = classifyXError({ code: 429 }, now);
		expect(verdict.kind).toBe('rate_limited');
		expect(verdict.until).toBeGreaterThan(now);
	});

	it('recognizes a post that is too long for the account, so it can be resent compact', () => {
		expect(classifyXError({ code: 403, data: { detail: 'Your Tweet text is too long.' } }).kind).toBe('too_long');
	});

	it('recognizes duplicate content and a deleted reply target', () => {
		expect(classifyXError({ code: 403, data: { detail: 'You are not allowed to create a Tweet with duplicate content.' } }).kind).toBe('duplicate');
		expect(classifyXError({ code: 403, data: { detail: 'You attempted to reply to a Tweet that is deleted or not visible to you.' } }).kind).toBe('thread_gone');
	});

	it('treats auth and unknown failures as fatal so they surface', () => {
		expect(classifyXError({ code: 401, data: { title: 'Unauthorized' } }).kind).toBe('fatal');
		expect(classifyXError(new Error('socket hang up')).kind).toBe('fatal');
	});
});

describe('lanes without credentials', () => {
	it('report not_configured without touching network or db', async () => {
		const saved = {};
		for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHANGELOG_CHAT_ID', 'X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET']) {
			saved[k] = process.env[k];
			delete process.env[k];
		}
		try {
			expect(await pushTelegramLane({ entries: [entry()] })).toEqual({ skipped: 'not_configured' });
			expect(await pushXLane({ entries: [entry()] })).toEqual({ skipped: 'not_configured' });
		} finally {
			for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
		}
	});
});
