#!/usr/bin/env node
// Measure every pipeline the teams studio (/api/mcp-studio/teams) builds on,
// against a live deployment, with a free account's API key.
//
//   THREEWS_API_KEY=sk_live_... node scripts/studio-lane-health.mjs [--base https://three.ws] [--runs 5] [--generate] [--out file.json]
//
// Cheap, deterministic lanes (optimize, printable, poster render, turntable
// render, AR, upload presign) run --runs times and report median and 90th
// percentile. The GPU generation lanes (text to 3D, photo to 3D) run once each,
// and only with --generate, because each real run spends a slot of the shared
// free GPU budget. Unconfigured workers are detected from the endpoint's own
// answer, so nothing is reported as working that did not work.

import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(`--${name}`);
	return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};
const BASE = opt('base', 'https://three.ws').replace(/\/$/, '');
const RUNS = Math.max(1, Number(opt('runs', '3')) || 3);
const GENERATE = argv.includes('--generate');
const OUT = opt('out', null);
const KEY = process.env.THREEWS_API_KEY;
if (!KEY) {
	console.error('Set THREEWS_API_KEY to a three.ws API key (a free account works).');
	process.exit(2);
}
// A CC0 model from the three.ws catalog (Poly Haven), 5,626 triangles.
const SAMPLE_GLB = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/objects/polyhaven/glb/ArmChair_01.glb';
const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };

async function timed(fn) {
	const t0 = Date.now();
	try {
		const r = await fn();
		return { ms: Date.now() - t0, ...r };
	} catch (err) {
		return { ms: Date.now() - t0, ok: false, evidence: `${err?.name || 'error'}: ${err?.message || err}` };
	}
}

async function post(path, body, timeoutMs = 120_000) {
	const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: auth, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
	const text = await res.text();
	let data = {};
	try {
		data = JSON.parse(text);
	} catch {
		data = { raw: text.slice(0, 200) };
	}
	return { status: res.status, data };
}

