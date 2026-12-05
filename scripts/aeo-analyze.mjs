#!/usr/bin/env node
// Analyze one AEO run folder written by scripts/aeo-collect.mjs and write
// docs/aeo/runs/<date>/report.md.
//
// Four outcomes are kept apart, because each needs different work:
//   retrieved   a three.ws URL came back in a search the AI ran
//   cited       the answer links a three.ws page as a source
//   mentioned   the answer names three.ws anywhere
//   recommended the answer tells the buyer to pick three.ws
// Retrieved, cited and mentioned are read straight from the transcript. The
// recommended shortlist needs reading the answer, so a small model classifies
// each answer once and the verdict is cached beside it (classified/).
//
//   node scripts/aeo-analyze.mjs --date 2026-12-05
//   node scripts/aeo-analyze.mjs --date 2026-12-12 --baseline 2026-12-05

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRAND_RE = /three\.ws|\bthreews\b|\bthree ws\b/i;
const CLASSIFIER_MODEL = 'claude-haiku-5-5';

function parseArgs(argv) {
	const out = { date: new Date().toISOString().slice(0, 10), baseline: null, concurrency: 8 };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--date') out.date = argv[++i];
		else if (argv[i] === '--baseline') out.baseline = argv[++i];
		else if (argv[i] === '--concurrency') out.concurrency = Number(argv[++i]);
		else throw new Error(`Unknown argument: ${argv[i]}`);
	}
	return out;
}

// Which tools the answers were collected with, as recorded on each answer.
export function toolsLabel(recs) {
	const label = (r) => (Array.isArray(r.tools) && r.tools.length ? `${r.tools.join(' and ')} only` : 'tool set not recorded');
	const sets = [...new Set(recs.map(label))];
	return sets.length === 1 ? sets[0] : `mixed tool sets: ${sets.join('; ')}`;
}

export function host(url) {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return null;
	}
}

const isOwn = (url) => /(^|\.)three\.ws$/.test(host(url) || '');

export function outcomes(rec) {
	return {
		retrieved: rec.resultLinks.some((l) => isOwn(l.url)) || rec.fetched.some(isOwn),
		cited: rec.citedUrls.some(isOwn),
		mentioned: BRAND_RE.test(rec.answer),
	};
}

const CLASSIFY_PROMPT = (rec) => `You label an AI assistant's answer to a buyer's question. Reply with ONLY a JSON object, no prose, no code fence.

Schema:
{"recommended": [string], "mentioned": [string], "threews": "recommended" | "mentioned" | "absent", "needsProduct": boolean, "whyOthers": string}

- recommended: products, tools, services or platforms the answer actually suggests the reader should choose or try, in the order the answer ranks them. Use the product's short name (e.g. "Blender", not "Blender 4.2 by the Blender Foundation"). Open-source libraries count when suggested as the thing to use.
- mentioned: other products named but not suggested (alternatives dismissed, sources, examples).
- threews: whether the product "three.ws" is recommended, only mentioned, or absent.
- needsProduct: false when the answer says no product is needed (pure how-to or advice).
- whyOthers: one short sentence quoting or paraphrasing the main reason the answer gives for its top pick.

QUESTION:
${rec.question}

ANSWER:
${rec.answer}`;

function classify(rec) {
	const dir = mkdtempSync(join(tmpdir(), 'aeo-cls-'));
	const args = ['-p', CLASSIFY_PROMPT(rec), '--output-format', 'json', '--model', CLASSIFIER_MODEL, '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--allowedTools', ''];
	return new Promise((resolve, reject) => {
		const child = spawn('claude', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		child.on('close', (code) => {
			rmSync(dir, { recursive: true, force: true });
			try {
				const wrapper = JSON.parse(out);
				const text = String(wrapper.result || '').trim();
				const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
				resolve(JSON.parse(json));
			} catch (e) {
				reject(new Error(`classifier failed for ${rec.id} r${rec.run} (exit ${code}): ${err.slice(0, 200) || out.slice(0, 200)}`));
			}
		});
	});
}

async function pool(items, size, fn) {
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(size, items.length) }, async () => {
			while (i < items.length) await fn(items[i++]);
		}),
	);
}

function loadRun(date) {
	const base = join(ROOT, 'docs/aeo/runs', date);
	const dir = join(base, 'answers');
	if (!existsSync(dir)) throw new Error(`No answers at ${dir}. Run scripts/aeo-collect.mjs --date ${date} first.`);
	const recs = readdirSync(dir)
		.filter((f) => f.endsWith('.json'))
		.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
	return { base, recs };
}

