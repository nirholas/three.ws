#!/usr/bin/env node
/**
 * Checks the live 3D Library connector the way a directory reviewer would. Run
 * it after a deploy and again before submitting; submit only on "Ready".
 *
 *   node scripts/mcp-3d-library-preflight.mjs [--endpoint=https://three.ws/api/mcp-3d-library]
 *
 * It calls every tool with real arguments, checks each answer against its
 * published schema, and confirms the views, the listing pages and the model
 * files load from the origin Claude gives this address.
 */
import Ajv from 'ajv';
import { createHash } from 'node:crypto';

const ENDPOINT = process.argv.find((a) => a.startsWith('--endpoint='))?.slice(11) || 'https://three.ws/api/mcp-3d-library';
const SITE = new URL(ENDPOINT).origin;
const MODEL = 'https://three.ws/cdn/objects/polyhaven/glb/ArmChair_01.glb';
const SLOW_MS = 30_000;
const ARGS = {
	speak_as_guide: { text: 'Welcome to the team, we are glad you are here!', mood: 'happy' },
	search_3d_models: { query: 'wooden chair' },
	view_3d_model: { id: 'object:ArmChair_01' },
	get_3d_model_code: { id: 'object:ArmChair_01', framework: 'react' },
	inspect_3d_model: { url: MODEL },
	check_3d_print: { url: MODEL },
	show_sign_language: { text: 'hello thank you' },
	list_signs: {},
};

const failures = [];
const fail = (m) => {
	failures.push(m);
	console.log(`FAIL  ${m}`);
};

async function rpc(method, params = {}) {
	const started = Date.now();
	const res = await fetch(ENDPOINT, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) throw new Error(`${method} answered ${res.status}`);
	const body = await res.json();
	if (body.error) throw new Error(`${body.error.code} ${body.error.message}`);
	return { result: body.result, ms: Date.now() - started };
}

try {
	await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'preflight', version: '1' } });
	const { tools } = (await rpc('tools/list')).result;
	for (const name of Object.keys(ARGS)) if (!tools.some((t) => t.name === name)) fail(`${name}: not published`);

	const ajv = new Ajv({ strict: false });
	let modelUrl = null;
	for (const t of tools) {
		if (!t.title || t.annotations?.readOnlyHint !== true) fail(`${t.name}: needs a title and readOnlyHint`);
		if (!ARGS[t.name]) {
			fail(`${t.name}: published but not tested here`);
			continue;
		}
		try {
			const { result, ms } = await rpc('tools/call', { name: t.name, arguments: ARGS[t.name] });
			const valid = ajv.compile(t.outputSchema);
			if (result.isError) fail(`${t.name}: ${result.content[0].text}`);
			else if (!valid(result.structuredContent)) fail(`${t.name}: result does not match its schema: ${ajv.errorsText(valid.errors)}`);
			else if (ms > SLOW_MS) fail(`${t.name}: took ${(ms / 1000).toFixed(1)} s`);
			else console.log(`ok    ${t.name} (${(ms / 1000).toFixed(1)} s)`);
			if (t.name === 'view_3d_model') modelUrl = result.structuredContent?.model_url;
		} catch (err) {
			fail(`${t.name}: ${err.message}`);
		}
	}

	const domain = `${createHash('sha256').update(ENDPOINT).digest('hex').slice(0, 32)}.claudemcpcontent.com`;
	for (const r of (await rpc('resources/list')).result.resources) {
		const [c] = (await rpc('resources/read', { uri: r.uri })).result.contents;
		const ui = c._meta?.ui || {};
		if (ui.domain !== domain) fail(`${r.uri}: names ${ui.domain}, Claude expects ${domain}`);
		for (const src of new Set(c.text.match(/https:\/\/cdn\.jsdelivr\.net\/[^"'\s)]+/g))) {
			const res = await fetch(src, { signal: AbortSignal.timeout(20_000) });
			if (!res.ok) fail(`${r.uri}: ${src} answered ${res.status}`);
		}
	}
	if (modelUrl) {
		const res = await fetch(modelUrl, { headers: { origin: `https://${domain}` }, signal: AbortSignal.timeout(30_000) });
		await res.body?.cancel();
		if (!res.ok || !['*', `https://${domain}`].includes(res.headers.get('access-control-allow-origin'))) fail('the model file does not load from the view');
	}
} catch (err) {
	fail(err.message);
}

for (const [path, needs] of [['/3d-library', ENDPOINT], ['/legal/privacy', 'id="3d-library"'], ['/support', 'three.ws']]) {
	try {
		const res = await fetch(SITE + path, { signal: AbortSignal.timeout(30_000) });
		if (!res.ok || !(await res.text()).includes(needs)) fail(`${path}: answered ${res.status} or is missing "${needs}"`);
	} catch (err) {
		fail(`${path}: ${err.message}`);
	}
}

console.log(failures.length ? `\nNot ready: ${failures.length} problem(s).` : '\nReady. Add it to Claude, try every tool, then submit.');
process.exit(failures.length ? 1 : 0);
