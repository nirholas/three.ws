#!/usr/bin/env node
// Measure the self-hosted reference-image engine (workers/model-image) on its
// real Cloud Run L4, candidate by candidate, against the keyless rung it backs.
//
//   1. Per candidate, the service is switched with a config-only
//      `gcloud run services update --update-env-vars IMAGE_MODEL=<model>`.
//   2. Cold starts: before each sample the revision is bumped (BENCH_NONCE) and
//      the bench waits until Cloud Monitoring shows zero instances, so the
//      request below really starts a container. Each sample records the round
//      trip the caller saw and the instance's own process-start-to-ready time,
//      and must come back flagged `cold` by the worker.
//   3. Warm: the 30 fixed prompts with their fixed seeds, one at a time:
//      generation time on the GPU, round trip, peak VRAM.
//   4. Quality: every image goes through the two checks the Forge ladder uses,
//      isBlankFrame and the reference-image judge validateForgeImage.
//   5. Determinism: the first N prompts again with the same seed; the PNG bytes
//      must hash the same.
//   6. Keyless side by side: the same prompts and seeds through the keyless
//      rung's own endpoint (image.pollinations.ai, model flux), paced to its
//      one-image-per-45-seconds free tier, scored the same way.
//
// The prompts are the ladder's real shape: each is passed through
// enhanceFluxPrompt exactly as textToImage does before any rung sees it.
//
// Usage, for the owner, with gcloud signed in to aerial-vehicle-466722-p5:
//   node scripts/nvidia-image-engine-bench.mjs
//
//   --models sana-sprint-1.6b,flux2-klein-4b   candidates, in order
//   --cold 5 --warm 30 --determinism 3
//   --no-keyless                               skip the side by side
//   --keyless-gap 46                           seconds between keyless calls
//   --zero-wait-min 30                         longest wait for scale to zero
//   --service model-image --region us-east4 --project aerial-vehicle-466722-p5
//   --out docs/nvidia/evals --date YYYY-MM-DD
//
// Keys come from the environment, or from the live three-ws-api service via
// scripts/read-service-env.mjs when unset, and are never printed:
// GCP_RECONSTRUCTION_KEY (the worker's shared key) and NVIDIA_API_KEY (the
// judge's vision lane).
//
// Output: <out>/image-engine-<date>.json (every sample) and
// <out>/image-engine-<date>-results.md (the tables the eval doc quotes).
//
// Cost: each cold sample waits for Cloud Run's idle scale-down (about 15
// minutes), so a full two-candidate run takes roughly three hours of wall
// clock and bills the L4 only while an instance exists.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { BENCH_PROMPTS, latencySummary, qualitySummary, renderResultsMarkdown, verdict } from './lib/image-engine-bench.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const KEYLESS_MODEL = 'pollinations/flux';
const POLLINATIONS_SEED_MAX = 2_147_483_647;

function parseArgs(argv) {
	const o = {
		models: ['sana-sprint-1.6b', 'flux2-klein-4b'],
		cold: 5,
		warm: 30,
		determinism: 3,
		keyless: true,
		keylessGap: 46,
		zeroWaitMin: 30,
		service: 'model-image',
		region: 'us-east4',
		project: 'aerial-vehicle-466722-p5',
		out: path.join(ROOT, 'docs/nvidia/evals'),
		date: new Date().toISOString().slice(0, 10),
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--models') o.models = next().split(',').map((s) => s.trim()).filter(Boolean);
		else if (a === '--cold') o.cold = Number(next());
		else if (a === '--warm') o.warm = Number(next());
		else if (a === '--determinism') o.determinism = Number(next());
		else if (a === '--no-keyless') o.keyless = false;
		else if (a === '--keyless-gap') o.keylessGap = Number(next());
		else if (a === '--zero-wait-min') o.zeroWaitMin = Number(next());
		else if (a === '--service') o.service = next();
		else if (a === '--region') o.region = next();
		else if (a === '--project') o.project = next();
		else if (a === '--out') o.out = path.resolve(next());
		else if (a === '--date') o.date = next();
		else throw new Error(`unknown argument: ${a}`);
	}
	if (!(o.warm >= 1 && o.warm <= BENCH_PROMPTS.length)) throw new Error(`--warm is 1 to ${BENCH_PROMPTS.length}`);
	if (o.determinism > o.warm) throw new Error('--determinism cannot exceed --warm');
	return o;
}

function loadServiceEnv(name) {
	if (process.env[name]) return process.env[name];
	const v = execFileSync('node', [path.join(ROOT, 'scripts/read-service-env.mjs'), `^${name}$`, '--raw'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'inherit'],
	}).trim();
	if (!v) throw new Error(`${name} is not set and could not be read from three-ws-api`);
	process.env[name] = v;
	return v;
}