async function mcp(name, args, timeoutMs = 120_000) {
	const res = await fetch(`${BASE}/api/mcp-studio`, {
		method: 'POST',
		headers: { ...auth, accept: 'application/json, text/event-stream' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
		signal: AbortSignal.timeout(timeoutMs),
	});
	const body = await res.json();
	return body?.result || { isError: true, content: [{ text: JSON.stringify(body?.error || body).slice(0, 200) }] };
}

const state = (status, data) => {
	if (status === 501 || status === 503 || data?.error === 'unconfigured' || data?.error === 'rig_unconfigured') return 'unconfigured';
	if (status === 402) return 'gated';
	return status >= 200 && status < 300 ? 'ok' : 'down';
};

const LANES = {
	optimize: () => post('/api/forge-remesh', { mesh_url: SAMPLE_GLB, remesh_mode: 'triangle', operation: 'simplify', target_faces: 2500 }).then(({ status, data }) => ({ ok: status === 200 && Boolean(data.result_url), state: state(status, data), evidence: `${status} ${data.before?.triangles ?? '?'} to ${data.after?.triangles ?? '?'} triangles` })),
	printable: () => post('/api/print/prepare', { glbUrl: SAMPLE_GLB, targetHeightMm: 120 }, 180_000).then(({ status, data }) => ({ ok: status === 200 && Boolean(data.assets?.stl), state: state(status, data), evidence: `${status} watertight=${data.after?.watertight} score=${data.after?.score} strategy=${data.repair?.strategy}` })),
	poster: async () => {
		const res = await fetch(`${BASE}/api/render/glb?glbUrl=${encodeURIComponent(SAMPLE_GLB)}&width=1200&height=675&t=${Date.now()}`, { signal: AbortSignal.timeout(60_000) });
		const bytes = (await res.arrayBuffer()).byteLength;
		return { ok: res.ok && /png/.test(res.headers.get('content-type') || ''), state: res.ok ? 'ok' : 'down', evidence: `${res.status} ${bytes} bytes` };
	},
	turntable_gif: async () => {
		const res = await fetch(`${BASE}/api/render/animate?src=${encodeURIComponent(SAMPLE_GLB)}&spin=360&frames=24&size=320&format=gif&t=${Date.now()}`, { signal: AbortSignal.timeout(90_000) });
		const bytes = (await res.arrayBuffer()).byteLength;
		return { ok: res.ok, state: res.ok ? 'ok' : 'down', evidence: `${res.status} ${bytes} bytes` };
	},
	ar: async () => {
		const res = await fetch(`${BASE}/api/ar?src=${encodeURIComponent(SAMPLE_GLB)}`, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
		return { ok: res.status < 400, state: res.status < 400 ? 'ok' : 'down', evidence: `${res.status}` };
	},
	upload_presign: () => post('/api/forge-upload', { content_type: 'image/png', size_bytes: 1024 }).then(({ status, data }) => ({ ok: status === 200 && Boolean(data.upload_url), state: state(status, data), evidence: `${status}` })),
};
const ONCE = {
	stylize: () => post('/api/forge-stylize', { mesh_url: SAMPLE_GLB, style: 'voxel' }).then(({ status, data }) => ({ ok: status === 202 || status === 200, state: state(status, data), evidence: `${status} ${data.error || data.status || ''}` })),
	gameready_worker: () => post('/api/forge-gameready', { mesh_url: SAMPLE_GLB, engine: 'gltf' }).then(({ status, data }) => ({ ok: status === 202, state: state(status, data), evidence: `${status} ${data.error || ''}` })),
	auto_rig: () => post('/api/forge?action=rig', { glb_url: SAMPLE_GLB }).then(({ status, data }) => ({ ok: status === 200 || status === 202, state: state(status, data), evidence: `${status} ${data.error || ''}` })),
	text_to_motion: () => post('/api/forge-motion', { prompt: 'waving hello' }).then(({ status, data }) => ({ ok: status === 202, state: state(status, data), evidence: `${status} ${data.error || ''}` })),
	sketch: async () => {
		const res = await fetch(`${BASE}/api/forge?health=1`, { signal: AbortSignal.timeout(30_000) });
		const h = await res.json();
		const lane = h.backends?.triposg;
		return { ok: lane?.status === 'ok', state: lane?.status === 'ok' ? 'ok' : lane?.status || 'unknown', evidence: lane?.message || 'no triposg lane in health' };
	},
};

async function generate(tool, args) {
	// Submit, then collect with get_job; a busy answer is repeated after its
	// retry_after, the way the teams server tells a bot to do it.
	const deadline = Date.now() + 8 * 60_000;
	let last = '';
	while (Date.now() < deadline) {
		const r = await mcp(tool, args);
		const sc = r.structuredContent || {};
		if (sc.glb_url || sc.glbUrl) return { ok: true, state: 'ok', evidence: `done inline ${sc.glb_url || sc.glbUrl}` };
		if (sc.status === 'pending' && sc.job_id) {
			while (Date.now() < deadline) {
				await new Promise((res) => setTimeout(res, 15_000));
				const g = await mcp('get_job', { job_id: sc.job_id });
				const gs = g.structuredContent || {};
				if (gs.status === 'done' && (gs.glb_url || gs.glbUrl)) return { ok: true, state: 'ok', evidence: `done ${gs.glb_url || gs.glbUrl}` };
				last = (g.content?.[0]?.text || '').split('\n')[0];
				if (gs.status === 'failed') break;
			}
		} else {
			last = (r.content?.[0]?.text || '').split('\n')[0];
		}
		await new Promise((res) => setTimeout(res, 15_000));
	}
	return { ok: false, state: 'degraded', evidence: `no model within 8 min; last: ${last.slice(0, 160)}` };
}

const pct = (arr, p) => {
	const s = [...arr].sort((a, b) => a - b);
	return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
};

const results = { base: BASE, measured_at: new Date().toISOString(), runs: RUNS, lanes: {} };
for (const [name, fn] of Object.entries(LANES)) {
	const samples = [];
	for (let i = 0; i < RUNS; i += 1) samples.push(await timed(fn));
	const okMs = samples.filter((s) => s.ok).map((s) => s.ms);
	results.lanes[name] = { state: samples.every((s) => s.ok) ? 'ok' : samples.some((s) => s.ok) ? 'degraded' : samples[0].state, ok: okMs.length, of: RUNS, median_ms: pct(okMs, 50), p90_ms: pct(okMs, 90), evidence: samples.at(-1).evidence };
}
for (const [name, fn] of Object.entries(ONCE)) {
	const s = await timed(fn);
	results.lanes[name] = { state: s.state, ok: s.ok ? 1 : 0, of: 1, ms: s.ms, evidence: s.evidence };
}
if (GENERATE) {
	for (const [name, tool, args] of [
		['text_to_3d', 'forge_free', { prompt: 'a ceramic coffee mug with a wooden handle' }],
		['photo_to_3d', 'mesh_forge', { image_url: `${BASE}/api/render/glb?glbUrl=${encodeURIComponent(SAMPLE_GLB)}&width=1024&height=1024` }],
	]) {
		const s = await timed(() => generate(tool, args));
		results.lanes[name] = { state: s.state, ok: s.ok ? 1 : 0, of: 1, ms: s.ms, evidence: s.evidence };
	}
}

if (OUT) writeFileSync(OUT, `${JSON.stringify(results, null, 2)}\n`);
console.log('| Lane | State | OK | Median | p90 | Evidence |');
console.log('|---|---|---|---|---|---|');
for (const [name, r] of Object.entries(results.lanes)) {
	const ms = (v) => (v == null ? '' : `${(v / 1000).toFixed(1)} s`);
	console.log(`| ${name} | ${r.state} | ${r.ok}/${r.of} | ${ms(r.median_ms ?? r.ms)} | ${ms(r.p90_ms)} | ${String(r.evidence).replace(/\|/g, '/')} |`);
}
