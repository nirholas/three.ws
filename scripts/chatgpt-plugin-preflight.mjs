#!/usr/bin/env node
/**
 * Plays the reviewer against the live plugin server. Run it after a deploy and
 * again on the day of submission; submit only when it ends with "Ready".
 *
 *   node scripts/chatgpt-plugin-preflight.mjs [--endpoint=https://three.ws/api/mcp-plugin] [--rounds=3]
 *
 * It calls every tool with real arguments, several times, as a person with no
 * account. Each answer must arrive well inside the 60-second limit, match its
 * published schema and need no sign-in. It also opens the listing pages, reads
 * the views, and checks that the server matches this checkout's package.
 */
import Ajv from 'ajv';
import { createHash, randomUUID } from 'node:crypto';
import { loadPackage, problemsWith } from './build-chatgpt-plugin.mjs';

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || d;
const ENDPOINT = arg('endpoint', 'https://three.ws/api/mcp-plugin');
const ROUNDS = Number(arg('rounds', '3'));
const SLOW_MS = 30_000;
const TOKEN = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const MODEL = 'https://three.ws/cdn/objects/polyhaven/glb/ArmChair_01.glb';

const ajv = new Ajv({ strict: false });
const subject = `preflight-${randomUUID()}`;
const failures = [];
const fail = (m) => {
	failures.push(m);
	console.log(`FAIL  ${m}`);
};

async function rpc(method, params = {}, patience = 3) {
	const started = Date.now();
	const res = await fetch(ENDPOINT, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'openai/subject': subject } } }),
		signal: AbortSignal.timeout(60_000),
	});
	// This makes more calls a minute than one person is allowed, so it waits its
	// turn. A reviewer works far slower and never meets the limit.
	if (res.status === 429 && patience) {
		await res.body?.cancel();
		await new Promise((done) => setTimeout(done, (Number(res.headers.get('retry-after')) || 30) * 1000 + 500));
		return rpc(method, params, patience - 1);
	}
	const body = await res.json();
	if (body.error) throw new Error(`${body.error.code} ${body.error.message}`);
	return { result: body.result, ms: Date.now() - started };
}

/** A recent payment on our own token's market, so the lookup is always real. */
async function recentSignature() {
	const res = await fetch(new URL('/api/solana-rpc', ENDPOINT), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignaturesForAddress', params: [TOKEN, { limit: 5 }] }),
		signal: AbortSignal.timeout(30_000),
	});
	return (await res.json()).result?.find((s) => !s.err)?.signature || null;
}

const ARGS = {
	speak_as_guide: { text: 'Welcome to the team, we are glad you are here!', mood: 'excited' },
	search_3d_models: { query: 'wooden chair' },
	view_3d_model: { id: 'object:ArmChair_01' },
	get_3d_model_code: { id: 'object:ArmChair_01' },
	inspect_3d_model: { url: MODEL },
	check_3d_print: { url: MODEL },
	show_sign_language: { text: 'hello thank you' },
	view_wallet: { wallet: 'threews.sol' },
	resolve_wallet_name: { name_or_address: 'threews.sol' },
	get_token: { address: TOKEN },
	check_token_safety: { address: TOKEN },
	get_token_holders: { address: TOKEN },
	find_coin: { query: 'Solana' },
	get_coin: { coin: 'Solana' },
	get_price_history: { coin: 'Solana', days: 30 },
	get_crypto_news: { topic: 'Solana' },
};

const pack = await loadPackage();
for (const m of problemsWith(pack)) fail(`package: ${m}`);

const init = (await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'preflight', version: '1' } })).result;
if (init.instructions !== pack.instructions) fail('the live server instructions differ from this checkout: deploy first');
const tools = (await rpc('tools/list')).result.tools;
const print = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
for (const t of pack.tools) if (print(tools.find((x) => x.name === t.name)) !== print(t)) fail(`${t.name}: the live tool differs from this checkout: deploy first`);
for (const t of tools) if (!pack.tools.some((x) => x.name === t.name)) fail(`${t.name}: live but not in this checkout`);

for (const r of (await rpc('resources/list')).result.resources) {
	const [c] = (await rpc('resources/read', { uri: r.uri })).result.contents;
	if (!c.text.startsWith('<!doctype html>')) fail(`${r.uri}: the view did not load`);
	for (const [, src] of c.text.matchAll(/https:\/\/cdn\.jsdelivr\.net\/[^"'\s)]+/g).map((x) => [x, x[0]])) {
		const res = await fetch(src, { signal: AbortSignal.timeout(20_000) });
		if (!res.ok) fail(`${r.uri}: ${src} answered ${res.status}`);
	}
}

const signature = await recentSignature().catch(() => null);
if (signature) ARGS.check_payment = { signature };
else fail('check_payment: no recent payment could be found to test with');

for (const t of tools) {
	if (t.name === 'check_payment' && !signature) continue;
	const valid = ajv.compile(t.outputSchema);
	const times = [];
	let problem = null;
	for (let i = 0; i < ROUNDS && !problem; i++) {
		try {
			const { result, ms } = await rpc('tools/call', { name: t.name, arguments: ARGS[t.name] || {} });
			times.push(ms);
			if (result.isError) problem = result.content[0].text;
			else if (!valid(result.structuredContent)) problem = `result does not match its schema: ${ajv.errorsText(valid.errors)}`;
			else if (ms > SLOW_MS) problem = `took ${(ms / 1000).toFixed(1)} s`;
			else if (Object.values(result.structuredContent).some((v) => Array.isArray(v)) && !Object.values(result.structuredContent).some((v) => Array.isArray(v) && v.length)) problem = 'answered with an empty list';
		} catch (err) {
			problem = err.message;
		}
	}
	if (problem) fail(`${t.name}: ${problem}`);
	else console.log(`ok    ${t.name} (${times.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(', ')})`);
}

const ui = pack.manifest.extensions['com.openai'].interface;
for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) {
	const res = await fetch(ui[k], { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
	const html = await res.text();
	if (res.status !== 200) fail(`${k}: ${ui[k]} answered ${res.status}`);
	else if (!/three\.ws/.test(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ''))) fail(`${k}: the page text does not load without scripts`);
	else if (k === 'privacyPolicyURL' && !html.includes('/api/mcp-plugin')) fail('privacyPolicyURL: the live policy does not describe the plugin yet');
}
const challenge = await fetch(new URL('/.well-known/openai-apps-challenge', ENDPOINT), { signal: AbortSignal.timeout(20_000) });
const token = await challenge.text();
if (!challenge.ok || !/^\S{20,200}$/.test(token.trim())) fail('the domain verification token is not served');

console.log(failures.length ? `\nNot ready: ${failures.length} problem(s).` : '\nReady. Run the eight prompts in the assistant on web and mobile, then submit.');
process.exit(failures.length ? 1 : 0);
