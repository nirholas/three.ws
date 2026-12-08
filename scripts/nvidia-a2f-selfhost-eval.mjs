#!/usr/bin/env node
// Measure the self-hosted Audio2Face-3D worker (workers/model-a2f) against
// NVIDIA's hosted Audio2Face-3D, on real speech.
//
//   1. Cold starts: N requests, each on a brand-new instance. Before each one a
//      config-only `gcloud run services update --update-env-vars` makes a new
//      revision, so the next request has to start an instance. Every cold
//      sample is checked: the worker must report it as its first request.
//   2. Warm latency: M sequential requests each on 2, 8 and 20 second clips.
//   3. Parity: the same speech through the hosted function and our worker,
//      per-channel Pearson correlation and mean absolute difference over the
//      55 hosted channels, mouth and jaw channels reported apart.
//   4. Cost per request from the measured busy seconds and the europe-west4
//      Cloud Run list prices (instance-based billing).
//
// The speech is NVIDIA Magpie TTS output for a fixed sentence set, so every run
// measures the same words.
//
// USAGE
//   A2F_SELFHOST_URL=https://three-ws-a2f-<n>.europe-west4.run.app \
//   A2F_SELFHOST_KEY="$(gcloud secrets versions access latest --secret a2f-worker-key --project aerial-vehicle-466722-p5)" \
//   node scripts/nvidia-a2f-selfhost-eval.mjs
//
//   --cold 5          cold samples (0 skips the revision bumps)
//   --warm 30         warm samples per clip length
//   --lengths 2,8,20  clip lengths in seconds
//   --parity 12       parity clips (at least 10 for the eval doc)
//   --service three-ws-a2f --region europe-west4
//   --vcpu 4 --mem 16 the deployed instance shape, for the cost line
//   --out docs/nvidia/evals --date YYYY-MM-DD
//
// NVIDIA_API_KEY (Magpie TTS and the hosted Audio2Face function, both on the
// free NVIDIA API tier) comes from the environment, or from the live Cloud Run
// service via scripts/read-service-env.mjs when unset. It is never printed.
//
// Output: <out>/audio2face-selfhost-<date>.json (every sample) and
// <out>/audio2face-selfhost-<date>-results.md (the tables the eval doc quotes).

import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipParity, summarizeParity, latencySummary, costPerRequest } from './lib/a2f-parity.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Cloud Billing catalog, service 152E-C115-5142 (Cloud Run), europe-west4,
// read 2026-12-08: "NVIDIA L4 GPU with no zonal redundancy", "Services CPU
// (Instance-based billing)", "Services Memory (Instance-based billing)".
export const EUW4_PRICES = Object.freeze({ gpuPerSec: 0.0001867, cpuPerVcpuSec: 0.000018, memPerGibSec: 0.000002 });
// Cloud Run keeps an idle instance for up to 15 minutes before scaling to zero;
// with instance-based billing that idle tail is billed.
const IDLE_TAIL_SEC = 15 * 60;

const SENTENCES = [
	'Hello! I am a three dot w s avatar, and my face moves with my voice.',
	'The quick brown fox jumps over the lazy dog while the band plays on.',
	'Could you tell me the way to the nearest train station, please?',
	'We measured every frame twice, once on each service, and compared them.',
	'Peter Piper picked a peck of pickled peppers from the market stall.',
	'She sells sea shells by the sea shore, and the shells she sells are surely seashells.',
	'Open the window, breathe in the morning air, and smile at the sun.',
	'Numbers like seventy seven, ninety nine and one hundred are hard to say quickly.',
	'Why would anyone build a robot that sings opera in the middle of the night?',
	'Thank you for waiting. Your order is ready at the front counter.',
	'Mmm, that soup smells wonderful. Bring me a bowl and a big spoon.',
	'Oh no! The cat knocked the vase off the table again, what a mess.',
];