function gcloud(args) {
	return execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function serviceUrl(o) {
	if (process.env.MODEL_IMAGE_URL) return process.env.MODEL_IMAGE_URL.replace(/\/+$/, '');
	return gcloud(['run', 'services', 'describe', o.service, '--region', o.region, '--project', o.project, '--format=value(status.url)']);
}

/** A config-only update: a new revision, nothing else changes. */
function updateService(o, vars) {
	const pairs = Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(',');
	console.log(`[bench] gcloud run services update ${o.service} --update-env-vars ${pairs}`);
	gcloud(['run', 'services', 'update', o.service, '--region', o.region, '--project', o.project, `--update-env-vars=${pairs}`, '--quiet']);
}

/** Instances of the service seen by Cloud Monitoring over the last few minutes. */
async function recentInstances(o) {
	const token = gcloud(['auth', 'print-access-token']);
	const end = new Date();
	const start = new Date(end.getTime() - 4 * 60_000);
	const filter = `metric.type="run.googleapis.com/container/instance_count" AND resource.labels.service_name="${o.service}"`;
	const q = new URLSearchParams({ filter, 'interval.startTime': start.toISOString(), 'interval.endTime': end.toISOString() });
	const res = await fetch(`https://monitoring.googleapis.com/v3/projects/${o.project}/timeSeries?${q}`, {
		headers: { authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(15_000),
	});
	if (!res.ok) throw new Error(`Cloud Monitoring answered ${res.status}`);
	const body = await res.json();
	let max = 0;
	for (const ts of body.timeSeries || []) {
		for (const p of ts.points || []) max = Math.max(max, Number(p.value?.int64Value ?? p.value?.doubleValue ?? 0));
	}
	return max;
}

/** Wait until no instance has existed for the last four minutes. */
async function waitForZero(o) {
	const deadline = Date.now() + o.zeroWaitMin * 60_000;
	while (Date.now() < deadline) {
		const n = await recentInstances(o);
		if (n === 0) return true;
		console.log(`[bench]   ${n} instance(s) still up; waiting for scale to zero`);
		await sleep(60_000);
	}
	return false;
}

async function engineGenerate(url, key, p) {
	const started = Date.now();
	const res = await fetch(`${url}/generate`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
		body: JSON.stringify({ prompt: p.enhanced, aspect_ratio: '1:1', seed: p.seed }),
		signal: AbortSignal.timeout(600_000),
	});
	const roundTripMs = Date.now() - started;
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`engine ${res.status}: ${body.detail || 'no detail'}`);
	return { ...body, round_trip_ms: roundTripMs };
}

