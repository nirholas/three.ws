#!/usr/bin/env node
// Materials by prompt: quality evaluation across Grok models and the free chain.
//
// INTERNAL USE ONLY. With the platform xAI key this spends real money: run it
// on the devbox or in Cloud Shell, never on a server anyone else can reach
// (docs/ops/grok-internal-testing.md). Load the key into this one process:
//
//   ( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" \
//     node scripts/material-graph-eval.mjs --lanes grok-4.3,grok-4.7:low --out /tmp/mg-eval )
//
// and the free chain in a separate run WITHOUT the key (the platform LLM chain
// would otherwise put Grok on one of its rungs):
//
//   node scripts/material-graph-eval.mjs --lanes free --limit 8 --out /tmp/mg-eval
//
// Each Grok lane sends exactly the request POST /api/material-graph sends
// (buildGrokRequest: strict json_schema), with the model and reasoning effort
// swapped, then runs the product's own check and one repair round. A lane is
// `<model>` or `<model>:<effort>` (none, low, medium, high), model ids from
// GROK_MODELS only, or `product`: buildMaterialGraph itself, exactly as the
// route runs it (model, effort, time budget, repair), as an internal account.
// --edit runs the product lane on EDIT_CASES (a preset graph plus a change). Every paid call is appended to ~/.config/xai/spend-log.tsv,
// and the run refuses to start or continue past the shared cap.
//
// Output: <out>/results-<lane>.json per lane, one record per prompt:
// { lane, prompt, ok, firstPassOk, repaired, ms, usd, nodes, errors, graph }.
// Render them with scripts/material-graph-render.mjs.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { GROK_MODELS } from '../api/_lib/chat-models.js';
import { TICKS_PER_MICRO_USD } from '../api/_lib/xai-pricing.js';
import { presetGraph } from '../src/scene-studio/tsl-presets.js';
import { XAI_RESPONSES_URL, buildGrokRequest, buildMaterialGraph, checkModelGraph, extractJson, responsesText } from '../api/_lib/material-graph-llm.js';

export const EVAL_PROMPTS = [
	'brushed stainless steel with fine horizontal streaks',
	'rusty iron with orange flakes',
	'polished gold with a warm glow',
	'oxidised copper turning green at the edges',
	'scratched black anodised aluminium',
	'rough grey granite with white speckles',
	'polished green jade with soft highlights',
	'cracked dry desert mud',
	'mossy cobblestone ground',
	'white marble with thin dark veins',
	'weathered oak wood grain',
	'red clay brick wall',
	'pulsing purple lava veins on black rock',
	'glowing cyan stripes scrolling upward',
	'sci-fi hull panel with emissive blue seams',
	'neon pink grid on a dark floor',
	'frosted blue glass, half transparent',
	'deep ocean water with moving ripples',
	'soft red velvet fabric',
	'camouflage pattern in olive and brown',
	'checkerboard of black and white tiles',
	'iridescent oil slick on dark asphalt',
	'snow-covered rock, white on top and grey on the sides',
	'holographic shimmer that shifts with time',
];

// Edit mode: a preset graph and the change asked of it (the base_graph path of
// POST /api/material-graph, the Nodes tab "Change this material" box and the MCP tool).
export const EDIT_CASES = [
	['brushed-metal', 'make it rusty orange iron with dark pits'],
	['brushed-metal', 'add thin glowing blue seams in a grid'],
	['brushed-metal', 'make it gold instead of steel'],
	['glowing-stripes', 'make the stripes pink and scroll them twice as fast'],
	['glowing-stripes', 'make it half transparent like glass'],
	['glowing-stripes', 'turn the stripes into a checkerboard'],
	['triplanar-ground', 'add snow on the top surfaces'],
	['triplanar-ground', 'make it wet dark mud, glossy'],
];

const CAP_USD = Number(process.env.XAI_SPEND_CAP_USD || 100);
const TIMEOUT_MS = Number(process.env.EVAL_TIMEOUT_MS || 600_000);
const SPEND_LOG = join(homedir(), '.config/xai/spend-log.tsv');

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i === -1 ? fallback : process.argv[i + 1];
}

function spentSoFar() {
	if (!existsSync(SPEND_LOG)) return 0;
	return readFileSync(SPEND_LOG, 'utf8')
		.split('\n')
		.slice(1)
		.reduce((sum, line) => sum + (Number(line.split('\t')[2]) || 0), 0);
}

