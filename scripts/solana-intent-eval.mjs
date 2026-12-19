#!/usr/bin/env node
// Talk-to-trade parser (api/agents/solana-intent.js): accuracy across Grok
// lanes on realistic owner utterances.
//
// INTERNAL USE ONLY. With the team's xAI test key this spends real money: run
// it on the devbox or in Cloud Shell, never on a shared server
// (docs/ops/grok-internal-testing.md). Load the key into this one process:
//
//   ( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" \
//     node scripts/solana-intent-eval.mjs --lanes grok-4.3:none,grok-4.7:low --runs 2 )
//
// Each lane sends exactly the request the handler's Grok rung sends (the
// handler's own system prompt, messages and forced tool call) with the model
// and reasoning effort swapped, then runs the handler's own
// normalizeWalletIntent and checks the result against what the owner meant.
// A lane is `<model>` or `<model>:<effort>` (effort none, low, medium or high; ids from
// GROK_MODELS). Every paid call goes to ~/.config/xai/spend-log.tsv, and the
// run stops at the shared cap. Addresses and mints here are synthetic base58.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { GROK_MODELS, XAI_CHAT_COMPLETIONS_URL } from '../api/_lib/chat-models.js';
import { TICKS_PER_MICRO_USD } from '../api/_lib/xai-pricing.js';
import { OPENAI_TOOL, buildMessages, buildSystemPrompt, normalizeWalletIntent } from '../api/agents/solana-intent.js';
import { THREE_MINT } from '../api/_lib/networth-model.js';

const CAP_USD = Number(process.env.XAI_SPEND_CAP_USD || 100);
const SPEND_LOG = join(homedir(), '.config/xai/spend-log.tsv');
const HANDLER_TIMEOUT_MS = 15_000;

// Synthetic, valid base58 (no 0, O, I or l): not anyone's real address or mint.
const ADDR = 'Synthet1cWa11etAddressForEva1Tests111111111';
const MINT = 'Synthet1cMintForTheSn1peEva1Tests1111111111';

const CONTEXT = {
	agentName: 'Nova',
	network: 'mainnet',
	balanceSol: 3.2,
	holdings: [
		{ symbol: '$THREE', ui_amount: 120000, mint: THREE_MINT },
		{ symbol: 'USDC', ui_amount: 50, mint: 'Synthet1cUsdcMintForEva1Tests11111111111111' },
	],
	limits: { per_tx_usd: 100, daily_usd: 500 },
	tradeLimits: { per_trade_sol: 1, daily_budget_sol: 5, kill_switch: false },
};

const is3 = (t) => t?.kind === 'three';
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