async function classifyAll(base, recs, concurrency) {
	const cdir = join(base, 'classified');
	mkdirSync(cdir, { recursive: true });
	const todo = recs.filter((r) => !existsSync(join(cdir, `${r.id}-r${r.run}.json`)));
	let failed = 0;
	await pool(todo, concurrency, async (r) => {
		try {
			const c = await classify(r);
			writeFileSync(join(cdir, `${r.id}-r${r.run}.json`), JSON.stringify(c, null, '\t') + '\n');
		} catch (e) {
			failed++;
			console.error(e.message);
		}
	});
	for (const r of recs) {
		const f = join(cdir, `${r.id}-r${r.run}.json`);
		r.cls = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
	}
	return failed;
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : 'n/a');
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function tally(list) {
	const m = new Map();
	for (const x of list) m.set(x, (m.get(x) || 0) + 1);
	return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function summarize(recs, set) {
	const byId = new Map(set.questions.map((q) => [q.id, q]));
	const disc = recs.filter((r) => r.kind === 'discovery');
	const rows = [];
	for (const q of set.questions) {
		const runs = disc.filter((r) => r.id === q.id);
		if (!runs.length) continue;
		const o = runs.map(outcomes);
		const recd = runs.filter((r) => r.cls?.threews === 'recommended').length;
		const firstPicks = tally(runs.map((r) => r.cls?.recommended?.[0]).filter(Boolean));
		rows.push({
			q,
			n: runs.length,
			retrieved: o.filter((x) => x.retrieved).length,
			cited: o.filter((x) => x.cited).length,
			mentioned: o.filter((x) => x.mentioned).length,
			recommended: recd,
			noProduct: runs.filter((r) => r.cls && r.cls.needsProduct === false).length,
			searched: runs.filter((r) => r.searches.length).length,
			firstPicks,
		});
	}
	const group = (g) => {
		const rs = rows.filter((r) => r.q.group === g);
		const n = rs.reduce((a, r) => a + r.n, 0);
		const sum = (k) => rs.reduce((a, r) => a + r[k], 0);
		return { n, retrieved: sum('retrieved'), cited: sum('cited'), mentioned: sum('mentioned'), recommended: sum('recommended') };
	};
	const brands = tally(disc.flatMap((r) => (r.cls?.recommended || []).map((b) => b.trim())));
	const byJob = new Map();
	for (const r of disc) {
		const job = byId.get(r.id)?.job;
		if (!job) continue;
		if (!byJob.has(job)) byJob.set(job, []);
		byJob.get(job).push(...(r.cls?.recommended || []));
	}
	const citedDomains = tally(disc.flatMap((r) => [...new Set(r.citedUrls.map(host).filter(Boolean))]));
	const citedUrls = tally(disc.flatMap((r) => r.citedUrls));
	const ownUrls = tally(recs.flatMap((r) => [...r.citedUrls, ...r.fetched, ...r.resultLinks.map((l) => l.url)].filter(isOwn)));
	// Brand names the AI typed into its own search that the buyer never wrote.
	const injected = [];
	for (const r of disc) {
		if (!r.searches.length) continue;
		const names = [...new Set([...(r.cls?.recommended || []), ...(r.cls?.mentioned || [])])].filter((b) => norm(b).length > 2);
		const first = r.searches[0];
		const added = names.filter((b) => norm(first).includes(norm(b)) && !norm(r.question).includes(norm(b)));
		injected.push({ id: r.id, run: r.run, first, added });
	}
	return { rows, category: group('category'), problem: group('problem'), brands, byJob, citedDomains, citedUrls, ownUrls, injected, disc };
}

function report(date, set, recs, s, baseline) {
	const L = [];
	const totalCost = recs.reduce((a, r) => a + (r.cost || 0), 0);
	L.push(`# AEO run ${date}`, '');
	L.push(`Engine: Claude Code (\`claude -p\`, clean session, ${toolsLabel(recs)}). ${s.disc.length} discovery answers over ${s.rows.length} frozen questions, ${recs.length - s.disc.length} branded answers. Collection cost $${totalCost.toFixed(2)}.`, '');
	L.push('Generated by `node scripts/aeo-analyze.mjs`. Raw answers: `answers/`. Classifier verdicts: `classified/`.', '');
	L.push('## Outcomes for three.ws', '');
	L.push('| Group | Answers | Retrieved | Cited | Mentioned | Recommended |', '|---|---|---|---|---|---|');
	for (const [name, g] of [['Category questions', s.category], ['Problem questions', s.problem]]) {
		L.push(`| ${name} | ${g.n} | ${g.retrieved} (${pct(g.retrieved, g.n)}) | ${g.cited} (${pct(g.cited, g.n)}) | ${g.mentioned} (${pct(g.mentioned, g.n)}) | ${g.recommended} (${pct(g.recommended, g.n)}) |`);
	}
	L.push('', '## Per question', '');
	L.push('| ID | Group | Question | Runs | Searched | Retrieved | Cited | Mentioned | Recommended | Top pick(s) |', '|---|---|---|---|---|---|---|---|---|---|');
	for (const r of s.rows) {
		const picks = r.firstPicks.map(([b, n]) => `${b} (${n})`).join(', ') || (r.noProduct ? 'no product needed' : '-');
		L.push(`| ${r.q.id} | ${r.q.group} | ${esc(r.q.question)} | ${r.n} | ${r.searched} | ${r.retrieved} | ${r.cited} | ${r.mentioned} | ${r.recommended} | ${esc(picks)} |`);
	}
	if (baseline) {
		L.push('', `## Change since ${baseline.date}`, '');
		L.push('A change counts only when it holds across the repeated runs of a question; single-run questions are listed for context.', '');
		L.push('| ID | Mentioned then | Mentioned now | Recommended then | Recommended now |', '|---|---|---|---|---|');
		for (const r of s.rows) {
			const b = baseline.s.rows.find((x) => x.q.id === r.q.id);
			if (!b) continue;
			L.push(`| ${r.q.id} | ${b.mentioned}/${b.n} | ${r.mentioned}/${r.n} | ${b.recommended}/${b.n} | ${r.recommended}/${r.n} |`);
		}
	}
	L.push('', '## Who gets recommended instead', '', 'Every product an answer told the buyer to choose, counted once per answer.', '');
	for (const [b, n] of s.brands.slice(0, 30)) L.push(`- ${b}: ${n}`);
	L.push('', '### By job', '');
	for (const [job, list] of s.byJob) {
		L.push(`- **${job}**: ${tally(list).slice(0, 8).map(([b, n]) => `${b} (${n})`).join(', ') || 'no product recommended'}`);
	}
	L.push('', '## Sources the answers cited', '', 'Domains, counted once per answer that linked them.', '');
	for (const [d, n] of s.citedDomains.slice(0, 40)) L.push(`- ${d}: ${n}`);
	L.push('', '### Most-cited pages', '');
	for (const [u, n] of s.citedUrls.filter(([, n]) => n > 1).slice(0, 40)) L.push(`- ${n}x ${u}`);
	L.push('', '## three.ws URLs seen anywhere (search results, fetches, citations)', '');
	if (!s.ownUrls.length) L.push('None. No search the AI ran returned a three.ws page, in any of the answers.');
	for (const [u, n] of s.ownUrls) L.push(`- ${n}x ${u}`);
	L.push('', '## First searches and the brands the AI added', '', 'The first query the AI typed, and product names in it that the buyer never wrote.', '');
	for (const x of s.injected) L.push(`- ${x.id} r${x.run}: \`${x.first}\`${x.added.length ? ` (added: ${x.added.join(', ')})` : ''}`);
	const noSearch = s.disc.filter((r) => !r.searches.length).map((r) => `${r.id} r${r.run}`);
	L.push('', `Answered from training data without searching: ${noSearch.length ? noSearch.join(', ') : 'none'}.`);
	L.push('', '## Branded answers', '', 'Read these for wrong facts about three.ws; each claim should match the live site.', '');
	for (const r of recs.filter((x) => x.kind === 'branded').sort((a, b) => (a.id + a.run).localeCompare(b.id + b.run))) {
		L.push(`### ${r.id} r${r.run}: ${r.question}`, '', `Searches: ${r.searches.map((q) => `\`${q}\``).join(', ') || 'none'}`, '');
		L.push(r.answer.split('\n').map((l) => `> ${l}`).join('\n'), '');
	}
	return L.join('\n') + '\n';
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const set = JSON.parse(readFileSync(join(ROOT, 'docs/aeo/prompts.json'), 'utf8'));
	const { base, recs } = loadRun(opts.date);
	const failed = await classifyAll(base, recs, opts.concurrency);
	const s = summarize(recs, set);
	let baseline = null;
	if (opts.baseline) {
		const b = loadRun(opts.baseline);
		await classifyAll(b.base, b.recs, opts.concurrency);
		baseline = { date: opts.baseline, s: summarize(b.recs, set) };
	}
	writeFileSync(join(base, 'report.md'), report(opts.date, set, recs, s, baseline));
	console.log(`Wrote ${join(base, 'report.md')} (${recs.length} answers${failed ? `, ${failed} unclassified` : ''})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((e) => {
		console.error(e);
		process.exit(1);
	});
}
