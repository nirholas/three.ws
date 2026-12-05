#!/usr/bin/env node
// Collect AI answers for the frozen AEO question set (docs/aeo/prompts.json).
//
// Each run asks Claude Code one question in a clean session: an empty temp
// directory, project-only settings (so no user CLAUDE.md, memory or plugins),
// no MCP servers, skills disabled, and WebSearch/WebFetch as the only tools
// (--tools, not just --allowedTools: otherwise Bash, Skill and the rest stay
// visible and the model wanders into them). The stream is parsed
// into the searches Claude ran, the pages it fetched, the result links it saw
// and the final answer, and saved per question and run so later runs can be
// compared by question ID.
//
//   node scripts/aeo-collect.mjs                       # today, every question
//   node scripts/aeo-collect.mjs --date 2026-12-05     # write into that run folder
//   node scripts/aeo-collect.mjs --ids Q01,Q02 --runs 3
//   node scripts/aeo-collect.mjs --top-runs 3 --runs 1 --branded-runs 2
//   node scripts/aeo-collect.mjs --check               # validate the question set only
//
// Re-running is resumable: a run whose answer file already exists is skipped.

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROMPTS = join(ROOT, 'docs/aeo/prompts.json');
// The only tools a run may use; recorded on every answer so reports can say so.
export const TOOLS = ['WebSearch', 'WebFetch'];

function parseArgs(argv) {
	const out = { runs: 1, topRuns: 3, brandedRuns: 2, concurrency: 6, ids: null, date: new Date().toISOString().slice(0, 10), check: false, model: null };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--runs') out.runs = Number(next());
		else if (a === '--top-runs') out.topRuns = Number(next());
		else if (a === '--branded-runs') out.brandedRuns = Number(next());
		else if (a === '--concurrency') out.concurrency = Number(next());
		else if (a === '--ids') out.ids = new Set(next().split(',').map((s) => s.trim()));
		else if (a === '--date') out.date = next();
		else if (a === '--model') out.model = next();
		else if (a === '--check') out.check = true;
		else throw new Error(`Unknown argument: ${a}`);
	}
	return out;
}

// A problem question describes the pain in plain words. If it uses the
// category's own vocabulary or names a vendor, it measures the category again.
export function bannedHits(question, banned) {
	const q = question.toLowerCase();
	return banned.filter((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(q));
}

export function validateSet(set) {
	const errors = [];
	const ids = new Set();
	for (const q of [...set.questions, ...set.branded]) {
		if (ids.has(q.id)) errors.push(`${q.id}: duplicate ID`);
		ids.add(q.id);
	}
	for (const q of set.questions) {
		if (!['category', 'problem'].includes(q.group)) errors.push(`${q.id}: group must be category or problem`);
		if (/three\.?ws/i.test(q.question)) errors.push(`${q.id}: names the brand; move it to the branded list`);
		if (q.group === 'problem') {
			const hits = bannedHits(q.question, set.bannedInProblem);
			if (hits.length) errors.push(`${q.id}: problem question uses category or vendor terms: ${hits.join(', ')}`);
		}
	}
	return errors;
}

// Turn one Claude Code stream-json transcript into the facts an audit needs.
export function parseStream(lines) {
	const searches = [];
	const fetched = [];
	const resultLinks = [];
	let answer = '';
	let cost = null;
	let turns = null;
	let error = null;
	for (const line of lines) {
		if (!line.trim()) continue;
		let o;
		try {
			o = JSON.parse(line);
		} catch {
			continue;
		}
		if (o.type === 'assistant') {
			for (const c of o.message?.content || []) {
				if (c.type === 'tool_use' && c.name === 'WebSearch' && c.input?.query) searches.push(c.input.query);
				if (c.type === 'tool_use' && c.name === 'WebFetch' && c.input?.url) fetched.push(c.input.url);
			}
		} else if (o.type === 'user') {
			for (const c of o.message?.content || []) {
				if (c?.type !== 'tool_result') continue;
				const text = typeof c.content === 'string' ? c.content : (c.content || []).map((p) => p.text || '').join('\n');
				const m = text.match(/^Web search results for query: "([\s\S]*?)"\s*\n\s*Links: (\[[\s\S]*?\])\s*$/m);
				if (!m) continue;
				try {
					for (const link of JSON.parse(m[2])) resultLinks.push({ query: m[1], title: link.title, url: link.url });
				} catch {
					// A truncated links array still leaves the rest of the run usable.
				}
			}
		} else if (o.type === 'result') {
			answer = o.result || answer;
			cost = o.total_cost_usd ?? null;
			turns = o.num_turns ?? null;
			if (o.is_error) error = o.subtype || 'error';
		}
	}
	const citedUrls = [...new Set([...answer.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]))];
	return { searches, fetched, resultLinks, answer, citedUrls, cost, turns, error };
}