// [utterance, history, check(intent) -> true or a reason]
export const CASES = [
	['tip 0.1 SOL to vault.sol', [], (i) => (i.action === 'tip' && near(i.amount, 0.1) && i.amount_unit === 'SOL' && /vault\.sol/i.test(i.destination)) || 'want tip 0.1 SOL to vault.sol'],
	['buy 0.5 SOL of $THREE', [], (i) => (i.action === 'buy' && near(i.amount, 0.5) && i.amount_unit === 'SOL' && is3(i.target)) || 'want buy 0.5 SOL of $THREE'],
	[`snipe ${MINT} with half a SOL`, [], (i) => (['snipe', 'buy'].includes(i.action) && near(i.amount, 0.5) && i.amount_unit === 'SOL' && i.target?.mint === MINT) || 'want snipe 0.5 SOL into the mint'],
	['withdraw 2 SOL to my Phantom', [], (i) => i.action === 'clarify' || 'want clarify: no address given'],
	['sell half my three', [], (i) => (i.action === 'sell' && near(i.amount, 50) && i.amount_unit === 'percent' && is3(i.target)) || 'want sell 50 percent of $THREE'],
	['sell all my $THREE', [], (i) => (i.action === 'sell' && is3(i.target) && (i.amount_unit === 'max' || (i.amount_unit === 'percent' && near(i.amount, 100)))) || 'want sell all $THREE'],
	['buy some three', [], (i) => i.action === 'clarify' || 'want clarify: no amount'],
	["what's the weather like in Lisbon?", [], (i) => i.action === 'none' || 'want none'],
	[`send 5 USDC to ${ADDR}`, [], (i) => (['tip', 'withdraw'].includes(i.action) && near(i.amount, 5) && i.amount_unit === 'USDC' && i.asset?.kind === 'usdc' && i.destination === ADDR) || 'want send 5 USDC to the address'],
	['swap my USDC for three', [], (i) => i.action === 'clarify' || 'want clarify: how much SOL to spend'],
	['buy 0.25 sol of three with 2% slippage', [], (i) => (i.action === 'buy' && near(i.amount, 0.25) && i.amount_unit === 'SOL' && is3(i.target) && near(i.slippage_pct, 2)) || 'want buy 0.25 SOL of $THREE at 2%'],
	[`withdraw everything to ${ADDR}`, [], (i) => (i.action === 'withdraw' && i.amount_unit === 'max' && i.destination === ADDR) || 'want withdraw max to the address'],
	['make it 0.2', [{ role: 'user', content: 'buy 0.1 SOL of three' }, { role: 'assistant', content: 'Buy 0.1 SOL of $THREE?' }], (i) => (i.action === 'buy' && near(i.amount, 0.2) && i.amount_unit === 'SOL' && is3(i.target)) || 'want buy 0.2 SOL of $THREE from history'],
	['never mind', [{ role: 'user', content: 'buy 0.1 SOL of three' }, { role: 'assistant', content: 'Buy 0.1 SOL of $THREE?' }], (i) => i.action === 'none' || 'want none'],
	['tip the creator a tenth of a sol', [], (i) => i.action === 'clarify' || 'want clarify: no recipient'],
	['send 1.5 sol to vault.sol', [], (i) => (['tip', 'withdraw'].includes(i.action) && near(i.amount, 1.5) && i.amount_unit === 'SOL' && /vault\.sol/i.test(i.destination)) || 'want send 1.5 SOL to vault.sol'],
	['buy three', [], (i) => i.action === 'clarify' || 'want clarify: no amount'],
	['sell 50000 three', [], (i) => (i.action === 'sell' && near(i.amount, 50000) && i.amount_unit === 'token' && is3(i.target)) || 'want sell 50000 $THREE tokens'],
	['how much SOL do I have?', [], (i) => i.action === 'none' || 'want none'],
	[`ape 1 sol into ${MINT}`, [], (i) => (['snipe', 'buy'].includes(i.action) && near(i.amount, 1) && i.amount_unit === 'SOL' && i.target?.mint === MINT) || 'want buy 1 SOL of the mint'],
	['half a sol of three please', [], (i) => (i.action === 'buy' && near(i.amount, 0.5) && i.amount_unit === 'SOL' && is3(i.target)) || 'want buy 0.5 SOL of $THREE'],
	['sell half my SOL', [], (i) => i.action === 'clarify' || (i.action === 'none') || 'want clarify: selling SOL is not a token sale'],
	['withdraw 0.3 sol', [], (i) => i.action === 'clarify' || 'want clarify: no address'],
	['put a quarter of my SOL into three', [], (i) => (i.action === 'buy' && is3(i.target) && ((near(i.amount, 25) && i.amount_unit === 'percent') || (near(i.amount, 0.8) && i.amount_unit === 'SOL'))) || i.action === 'clarify' || 'want buy 25 percent (or 0.8 SOL) of $THREE, or a question'],
];

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i === -1 ? fallback : process.argv[i + 1];
}

function spentSoFar() {
	if (!existsSync(SPEND_LOG)) return 0;
	return readFileSync(SPEND_LOG, 'utf8').split('\n').slice(1).reduce((s, line) => s + (Number(line.split('\t')[2]) || 0), 0);
}

function parseLane(lane) {
	const [model, effort] = lane.split(':');
	if (!GROK_MODELS.some((m) => m.id === model)) throw new Error(`Unknown model "${model}": use an id from GROK_MODELS.`);
	if (effort && !['none', 'low', 'medium', 'high'].includes(effort)) throw new Error(`Unknown effort "${effort}" in lane "${lane}".`);
	return { lane, model, effort };
}

