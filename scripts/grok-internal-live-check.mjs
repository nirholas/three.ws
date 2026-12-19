// Live check of the Grok lanes that run on the platform xAI key, for internal
// testing only (docs/ops/grok-internal-testing.md).
//
//   ( set -a; . ~/.config/xai/env; set +a; npm run grok:internal-check )
//   (the key under XAI_INTERNAL_KEY, or XAI_API_KEY / GROK_API_KEY as the env file sets it)
//   ... node scripts/grok-internal-live-check.mjs --image public/3d.png --out /tmp/grok-check
//
// What it proves, on real xAI calls:
//   1. The gate. The key is held the way the API server holds it at boot
//      (api/_lib/xai-key-gate.js). Inside a request from an account outside the
//      team, anatomy narration, the wallet rule compiler, materials by prompt,
//      the Grok image edit and the Workflows Edit step reach xAI zero times.
//   2. The lanes. Inside a request from an internal account each one answers:
//      narration (numeral guard held), a compiled wallet rule, a material graph
//      that passes the checks, an edited image.
//   3. The ledger. Every platform-key call lands in xai_usage with its lane,
//      model, cost and the internal account, and nothing is booked to the
//      outsider.
//
// The database is a throwaway in-process Postgres (scripts/lib/isolated-db.mjs),
// never production. Object storage is not needed and not touched. The key is
// read from this process's env and never printed. Cost per run: about $0.03.
//
// Exit codes: 0 every check passed; 1 a check failed; 2 no key in the env.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
	options: {
		image: { type: 'string', default: 'public/3d.png' },
		out: { type: 'string' },
	},
});