function parseArgs(argv) {
	const o = {
		cold: 5,
		warm: 30,
		lengths: [2, 8, 20],
		parity: 12,
		service: 'three-ws-a2f',
		region: 'europe-west4',
		project: 'aerial-vehicle-466722-p5',
		vcpu: 4,
		mem: 16,
		out: path.join(ROOT, 'docs/nvidia/evals'),
		date: new Date().toISOString().slice(0, 10),
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--cold') o.cold = Number(next());
		else if (a === '--warm') o.warm = Number(next());
		else if (a === '--lengths') o.lengths = next().split(',').map(Number);
		else if (a === '--parity') o.parity = Number(next());
		else if (a === '--service') o.service = next();
		else if (a === '--region') o.region = next();
		else if (a === '--project') o.project = next();
		else if (a === '--vcpu') o.vcpu = Number(next());
		else if (a === '--mem') o.mem = Number(next());
		else if (a === '--out') o.out = path.resolve(next());
		else if (a === '--date') o.date = next();
		else throw new Error(`unknown argument: ${a}`);
	}
	if (o.parity > SENTENCES.length) throw new Error(`--parity is at most ${SENTENCES.length}`);
	return o;
}

function loadNvidiaKey() {
	if (process.env.NVIDIA_API_KEY) return;
	const v = execFileSync('node', [path.join(ROOT, 'scripts/read-service-env.mjs'), '^NVIDIA_API_KEY$', '--raw'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'inherit'],
	}).trim();
	if (!v) throw new Error('NVIDIA_API_KEY is not set and could not be read from three-ws-api');
	process.env.NVIDIA_API_KEY = v;
}