function runClaude(question, model) {
	const dir = mkdtempSync(join(tmpdir(), 'aeo-run-'));
	const args = [
		'-p',
		question,
		'--output-format',
		'stream-json',
		'--verbose',
		'--setting-sources',
		'project',
		'--strict-mcp-config',
		'--mcp-config',
		'{"mcpServers":{}}',
		'--tools',
		TOOLS.join(','),
		'--allowedTools',
		TOOLS.join(','),
		'--disable-slash-commands',
	];
	if (model) args.push('--model', model);
	return new Promise((resolve) => {
		const child = spawn('claude', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60 * 1000);
		child.on('close', (code) => {
			clearTimeout(timer);
			rmSync(dir, { recursive: true, force: true });
			resolve({ code, out, err });
		});
	});
}

async function pool(items, size, fn) {
	let i = 0;
	const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
		while (i < items.length) {
			const item = items[i++];
			await fn(item);
		}
	});
	await Promise.all(workers);
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const set = JSON.parse(readFileSync(PROMPTS, 'utf8'));
	const errors = validateSet(set);
	if (errors.length) {
		console.error('Question set is invalid:\n  ' + errors.join('\n  '));
		process.exit(1);
	}
	if (opts.check) {
		console.log(`Question set OK: ${set.questions.length} discovery questions, ${set.branded.length} branded.`);
		return;
	}

	const outDir = join(ROOT, 'docs/aeo/runs', opts.date, 'answers');
	mkdirSync(outDir, { recursive: true });

	const jobs = [];
	for (const q of set.questions) {
		if (opts.ids && !opts.ids.has(q.id)) continue;
		const n = q.top ? Math.max(opts.topRuns, opts.runs) : opts.runs;
		for (let r = 1; r <= n; r++) jobs.push({ ...q, kind: 'discovery', run: r });
	}
	for (const q of set.branded) {
		if (opts.ids && !opts.ids.has(q.id)) continue;
		for (let r = 1; r <= opts.brandedRuns; r++) jobs.push({ ...q, kind: 'branded', run: r });
	}
	const pending = jobs.filter((j) => !existsSync(join(outDir, `${j.id}-r${j.run}.json`)));
	console.log(`${jobs.length} runs planned, ${pending.length} to collect into ${outDir}`);

	let done = 0;
	let spent = 0;
	await pool(pending, opts.concurrency, async (job) => {
		const started = new Date().toISOString();
		const { code, out, err } = await runClaude(job.question, opts.model);
		const parsed = parseStream(out.split('\n'));
		done++;
		if (!parsed.answer) {
			console.error(`[${done}/${pending.length}] ${job.id} r${job.run} FAILED (exit ${code}): ${err.slice(0, 300)}`);
			return;
		}
		spent += parsed.cost || 0;
		const record = {
			id: job.id,
			kind: job.kind,
			run: job.run,
			engine: 'claude-code',
			model: opts.model || 'default',
			tools: TOOLS,
			collectedAt: started,
			question: job.question,
			...parsed,
		};
		writeFileSync(join(outDir, `${job.id}-r${job.run}.json`), JSON.stringify(record, null, '\t') + '\n');
		console.log(`[${done}/${pending.length}] ${job.id} r${job.run}: ${parsed.searches.length} searches, ${parsed.citedUrls.length} cited, $${(parsed.cost || 0).toFixed(3)}`);
	});
	console.log(`Done. Spent $${spent.toFixed(2)} this pass.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((e) => {
		console.error(e);
		process.exit(1);
	});
}