if (!process.env.XAI_INTERNAL_KEY && !process.env.GROK_API_KEY && !process.env.XAI_API_KEY) {
	console.error('grok-internal-live-check: load the internal xAI key into this process first (see the header).');
	process.exit(2);
}
// Only Grok may answer: other providers' keys would mask whether the Grok lane ran.
for (const name of ['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) delete process.env[name];

// Count every request that reaches xAI, whichever module sends it.
const xaiCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
	const url = String(input?.url || input);
	if (url.startsWith('https://api.x.ai/')) xaiCalls.push(new URL(url).pathname);
	return realFetch(input, init);
};

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { holdPlatformXaiKey } = await import('../api/_lib/xai-key-gate.js');
const { runWithRequestContext } = await import('../api/_lib/request-context.js');
const { xaiKeyFor, xaiCallKey } = await import('../api/_lib/xai-access.js');
const { flushXaiUsage } = await import('../api/_lib/xai-usage.js');
const narrate = await import('../api/_lib/anatomy/narrate.js');
const { featuredList, featuredDesign } = await import('../api/_lib/anatomy/featured/index.js');
const { compileIntentFromText } = await import('../api/_lib/wallet-intents.js');
const { buildMaterialGraph } = await import('../api/_lib/material-graph-llm.js');
const { editXaiImage } = await import('../api/_lib/xai-image.js');
const { imageStepAvailability } = await import('../api/_lib/forge-image-steps.js');

// Hold the key the way the API server does: under its internal name only
// (api/_lib/xai-key-gate.js), so the request-level gate below is the real one.
process.env.XAI_INTERNAL_KEY ||= process.env.GROK_API_KEY || process.env.XAI_API_KEY;
holdPlatformXaiKey();

const results = [];
function record(name, ok, detail) {
	results.push({ name, ok, detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}
async function step(name, fn) {
	try {
		await fn();
	} catch (err) {
		record(name, false, `threw ${err?.code || err?.name || 'Error'}: ${String(err?.message || err).slice(0, 200)}`);
	}
}
const as = (xaiHost, fn) => runWithRequestContext({ xaiHost }, fn);
async function counted(fn) {
	const before = xaiCalls.length;
	const t0 = Date.now();
	const value = await fn();
	return { value, calls: xaiCalls.length - before, ms: Date.now() - t0 };
}

const [internal] = await sql`insert into users (email, display_name, username, email_verified, is_admin)
	values ('internal-check@three.ws.invalid', 'Internal check', 'internal_check', true, true) returning id`;
const [outsider] = await sql`insert into users (email, display_name, username, email_verified)
	values ('outsider-check@three.ws.invalid', 'Outsider check', 'outsider_check', true) returning id`;

const design = featuredDesign(featuredList()[0].id);
const facts = narrate.stepFacts(design.spec, 1);
const intentCtx = { agentName: 'Check agent', network: 'devnet', balanceSol: 1, holdings: [], limits: {} };
const intentText = 'tip back half of whatever anyone tips me';
const materialPrompt = 'rusty iron with orange flakes';
const source = `data:image/png;base64,${(await readFile(args.image)).toString('base64')}`;

// 1. The gate: an outsider's request never reaches xAI on the platform key.
await step('gate: who gets the platform key', async () => {
	const out = await as(false, () => xaiKeyFor(outsider.id));
	const inn = await as(true, () => xaiKeyFor(internal.id));
	const off = await as(false, () => xaiKeyFor(internal.id));
	const ok = out === null && inn?.source === 'platform' && off === null;
	record('gate: who gets the platform key', ok, `outsider ${JSON.stringify(out)}, internal ${JSON.stringify(inn)}, internal in a closed request ${JSON.stringify(off)}`);
});
await step('gate: narration', async () => {
	const r = await counted(() => as(false, () => narrate.grokNarration({ facts, designTitle: design.title, step: 1, designId: design.id })));
	record('gate: narration', r.value === null && r.calls === 0, `answer ${r.value === null ? 'none (authored text is read)' : 'from Grok'}, xAI calls ${r.calls}`);
});
await step('gate: wallet rule compiler', async () => {
	const r = await counted(() => as(false, () => compileIntentFromText(intentText, { ...intentCtx, userId: outsider.id })));
	record('gate: wallet rule compiler', r.value?.error === 'unavailable' && r.calls === 0, `answer ${r.value?.error || r.value?.provider}, xAI calls ${r.calls}`);
});
await step('gate: materials by prompt', async () => {
	const r = await counted(() => as(false, () => buildMaterialGraph({ prompt: materialPrompt, userId: outsider.id }).catch((err) => ({ error: err.code }))));
	record('gate: materials by prompt', r.calls === 0 && r.value?.provider !== 'xai', `answer ${r.value?.provider || r.value?.error}, xAI calls ${r.calls}`);
});
await step('gate: image edit and the Workflows Edit step', async () => {
	const grant = await as(false, () => xaiKeyFor(outsider.id));
	const avail = imageStepAvailability({ op: 'edit' }, grant);
	const r = await counted(() => as(false, () => editXaiImage('make it gold', [source], xaiCallKey(grant)).catch((err) => ({ error: err.kind || err.code }))));
	record('gate: image edit and the Workflows Edit step', !avail.ok && avail.error?.code === 'image_unavailable' && r.value?.error === 'no_key' && r.calls === 0,
		`step ${avail.ok ? 'open' : avail.error?.code}, edit ${r.value?.error || 'ran'}, xAI calls ${r.calls}`);
});

// 2. The lanes, for an internal account.
await step('narration', async () => {
	const r = await counted(() => as(true, () => narrate.grokNarration({ facts, designTitle: design.title, step: 1, designId: design.id })));
	const ok = Boolean(r.value?.text) && narrate.inventedNumbers(r.value.text, facts).length === 0 && r.calls >= 1;
	record('narration', ok, `${r.value?.model || 'no answer'}, ${r.ms} ms, ${r.value?.text?.length || 0} chars: "${String(r.value?.text || '').slice(0, 90)}..."`);
});
await step('wallet rule compiler', async () => {
	const r = await counted(() => as(true, () => compileIntentFromText(intentText, { ...intentCtx, userId: internal.id })));
	const intent = r.value?.intent;
	const ok = r.value?.ok === true && r.value?.provider === 'grok' && intent?.trigger?.type === 'on_tip_received' && intent?.action?.type === 'tip';
	record('wallet rule compiler', ok, `${r.value?.provider || r.value?.error}${r.value?.ok ? '' : ` (${r.value?.error}: ${r.value?.clarify || r.value?.message})`}, ${r.ms} ms, trigger ${intent?.trigger?.type}, action ${intent?.action?.type} ${JSON.stringify(intent?.action?.config || intent?.action_config || {})}`);
});
await step('materials by prompt', async () => {
	const r = await counted(() => as(true, () => buildMaterialGraph({ prompt: materialPrompt, userId: internal.id })));
	const nodes = r.value?.graph?.nodes?.length || 0;
	record('materials by prompt', r.value?.provider === 'xai' && nodes > 0, `${r.value?.provider} ${r.value?.model}, key ${r.value?.key_source}, ${nodes} nodes, repaired ${r.value?.repaired}, ${r.ms} ms`);
});
await step('image edit', async () => {
	const grant = await as(true, () => xaiKeyFor(internal.id));
	const r = await counted(() => as(true, () => editXaiImage('Recolor it in polished gold, keep the shape and framing.', [source], {
		...xaiCallKey(grant), track: { userId: internal.id, tool: 'grok_internal_check' },
	})));
	const bytes = r.value?.bytes?.length || 0;
	if (args.out && bytes) {
		await mkdir(args.out, { recursive: true });
		await writeFile(`${args.out}/image-edit.${r.value.mime === 'image/png' ? 'png' : 'jpg'}`, r.value.bytes);
	}
	record('image edit', bytes > 1000, `${r.value?.model}, ${r.value?.mime}, ${bytes} bytes, ${r.ms} ms`);
});

// 3. The ledger.
await step('usage ledger', async () => {
	// Grok Imagine books its row through a deferred import, so flush until every
	// lane this run spent on has landed (or two seconds pass).
	const want = ['chat', 'image', 'other'];
	let rows = [];
	for (let i = 0; i < 20; i++) {
		await flushXaiUsage();
		rows = await sql`select lane, model, meta->>'tool' as tool, count(*)::int as n, sum(cost_usd_micro)::bigint as micro,
			array_agg(distinct cost_source) as src, bool_and(account_id = ${internal.id}) as internal_only, bool_and(account_id is null) as no_account
			from xai_usage group by lane, model, meta->>'tool' order by lane, model`;
		if (want.every((l) => rows.some((r) => r.lane === l))) break;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	const [{ outsiderRows }] = await sql`select count(*)::int as "outsiderRows" from xai_usage where account_id = ${outsider.id}`;
	const who = (r) => (r.internal_only ? 'internal account' : r.no_account ? 'no account (anonymous endpoint)' : 'other account');
	for (const r of rows) console.log(`      ${r.lane.padEnd(6)} ${r.model.padEnd(24)} ${String(r.tool || '-').padEnd(16)} ${r.n} call(s)  $${(Number(r.micro) / 1e6).toFixed(6)}  ${r.src.join(',')}  ${who(r)}`);
	const lanes = new Set(rows.map((r) => r.lane));
	// Anatomy narration is a public endpoint with no account to book to; every
	// other lane here passes the internal account.
	const accountsOk = rows.every((r) => r.internal_only || (r.tool === 'anatomy_narrate' && r.no_account));
	const ok = want.every((l) => lanes.has(l)) && outsiderRows === 0 && accountsOk && rows.every((r) => Number(r.micro) > 0);
	record('usage ledger', ok, `${rows.reduce((n, r) => n + r.n, 0)} row(s) on lanes ${[...lanes].join(', ')}, outsider rows ${outsiderRows}`);
});

console.log(`\nxAI requests in this run: ${xaiCalls.length} (${[...new Set(xaiCalls)].join(', ')})`);
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `${failed.length} check(s) failed` : `all ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