async function download(url) {
	const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
	if (!res.ok) throw new Error(`download ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function judge(imageUrl, bytes, tools) {
	const blank = await tools.isBlankFrame(bytes);
	if (blank) return verdict({ blank: true });
	return verdict({ judge: await tools.validateForgeImage(imageUrl, { track: { tool: 'bench.image-engine' } }) });
}

async function runCandidate(o, url, key, model, prompts, tools) {
	console.log(`\n[bench] candidate ${model}`);
	updateService(o, { IMAGE_MODEL: model, BENCH_NONCE: `${model}-${Date.now()}` });

	const cold = [];
	for (let i = 0; i < o.cold; i++) {
		if (i > 0) updateService(o, { BENCH_NONCE: `${model}-cold${i}-${Date.now()}` });
		const zero = await waitForZero(o);
		const p = prompts[i % prompts.length];
		try {
			const r = await engineGenerate(url, key, p);
			cold.push({ i, scaled_to_zero_first: zero, cold_flag: r.cold === true, round_trip_ms: r.round_trip_ms, load_ms: r.load_ms, gen_ms: r.gen_ms });
			console.log(`[bench]   cold ${i + 1}/${o.cold}: round trip ${r.round_trip_ms} ms, instance load ${r.load_ms} ms, cold flag ${r.cold}`);
		} catch (err) {
			cold.push({ i, scaled_to_zero_first: zero, error: err.message });
			console.log(`[bench]   cold ${i + 1}/${o.cold}: ${err.message}`);
		}
	}

	const samples = [];
	for (const p of prompts.slice(0, o.warm)) {
		try {
			const r = await engineGenerate(url, key, p);
			const bytes = await download(r.image_url);
			samples.push({
				id: p.id,
				seed: p.seed,
				image_url: r.image_url,
				sha256: sha256(bytes),
				gen_ms: r.gen_ms,
				round_trip_ms: r.round_trip_ms,
				vram_peak_mb: r.vram_peak_mb,
				cold: r.cold,
				verdict: await judge(r.image_url, bytes, tools),
			});
		} catch (err) {
			samples.push({ id: p.id, seed: p.seed, verdict: verdict({ error: err.message }) });
		}
		const s = samples.at(-1);
		console.log(`[bench]   ${p.id} ${s.verdict.outcome}${s.gen_ms ? `, gen ${s.gen_ms} ms` : ''}`);
	}

	let identical = 0;
	const checks = [];
	for (const p of prompts.slice(0, o.determinism)) {
		const first = samples.find((s) => s.id === p.id);
		if (!first?.sha256) continue;
		try {
			const r = await engineGenerate(url, key, p);
			const same = sha256(await download(r.image_url)) === first.sha256;
			if (same) identical++;
			checks.push({ id: p.id, identical: same });
		} catch (err) {
			checks.push({ id: p.id, error: err.message });
		}
	}

	const warmSamples = samples.filter((s) => !s.cold && Number.isFinite(s.gen_ms));
	return {
		model,
		cold: {
			samples: cold,
			round_trip: latencySummary(cold.map((c) => c.round_trip_ms)),
			load: latencySummary(cold.map((c) => c.load_ms)),
		},
		warm: {
			gen: latencySummary(warmSamples.map((s) => s.gen_ms)),
			round_trip: latencySummary(warmSamples.map((s) => s.round_trip_ms)),
			vram_peak_mb: Math.max(0, ...samples.map((s) => s.vram_peak_mb).filter(Number.isFinite)) || null,
		},
		quality: qualitySummary(samples.map((s) => s.verdict)),
		determinism: { checked: checks.length, identical, checks },
		samples,
	};
}

/** The keyless rung's own request (api/_mcp3d/text-to-image.js pollinationsImage). */
async function keylessGenerate(p) {
	const q = new URLSearchParams({ width: '1024', height: '1024', nologo: 'true', model: 'flux', seed: String(p.seed % (POLLINATIONS_SEED_MAX + 1)) });
	const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(p.enhanced.slice(0, 1_000))}?${q}`;
	for (let attempt = 0; attempt < 4; attempt++) {
		const started = Date.now();
		const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
		const roundTripMs = Date.now() - started;
		if (res.ok) return { url, bytes: Buffer.from(await res.arrayBuffer()), round_trip_ms: roundTripMs };
		if (res.status !== 429 && res.status !== 402) throw new Error(`keyless ${res.status}`);
		const wait = Math.min(120, Number(res.headers.get('retry-after')) || 45);
		console.log(`[bench]   keyless said wait ${wait} s`);
		await sleep(wait * 1000);
	}
	throw new Error('keyless refused four times');
}

async function runKeyless(o, prompts, tools) {
	console.log('\n[bench] keyless rung, same prompts and seeds');
	const samples = [];
	for (const [i, p] of prompts.slice(0, o.warm).entries()) {
		if (i > 0) await sleep(o.keylessGap * 1000);
		try {
			const r = await keylessGenerate(p);
			samples.push({ id: p.id, seed: p.seed, round_trip_ms: r.round_trip_ms, verdict: await judge(r.url, r.bytes, tools) });
		} catch (err) {
			samples.push({ id: p.id, seed: p.seed, verdict: verdict({ error: err.message }) });
		}
		console.log(`[bench]   ${p.id} ${samples.at(-1).verdict.outcome}`);
	}
	return {
		model: KEYLESS_MODEL,
		round_trip: latencySummary(samples.map((s) => s.round_trip_ms)),
		quality: qualitySummary(samples.map((s) => s.verdict)),
		samples,
	};
}

async function main() {
	const o = parseArgs(process.argv.slice(2));
	const key = loadServiceEnv('GCP_RECONSTRUCTION_KEY');
	loadServiceEnv('NVIDIA_API_KEY');
	const url = serviceUrl(o);
	const { enhanceFluxPrompt, isBlankFrame } = await import('../api/_mcp3d/text-to-image.js');
	const { validateForgeImage } = await import('../api/_lib/forge-image-validate.js');
	const tools = { isBlankFrame, validateForgeImage };
	const prompts = BENCH_PROMPTS.map((p) => ({ ...p, enhanced: enhanceFluxPrompt(p.prompt) }));

	const candidates = [];
	for (const model of o.models) candidates.push(await runCandidate(o, url, key, model, prompts, tools));
	const keyless = o.keyless ? await runKeyless(o, prompts, tools) : null;

	const run = { date: o.date, service: o.service, region: o.region, url, prompts: o.warm, candidates, keyless };
	await mkdir(o.out, { recursive: true });
	const json = path.join(o.out, `image-engine-${o.date}.json`);
	const md = path.join(o.out, `image-engine-${o.date}-results.md`);
	await writeFile(json, `${JSON.stringify(run, null, '\t')}\n`);
	await writeFile(md, renderResultsMarkdown(run));
	console.log(`\n[bench] wrote ${path.relative(ROOT, json)} and ${path.relative(ROOT, md)}`);
	console.log(`[bench] the service is left on IMAGE_MODEL=${o.models.at(-1)}; switch it to the chosen model with`);
	console.log(`        gcloud run services update ${o.service} --region ${o.region} --update-env-vars IMAGE_MODEL=<chosen>`);
}

main().catch((err) => {
	console.error(`[bench] ${err.message}`);
	process.exit(1);
});