function logSpend(usd, note) {
	appendFileSync(SPEND_LOG, `${new Date().toISOString()}\tmaterial-graph-eval\t${usd.toFixed(6)}\t${note}\n`);
}

function parseLane(lane) {
	if (lane === 'free') return { lane, free: true };
	if (lane === 'product') return { lane, product: true };
	const [model, effort = null] = lane.split(':');
	if (!GROK_MODELS.some((m) => m.id === model)) throw new Error(`Unknown model "${model}": use an id from GROK_MODELS.`);
	if (effort && !['none', 'low', 'medium', 'high'].includes(effort)) throw new Error(`Unknown effort "${effort}".`);
	return { lane, model, effort };
}

async function grokRound(key, request) {
	const t0 = Date.now();
	let res;
	try {
		res = await fetch(XAI_RESPONSES_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(request),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (err) {
		// A timed-out call may still be billed; xAI reports no cost for it, so it is logged as unknown.
		return { ms: Date.now() - t0, usd: 0, error: `${err.name}: ${err.message}` };
	}
	const body = await res.json().catch(() => ({}));
	const ms = Date.now() - t0;
	const ticks = Number(body?.usage?.cost_in_usd_ticks);
	const usd = Number.isFinite(ticks) ? ticks / TICKS_PER_MICRO_USD / 1e6 : 0;
	if (!res.ok) return { ms, usd, error: `HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}` };
	return { ms, usd, text: responsesText(body), status: body.status, usage: body.usage };
}

async function runGrok(key, { model, effort, lane }, prompt, index) {
	const withLane = (request) => ({ ...request, model, ...(effort ? { reasoning: { effort } } : {}) });
	const first = await grokRound(key, withLane(buildGrokRequest({ prompt })));
	if (first.usd) logSpend(first.usd, `${lane} p${index} first`);
	if (first.error) return { ok: false, firstPassOk: false, repaired: false, ms: first.ms, usd: first.usd, errors: [{ code: 'http', message: first.error }] };
	const firstCheck = checkModelGraph(extractJson(first.text || ''));
	if (firstCheck.graph) {
		return { ok: true, firstPassOk: true, repaired: false, ms: first.ms, usd: first.usd, nodes: firstCheck.graph.nodes.length, graph: firstCheck.graph, reasoningTokens: first.usage?.output_tokens_details?.reasoning_tokens ?? null };
	}
	if (spentSoFar() >= CAP_USD) throw new Error(`Shared xAI spend reached the $${CAP_USD} cap; stopping.`);
	const repair = await grokRound(key, withLane(buildGrokRequest({ prompt, repair: { previousText: first.text || '', errors: firstCheck.errors } })));
	if (repair.usd) logSpend(repair.usd, `${lane} p${index} repair`);
	const check = repair.text ? checkModelGraph(extractJson(repair.text)) : { graph: null, errors: [{ code: 'http', message: repair.error }] };
	return {
		ok: Boolean(check.graph),
		firstPassOk: false,
		repaired: true,
		ms: first.ms + repair.ms,
		usd: first.usd + repair.usd,
		nodes: check.graph?.nodes.length ?? null,
		graph: check.graph,
		firstErrors: firstCheck.errors.slice(0, 3),
		errors: check.graph ? [] : check.errors.slice(0, 3),
	};
}

// Exactly what ships: buildMaterialGraph with the platform key, as an internal
// account (the gate in api/_lib/xai-access.js passes), with each paid call
// booked in the shared spend log instead of the database ledger.
async function runProduct(key, prompt, index, baseGraph) {
	const t0 = Date.now();
	let usd = 0;
	const recordUsage = ({ response }) => {
		const ticks = Number(response?.usage?.cost_in_usd_ticks);
		const cost = Number.isFinite(ticks) ? ticks / TICKS_PER_MICRO_USD / 1e6 : 0;
		usd += cost;
		logSpend(cost, `product p${index}${baseGraph ? ' edit' : ''}`);
	};
	try {
		const out = await buildMaterialGraph({ prompt, baseGraph, env: { GROK_API_KEY: key }, hostAllowed: async () => true, loadUserKey: async () => null, recordUsage });
		return { ok: true, firstPassOk: !out.repaired, repaired: out.repaired, ms: Date.now() - t0, usd, nodes: out.graph.nodes.length, graph: out.graph, provider: out.provider, model: out.model, grokFallback: out.grok_fallback || null };
	} catch (err) {
		return { ok: false, firstPassOk: false, repaired: null, ms: Date.now() - t0, usd, errors: err.errors?.slice(0, 3) || [{ code: err.code || 'error', message: err.message }] };
	}
}

async function runFree(prompt) {
	const t0 = Date.now();
	try {
		const out = await buildMaterialGraph({ prompt, env: {}, loadUserKey: async () => null, hostAllowed: async () => false });
		return { ok: true, firstPassOk: !out.repaired, repaired: out.repaired, ms: Date.now() - t0, usd: 0, nodes: out.graph.nodes.length, graph: out.graph, provider: out.provider, model: out.model };
	} catch (err) {
		return { ok: false, firstPassOk: false, repaired: null, ms: Date.now() - t0, usd: 0, errors: err.errors?.slice(0, 3) || [{ code: err.code || 'error', message: err.message }] };
	}
}

async function pool(items, size, fn) {
	const out = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(size, items.length) }, async () => {
			while (next < items.length) {
				const i = next++;
				out[i] = await fn(items[i], i);
			}
		}),
	);
	return out;
}