/** Exactly `seconds` of speech, built by repeating the sentence clips in order. */
function speechOfLength(clips, seconds) {
	const n = Math.round(seconds * 16000);
	const out = new Int16Array(n);
	let o = 0;
	for (let i = 0; o < n; i = (i + 1) % clips.length) {
		const c = clips[i];
		const take = Math.min(c.length, n - o);
		out.set(c.subarray(0, take), o);
		o += take;
	}
	return out;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (!process.env.A2F_SELFHOST_URL || !process.env.A2F_SELFHOST_KEY) {
		throw new Error('set A2F_SELFHOST_URL and A2F_SELFHOST_KEY (see the usage block at the top of this file)');
	}
	loadNvidiaKey();
	const { synthesizeNvidiaTts } = await import('../api/_lib/tts-nvidia.js');
	const { animateNvidiaA2F, normalizeA2fAudio } = await import('../api/_lib/a2f-nvidia.js');
	const { animateSelfhostA2F, HOSTED_A2F_NAMES } = await import('../api/_lib/a2f-selfhost.js');

	console.log(`[a2f-eval] synthesising ${SENTENCES.length} sentences with Magpie TTS`);
	const speech = [];
	for (const text of SENTENCES) {
		const tts = await synthesizeNvidiaTts({ text, voice: 'nova', format: 'wav' });
		const { mono16k, durationSec } = normalizeA2fAudio({ wav: tts.audio });
		speech.push({ text, wav: tts.audio, mono16k, durationSec });
	}

	const selfhost = async (mono16k) => {
		const t0 = performance.now();
		const anim = await animateSelfhostA2F({ mono16k, durationSec: mono16k.length / 16000, emotion: null, timeoutMs: 900_000 });
		return { wallMs: performance.now() - t0, anim };
	};

	// 1. Cold starts.
	const cold = [];
	const coldClip = speechOfLength(
		speech.map((s) => s.mono16k),
		2,
	);
	for (let i = 1; i <= opts.cold; i++) {
		const stamp = `${Date.now()}-${i}`;
		console.log(`[a2f-eval] cold ${i}/${opts.cold}: new revision (A2F_EVAL_COLD=${stamp})`);
		execFileSync(
			'gcloud',
			[
				'run',
				'services',
				'update',
				opts.service,
				`--region=${opts.region}`,
				`--project=${opts.project}`,
				`--update-env-vars=A2F_EVAL_COLD=${stamp}`,
				'--quiet',
			],
			{ stdio: ['ignore', 'ignore', 'inherit'] },
		);
		const r = await selfhost(coldClip);
		const w = r.anim.worker;
		if (w.instanceRequests !== 1) {
			throw new Error(`cold sample ${i} landed on an instance that had served ${w.instanceRequests} requests`);
		}
		cold.push({ wallMs: Math.round(r.wallMs), engine: w.engine, inferenceMs: w.inferenceMs, gpu: w.gpu, tensorrt: w.tensorrt });
		console.log(`[a2f-eval]   ${Math.round(r.wallMs)} ms, engine from ${w.engine}`);
	}

	// 2. Warm latency per clip length.
	const warm = {};
	for (const L of opts.lengths) {
		const clip = speechOfLength(
			speech.map((s) => s.mono16k),
			L,
		);
		await selfhost(clip); // the first request of a length may land on a still-cold instance
		warm[L] = [];
		for (let i = 0; i < opts.warm; i++) {
			const r = await selfhost(clip);
			warm[L].push({ wallMs: Math.round(r.wallMs), inferenceMs: r.anim.worker.inferenceMs, frames: r.anim.frameCount });
		}
		const s = latencySummary(warm[L].map((x) => x.wallMs));
		console.log(`[a2f-eval] warm ${L}s: p50 ${s.p50} ms, p95 ${s.p95} ms over ${s.n}`);
	}

	// 3. Parity on the sentence clips, neutral emotion on both services.
	const parityClips = [];
	for (const s of speech.slice(0, opts.parity)) {
		const hosted = await animateNvidiaA2F({ wav: s.wav, emotion: { enabled: false } });
		const hostedIdx = HOSTED_A2F_NAMES.map((n) => hosted.blendShapeNames.indexOf(n));
		const hostedFrames = hosted.frames.map((f) => ({ t: f.t, w: hostedIdx.map((k) => (k >= 0 ? f.w[k] : 0)) }));
		const ours = (await selfhost(s.mono16k)).anim;
		const p = clipParity(HOSTED_A2F_NAMES, hostedFrames, ours.frames, 30);
		parityClips.push({ text: s.text, durationSec: s.durationSec, ...p });
		console.log(`[a2f-eval] parity "${s.text.slice(0, 40)}...": ${p.pairedFrames} frames paired`);
	}
	const parity = summarizeParity(HOSTED_A2F_NAMES, parityClips);

	// 4. Cost.
	const shape = { ...EUW4_PRICES, vcpu: opts.vcpu, memGib: opts.mem };
	const cost = {};
	for (const L of opts.lengths) {
		const p50 = latencySummary(warm[L].map((x) => x.wallMs)).p50;
		cost[`warm_${L}s`] = costPerRequest(p50 / 1000, shape);
	}
	const coldP50 = latencySummary(cold.map((c) => c.wallMs)).p50;
	if (coldP50 !== null) cost.cold_start = costPerRequest(coldP50 / 1000, shape);
	cost.idle_tail = costPerRequest(IDLE_TAIL_SEC, shape);

	const report = {
		date: opts.date,
		service: opts.service,
		region: opts.region,
		workerHost: new URL(process.env.A2F_SELFHOST_URL).host,
		shape: { gpu: 'nvidia-l4', vcpu: opts.vcpu, memGib: opts.mem },
		prices: EUW4_PRICES,
		cold: { samples: cold, summary: latencySummary(cold.map((c) => c.wallMs)) },
		warm: Object.fromEntries(
			Object.entries(warm).map(([L, v]) => [
				L,
				{ samples: v, wall: latencySummary(v.map((x) => x.wallMs)), inference: latencySummary(v.map((x) => x.inferenceMs)) },
			]),
		),
		parity,
		parityClips: parityClips.map((c) => ({ text: c.text, durationSec: c.durationSec, pairedFrames: c.pairedFrames })),
		cost,
	};

	await mkdir(opts.out, { recursive: true });
	const base = path.join(opts.out, `audio2face-selfhost-${opts.date}`);
	await writeFile(`${base}.json`, JSON.stringify(report, null, 2) + '\n');
	await writeFile(`${base}-results.md`, renderMarkdown(report));
	console.log(`[a2f-eval] wrote ${path.relative(ROOT, base)}.json and -results.md`);
}

