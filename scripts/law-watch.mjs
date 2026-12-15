#!/usr/bin/env node
// What regulators published lately that three.ws may have to act on.
//
//   npm run laws:watch                      the last 30 days
//   npm run laws:watch -- --days 7
//   npm run laws:watch -- --json
//
// Reads the official feeds in data/law-feeds.json, keeps the items that match a
// topic, and prints them as Markdown. It also says when a feed fails or has gone
// quiet: one regulator's old feed kept answering for a year after it stopped
// being updated, which looks exactly like "nothing changed".
//
// It finds news, it does not decide what applies. Compare what it prints with
// docs/compliance/platform-laws/README.md and update that file.
//
// Exit codes: 0 ok, 1 a feed failed or is silent, 2 usage error.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const DAY = 86_400_000;
const MAX_BYTES = 8_000_000;

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const text = (v) => (v && typeof v === 'object' ? (v['#text'] ?? '') : (v ?? ''));
const plain = (s) =>
	String(s)
		.replace(/<[^>]*>/g, ' ')
		.replace(/&(?:nbsp|#160);/g, ' ')
		.replace(/&#0?39;|&#8217;/g, "'")
		.replace(/&#8211;|&#8212;/g, '-')
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.trim();

/** Items of an RSS, RDF or Atom document, newest first. Throws when it is not a feed. */
export function parseFeed(xml) {
	const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: true }).parse(xml);
	const rss = doc.rss?.channel ?? doc['rdf:RDF'];
	if (!rss && !doc.feed) throw new Error('not an RSS or Atom feed');
	const raw = doc.feed ? list(doc.feed.entry) : list(doc['rdf:RDF']?.item ?? rss.item);
	return raw
		.map((i) => {
			const links = list(i.link);
			const link = links.find((l) => typeof l === 'object' && (!l['@rel'] || l['@rel'] === 'alternate')) ?? links[0];
			const date = new Date(text(i.pubDate ?? i.published ?? i.updated ?? i['dc:date']));
			return {
				title: plain(text(i.title)),
				url: String(typeof link === 'object' ? (link['@href'] ?? text(link)) : (link ?? '')),
				summary: plain(text(i.description ?? i.summary)).slice(0, 2000),
				date: Number.isNaN(date.getTime()) ? null : date,
			};
		})
		.filter((i) => i.title)
		.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
}

/** The topics an item touches. */
export function matchTopics(item, topics) {
	const hay = ` ${item.title} ${item.summary} `.toLowerCase();
	return Object.entries(topics)
		.filter(([, words]) => words.some((w) => new RegExp(`(?<![a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(hay)))
		.map(([name]) => name);
}

/** Why a feed cannot be trusted right now, or null. */
export function feedProblem(items, { silentDays, now }) {
	if (!items.length) return 'has no items';
	const newest = items.find((i) => i.date)?.date;
	if (!newest) return 'has no dates, so its age is unknown';
	const days = Math.floor((now - newest) / DAY);
	return days > silentDays ? `nothing new for ${days} days; check whether it moved` : null;
}

async function get(url) {
	const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'law-watch/1.0', accept: '*/*' } });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const body = await res.text();
	if (body.length > MAX_BYTES) throw new Error('response too large');
	return body;
}

async function federalRegister({ agencies }, since) {
	const q = new URLSearchParams({ per_page: '200', order: 'newest', 'conditions[publication_date][gte]': since.toISOString().slice(0, 10) });
	for (const a of agencies) q.append('conditions[agencies][]', a);
	for (const t of ['RULE', 'PRORULE']) q.append('conditions[type][]', t);
	for (const f of ['title', 'html_url', 'abstract', 'publication_date', 'type', 'effective_on']) q.append('fields[]', f);
	const body = JSON.parse(await get(`https://www.federalregister.gov/api/v1/documents.json?${q}`));
	return (body.results ?? []).map((r) => ({
		title: `${r.title} (${r.type}${r.effective_on ? `, effective ${r.effective_on}` : ''})`,
		url: r.html_url,
		summary: r.abstract ?? '',
		date: new Date(`${r.publication_date}T00:00:00Z`),
	}));
}

export async function watch(config, { days = 30, now = Date.now(), fetchText = get, fetchRegister = federalRegister } = {}) {
	const since = new Date(now - days * DAY);
	const items = [];
	const problems = [];
	const keep = (source, found, all) => {
		for (const i of found) {
			if (!i.date || i.date < since) continue;
			const topics = matchTopics(i, config.topics);
			if (topics.length || all) items.push({ source, topics, ...i });
		}
	};
	await Promise.all([
		...config.feeds.map(async (f) => {
			try {
				const found = parseFeed(await fetchText(f.url));
				const problem = feedProblem(found, { silentDays: config.silentDays, now });
				if (problem) problems.push(`${f.name}: ${problem} (${f.url})`);
				keep(f.name, found, f.all);
			} catch (err) {
				problems.push(`${f.name}: could not be read, ${err?.message || err} (${f.url})`);
			}
		}),
		fetchRegister(config.federalRegister, since).then(
			(found) => keep(config.federalRegister.name, found, false),
			(err) => problems.push(`${config.federalRegister.name}: could not be read, ${err?.message || err}`),
		),
	]);
	items.sort((a, b) => b.date - a.date);
	return { since, items, problems: problems.sort() };
}

export function toMarkdown({ since, items, problems }) {
	const out = [`# Law watch: since ${since.toISOString().slice(0, 10)}`, ''];
	if (problems.length) out.push('## Feeds to check', '', ...problems.map((p) => `- ${p}`), '');
	const groups = new Map();
	for (const i of items) {
		const topic = i.topics[0] ?? 'Other';
		groups.set(topic, [...(groups.get(topic) ?? []), i]);
	}
	if (!items.length) out.push('Nothing matched.', '');
	for (const [topic, found] of [...groups].sort(([a], [b]) => (a === 'Other') - (b === 'Other') || a.localeCompare(b))) {
		out.push(`## ${topic}`, '');
		for (const i of found) out.push(`- ${i.date.toISOString().slice(0, 10)} [${i.title.replace(/[[\]]/g, '')}](${i.url}). ${i.source}`);
		out.push('');
	}
	return out.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const args = process.argv.slice(2);
	const at = args.indexOf('--days');
	const days = at < 0 ? 30 : Number(args[at + 1]);
	if (!Number.isInteger(days) || days < 1 || days > 365) {
		console.error('law-watch: --days must be 1 to 365');
		process.exit(2);
	}
	const config = JSON.parse(readFileSync(new URL('../data/law-feeds.json', import.meta.url), 'utf8'));
	const result = await watch(config, { days });
	console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : toMarkdown(result));
	process.exitCode = result.problems.length ? 1 : 0;
}