async function main() {
	const lanes = String(arg('lanes', 'grok-4.3')).split(',').map(parseLane);
	const limit = Number(arg('limit', EVAL_PROMPTS.length));
	const outDir = arg('out', 'tmp/material-graph-eval');
	const concurrency = Number(arg('concurrency', 4));
	const edit = process.argv.includes('--edit');
	const cases = (edit ? EDIT_CASES.map(([preset, prompt]) => ({ prompt: `${preset}: ${prompt}`, ask: prompt, base: presetGraph(preset) })) : EVAL_PROMPTS.map((prompt) => ({ prompt, ask: prompt, base: null }))).slice(0, limit);
	if (edit && lanes.some((l) => !l.product)) throw new Error('--edit runs the product lane only.');
	const key = process.env.XAI_INTERNAL_KEY || process.env.GROK_API_KEY;
	if (lanes.some((l) => !l.free) && !key) throw new Error('Grok lanes need XAI_INTERNAL_KEY in this process (see the header).');
	if (lanes.some((l) => l.free) && (key || process.env.XAI_API_KEY)) throw new Error('Run the free lane in a process without the xAI key (see the header).');
	if (lanes.some((l) => !l.free) && spentSoFar() >= CAP_USD) throw new Error(`Shared xAI spend is already at the $${CAP_USD} cap.`);
	mkdirSync(outDir, { recursive: true });

	for (const lane of lanes) {
		const t0 = Date.now();
		const rows = await pool(cases, lane.free ? 2 : concurrency, async ({ prompt, ask, base }, i) => {
			if (!lane.free && spentSoFar() >= CAP_USD) throw new Error(`Shared xAI spend reached the $${CAP_USD} cap; stopping.`);
			const r = lane.free ? await runFree(ask) : lane.product ? await runProduct(key, ask, i, base) : await runGrok(key, lane, ask, i);
			process.stderr.write(`${lane.lane.padEnd(34)} p${String(i).padStart(2)} ${r.ok ? (r.repaired ? 'ok*' : 'ok ') : 'BAD'} ${String(r.ms).padStart(6)} ms $${r.usd.toFixed(4)} ${r.nodes ?? '-'} nodes\n`);
			return { lane: lane.lane, prompt, index: i, ...r };
		});
		const file = join(outDir, `results-${lane.lane.replace(/[^a-z0-9.-]/gi, '_')}${edit ? '-edit' : ''}.json`);
		writeFileSync(file, JSON.stringify(rows, null, 1));
		console.log(`wrote ${file}`);
		const ok = rows.filter((r) => r.ok).length;
		const first = rows.filter((r) => r.firstPassOk).length;
		const usd = rows.reduce((s, r) => s + r.usd, 0);
		const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
		console.log(
			`${lane.lane}: ${ok}/${rows.length} valid, ${first} on the first answer, median ${ms[Math.floor(ms.length / 2)]} ms, max ${ms.at(-1)} ms, $${usd.toFixed(4)} total, ${(Date.now() - t0) / 1000} s wall`,
		);
	}
	console.log(`wrote ${lanes.length} result file(s) to ${outDir}; shared spend now $${spentSoFar().toFixed(2)} of $${CAP_USD}`);
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