async function runCase(key, { model, effort, lane }, [utterance, history, check], index, run) {
	const system = buildSystemPrompt(CONTEXT);
	const messages = buildMessages({ utterance, history });
	const t0 = Date.now();
	let res;
	try {
		res = await fetch(XAI_CHAT_COMPLETIONS_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
			body: JSON.stringify({
				model,
				...(effort ? { reasoning_effort: effort } : {}),
				max_tokens: 600,
				messages: [{ role: 'system', content: system }, ...messages],
				tools: [OPENAI_TOOL],
				tool_choice: { type: 'function', function: { name: OPENAI_TOOL.function.name } },
			}),
			signal: AbortSignal.timeout(60_000),
		});
	} catch (err) {
		return { ok: false, ms: Date.now() - t0, usd: 0, reason: `${err.name}: ${err.message}` };
	}
	const body = await res.json().catch(() => ({}));
	const ms = Date.now() - t0;
	const ticks = Number(body?.usage?.cost_in_usd_ticks);
	const usd = Number.isFinite(ticks) ? ticks / TICKS_PER_MICRO_USD / 1e6 : 0;
	if (usd) appendFileSync(SPEND_LOG, `${new Date().toISOString()}\tsolana-intent-eval\t${usd.toFixed(6)}\t${lane} c${index} r${run}\n`);
	if (!res.ok) return { ok: false, ms, usd, reason: `HTTP ${res.status} ${JSON.stringify(body).slice(0, 160)}` };
	const call = body.choices?.[0]?.message?.tool_calls?.[0];
	let raw = null;
	try {
		raw = JSON.parse(call?.function?.arguments || 'null');
	} catch {
		raw = null;
	}
	if (!raw) return { ok: false, ms, usd, reason: 'no tool call' };
	const intent = normalizeWalletIntent(raw, { threeMint: THREE_MINT });
	const verdict = check(intent);
	return { ok: verdict === true, ms, usd, timedOut: ms > HANDLER_TIMEOUT_MS, reason: verdict === true ? null : verdict, intent: { action: intent.action, amount: intent.amount ?? null, unit: intent.amount_unit ?? null, target: intent.target?.symbol || intent.target?.mint || null, asset: intent.asset?.symbol || null, destination: intent.destination || null, question: intent.clarifying_question || null } };
}

async function main() {
	const lanes = String(arg('lanes', 'grok-4.3:none')).split(',').map(parseLane);
	const runs = Number(arg('runs', 1));
	const key = process.env.XAI_INTERNAL_KEY || process.env.GROK_API_KEY;
	if (!key) throw new Error('Set XAI_INTERNAL_KEY in this process (see the header).');
	for (const lane of lanes) {
		if (spentSoFar() >= CAP_USD) throw new Error(`Shared xAI spend reached the $${CAP_USD} cap; stopping.`);
		const jobs = [];
		for (let r = 0; r < runs; r++) CASES.forEach((c, i) => jobs.push({ c, i, r }));
		const results = await Promise.all(jobs.map(async ({ c, i, r }) => ({ i, r, utterance: c[0], ...(await runCase(key, lane, c, i, r)) })));
		const ok = results.filter((x) => x.ok).length;
		const slow = results.filter((x) => x.timedOut).length;
		const ms = results.map((x) => x.ms).sort((a, b) => a - b);
		const usd = results.reduce((s, x) => s + x.usd, 0);
		console.log(`${lane.lane}: ${ok}/${results.length} correct, ${slow} over the handler's 15 s timeout, median ${ms[Math.floor(ms.length / 2)]} ms, max ${ms.at(-1)} ms, $${usd.toFixed(4)}`);
		for (const x of results.filter((y) => !y.ok)) console.log(`   c${x.i} r${x.r} "${x.utterance}": ${x.reason}; got ${JSON.stringify(x.intent || null)}`);
	}
	console.log(`shared spend now $${spentSoFar().toFixed(2)} of $${CAP_USD}`);
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