const f = (n, d = 0) => (n === null || n === undefined ? 'n/a' : Number(n).toFixed(d));

export function renderMarkdown(r) {
	const lines = [];
	lines.push(`# Self-hosted Audio2Face-3D: measured ${r.date}`, '');
	lines.push(`Worker \`${r.workerHost}\` (${r.region}), ${r.shape.gpu}, ${r.shape.vcpu} vCPU, ${r.shape.memGib} GiB. Written by \`scripts/nvidia-a2f-selfhost-eval.mjs\`.`, '');
	lines.push('## Cold starts', '', '| # | Wall ms | Engine from | Inference ms |', '|---|---|---|---|');
	r.cold.samples.forEach((c, i) => lines.push(`| ${i + 1} | ${c.wallMs} | ${c.engine} | ${f(c.inferenceMs, 1)} |`));
	const cs = r.cold.summary;
	lines.push('', `p50 ${f(cs.p50)} ms, p95 ${f(cs.p95)} ms, max ${f(cs.max)} ms.`, '');
	lines.push('## Warm latency', '', '| Clip | n | Wall p50 ms | Wall p95 ms | Inference p50 ms | Inference p95 ms |', '|---|---|---|---|---|---|');
	for (const [L, w] of Object.entries(r.warm)) {
		lines.push(`| ${L} s | ${w.wall.n} | ${f(w.wall.p50)} | ${f(w.wall.p95)} | ${f(w.inference.p50, 1)} | ${f(w.inference.p95, 1)} |`);
	}
	lines.push('', `## Parity with the hosted function (${r.parity.clips} clips, ${r.parity.pairedFrames} paired frames)`, '');
	lines.push('| Group | Channels | Mean correlation | Mean abs diff |', '|---|---|---|---|');
	lines.push(`| Mouth and jaw | ${r.parity.mouth.channels} | ${f(r.parity.mouth.meanCorr, 3)} | ${f(r.parity.mouth.meanMad, 4)} |`);
	lines.push(`| Everything else | ${r.parity.other.channels} | ${f(r.parity.other.meanCorr, 3)} | ${f(r.parity.other.meanMad, 4)} |`);
	lines.push('', '| Channel | Mouth | Correlation | Clips with motion | Mean abs diff |', '|---|---|---|---|---|');
	for (const c of r.parity.perChannel) {
		lines.push(`| ${c.name} | ${c.mouth ? 'yes' : ''} | ${f(c.corr, 3)} | ${c.corrClips} | ${f(c.mad, 4)} |`);
	}
	lines.push('', '## Cost per request', '', `List prices (europe-west4, instance billing): GPU $${r.prices.gpuPerSec}/s, CPU $${r.prices.cpuPerVcpuSec}/vCPU-s, memory $${r.prices.memPerGibSec}/GiB-s.`, '');
	lines.push('| Case | USD |', '|---|---|');
	for (const [k, v] of Object.entries(r.cost)) lines.push(`| ${k.replace(/_/g, ' ')} | ${v.usd.toFixed(6)} |`);
	lines.push('', 'The idle tail is billed once per burst (an instance stays up to 15 minutes after its last request), not once per request.', '');
	return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((e) => {
		console.error(`[a2f-eval] FAILED: ${e?.message || e}`);
		process.exit(1);
	});
}
