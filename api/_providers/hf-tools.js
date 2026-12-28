// Forge editing tools on free Hugging Face ZeroGPU Spaces.
//
// The GPU editing workers went with the Google Cloud billing account on
// 2026-12-10. Three of them have a public Space running the same model on
// ZeroGPU, which any Hugging Face account may call within a daily quota (5 GPU
// minutes for a free account, 2 for an anonymous caller, 40 for PRO; see
// https://huggingface.co/docs/hub/spaces-zerogpu). Measured on 2026-12-27:
//
//   triposplat  VAST-AI/TripoSplat (MIT)               65,536-Gaussian splat, 11 s on GPU, 24 s end to end
//   lato2       0x4c48/lato2-mesh-generation (MIT)     artist-mesh retopology, 14 s
//   rerig       jasongzy/Make-It-Animatable (Apache-2.0) the model workers/rig wraps, 18 s
//
// HoloPart has no free path: every public copy asks for a 300-600 s GPU slot,
// longer than a free caller may request. It keeps its segment-worker fallback.
//
// Shape: the same provider contract as api/_providers/gcp.js (supportsMode,
// submit, status) and the same result fields per mode, so a handler cannot tell
// the lanes apart. A Space call is one blocking stream that cannot be re-attached
// once read, so submit() starts the job in the background and returns at once;
// the job copies its outputs to first-party storage the moment they exist (a
// Space's temp files vanish within minutes) and writes its record next to them,
// and status() answers from memory or from that record.
//
// Turned on by HF_TOKEN (the account whose quota is spent). When that quota is
// used up the job retries once anonymously on the server's own per-IP quota; when
// both are spent the lane reports unavailable until the reset time the Space
// stated, and the catalog shows the tool offline instead of failing jobs.
//
// Env:
//   HF_TOKEN                 required to turn the lanes on
//   HF_TOOL_LANES            "off" turns them off; otherwise all lanes below
//   HF_SPACE_<MODE>          a Space slug to use instead (for example our own
//                            duplicate, which stops depending on a stranger's
//                            uptime): HF_SPACE_TRIPOSPLAT, HF_SPACE_LATO2, HF_SPACE_RERIG

import { randomUUID } from 'node:crypto';
import { callSpace, fileCandidates, downloadFirst, uploadToSpace, SpaceError } from '../_lib/gradio-space.js';
import { fetchModel } from '../_lib/fetch-model.js';
import { putObject, publicUrl, getObjectBuffer } from '../_lib/r2.js';

const JOB_PREFIX = 'hft_';
const JOB_ID_RE = /^hft_[a-f0-9]{32}$/;
const STORE_PREFIX = 'forge/hf-tools';
const INPUT_MAX_BYTES = 64 * 1024 * 1024;
const OUTPUT_MAX_BYTES = 96 * 1024 * 1024;
const JOB_TTL_MS = 6 * 3600_000;
const DEFAULT_QUOTA_COOLDOWN_S = 3600;

const isFile = (node) => node && typeof node === 'object' && typeof node.path === 'string';
const firstFile = (nodes, re) => nodes.find((n) => isFile(n) && re.test(n.path)) || null;
const flat = (output) => output.flatMap((o) => (Array.isArray(o) ? o.map((p) => (typeof p === 'string' ? { path: p } : p)) : [o]));

// Each lane: the Space, its endpoint, the inputs it takes, and how its outputs
// become the result fields the GCP provider reports for the same mode.
export const LANES = Object.freeze({
	triposplat: {
		space: 'VAST-AI/TripoSplat',
		api: 'generate',
		eta: 40,
		input: (req) => ({ url: (Array.isArray(req.params?.images) && req.params.images[0]) || req.sourceUrl, name: 'image.png' }),
		// image, seed, steps, guidance_scale, num_gaussians, output_format
		data: (file, req) => [file, 0, 20, 3.0, clampInt(req.params?.num_gaussians, 16_384, 262_144, 131_072), 'splat'],
		// [preprocessed.png, splat.ply, splat.splat, "N gaussians · ...", seconds]
		files: (output) => ({ splat: firstFile(flat(output), /\.splat$/i), ply: firstFile(flat(output), /\.ply$/i) }),
		result: (urls, output) => ({
			resultSplatUrl: urls.splat,
			plyUrl: urls.ply || null,
			numGaussians: parseCount(output, /([\d,]+)\s*gaussians/i),
		}),
		required: ['splat'],
	},
	lato2: {
		space: '0x4c48/lato2-mesh-generation',
		api: 'generate',
		eta: 45,
		input: (req) => ({ url: req.sourceUrl, name: 'mesh.glb' }),
		// mode, image_file, mesh_file, vert_num, cfg_strength, vflow_steps. A
		// triangle mesh has about twice as many faces as vertices.
		data: (file, req) => ['mesh', null, file, clampInt(Math.round((Number(req.params?.target_faces) || 4000) / 2), 500, 20_000, 2000), 3.0, 25],
		// [preview.glb, "**V vertices** · **F faces** ...", image, voxels.glb, [full mesh files]]
		files: (output) => ({ glb: firstFile(flat(output[4] ? [output[4]] : []), /lato2_mesh\.glb$/i) || firstFile(flat(output), /\.glb$/i) }),
		result: (urls, output) => ({ resultGlbUrl: urls.glb, faceCount: parseCount(output, /([\d,]+)\s*faces/i), textured: false, quadRatio: 0 }),
		required: ['glb'],
	},
	rerig: {
		space: 'jasongzy/Make-It-Animatable',
		api: 'pipeline',
		eta: 60,
		input: (req) => ({ url: req.sourceUrl, name: 'model.glb' }),
		// input, no_fingers, rest_pose, rest_parts, is_gs, opacity, use_normal,
		// bw_post, vis_bone, reset_to_rest, animation_file, retarget, in_place.
		// No animation: the rigged model comes back in its rest pose, as the
		// worker returns it.
		data: (file) => [file, true, 'No', [], false, 0.01, false, true, 'LeftArm', true, null, false, true],
		// The last outputs are the "Animatable Model" files; the GLB is the one used.
		files: (output) => ({ glb: firstFile(flat(output.slice(7)), /\.glb$/i) || firstFile(flat(output).reverse(), /\.glb$/i) }),
		result: (urls) => ({ resultGlbUrl: urls.glb, rigged: true }),
		required: ['glb'],
	},
	// Scene from a photo: several Space calls per job (the handler finds the
	// objects; here, one TRELLIS object per box and the merge), so the lane
	// brings its own `run` instead of input -> one call -> files (hf-scene.js).
	// hf-scene.js loads on the first scene job, not here: it pulls in sharp,
	// gltf-transform and the vision chain, and this module is loaded by every
	// catalog answer and by api/forge.js. The slug matches hf-scene's TRELLIS_SPACE.
	sam3d: {
		space: 'trellis-community/TRELLIS',
		eta: 150,
		run: async (req, { token }) => {
			if (!req.sourceUrl) throw new SpaceError('no photo to send');
			const boxes = Array.isArray(req.params?.boxes) ? req.params.boxes : [];
			if (!boxes.length) throw new SpaceError('no objects to rebuild');
			const photoBytes = Buffer.from((await fetchModel(req.sourceUrl, { maxBytes: INPUT_MAX_BYTES, timeoutMs: 60_000 })).bytes);
			const { runScene } = await import('./hf-scene.js');
			return runScene({ photoBytes, boxes, labels: req.params?.labels || [], seed: Number(req.params?.seed) || 0, token });
		},
	},
});

function clampInt(value, min, max, fallback) {
	const n = Math.round(Number(value));
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function parseCount(output, re) {
	for (const node of flat(output)) {
		const m = typeof node === 'string' ? re.exec(node) : null;
		if (m) return Number(m[1].replace(/,/g, ''));
	}
	return null;
}

const CONTENT_TYPES = { glb: 'model/gltf-binary', splat: 'application/octet-stream', ply: 'application/octet-stream' };

export const isHfToolJob = (extJobId) => typeof extJobId === 'string' && extJobId.startsWith(JOB_PREFIX);

const jobs = new Map(); // id -> record
const cooldownUntil = new Map(); // mode -> epoch ms

function enabled() {
	return Boolean(process.env.HF_TOKEN) && String(process.env.HF_TOOL_LANES || '').toLowerCase() !== 'off';
}

function spaceFor(mode) {
	return process.env[`HF_SPACE_${mode.toUpperCase()}`] || LANES[mode]?.space;
}

/** Seconds until a lane's quota is back, or 0. */
export function laneCooldownSeconds(mode, now = Date.now()) {
	const until = cooldownUntil.get(mode) || 0;
	return until > now ? Math.ceil((until - now) / 1000) : 0;
}

function prune(now = Date.now()) {
	for (const [id, job] of jobs) if (now - job.createdAt > JOB_TTL_MS) jobs.delete(id);
}

async function persist(job) {
	try {
		await putObject({
			key: `${STORE_PREFIX}/${job.id}.json`,
			body: Buffer.from(JSON.stringify(job)),
			contentType: 'application/json',
			metadata: { source: 'forge-hf-tools' },
		});
	} catch (err) {
		console.warn(`[hf-tools] could not store the record for ${job.id}: ${err?.message || err}`);
	}
}

// The job's record: from memory, else the copy stored beside its outputs. Null
// when neither has it.
async function loadJob(extJobId, { fresh = false } = {}) {
	if (!isHfToolJob(extJobId) || !JOB_ID_RE.test(extJobId)) return null;
	const held = jobs.get(extJobId);
	if (held && !fresh) return held;
	try {
		return JSON.parse((await getObjectBuffer(`${STORE_PREFIX}/${extJobId}.json`)).toString('utf8'));
	} catch {
		return held || null;
	}
}

/**
 * What a rig needs to continue elsewhere after the Space's quota ran out under
 * it: `{ sourceUrl, handoff }`, or null for any other job. `handoff` is
 * whatever saveHandoff() last recorded, so a job is only ever handed on once.
 */
export async function readHandoff(extJobId, opts) {
	const job = await loadJob(extJobId, opts);
	if (job?.status !== 'failed' || job.errorKind !== 'quota' || !job.sourceUrl) return null;
	return { sourceUrl: job.sourceUrl, handoff: job.handoff || null };
}

/** Record where a quota-failed job continues, in memory and beside its outputs. */
export async function saveHandoff(extJobId, handoff) {
	const job = await loadJob(extJobId);
	if (!job) return;
	job.handoff = handoff;
	jobs.set(extJobId, job);
	await persist(job);
}

async function rehost(job, name, node, base, prefix, token) {
	const buf = await downloadFirst(fileCandidates(node, base, prefix), { token, maxBytes: OUTPUT_MAX_BYTES });
	const ext = (node.path.match(/\.([a-z0-9]+)$/i)?.[1] || 'bin').toLowerCase();
	const key = `${STORE_PREFIX}/${job.id}/${name}.${ext}`;
	await putObject({ key, body: buf, contentType: CONTENT_TYPES[ext] || 'application/octet-stream', metadata: { source: 'forge-hf-tools' } });
	return publicUrl(key);
}

async function runOnce(lane, space, req, inputBytes, token) {
	const { name } = lane.input(req);
	const file = await uploadToSpace({ space, buffer: inputBytes, name, token });
	return { ...(await callSpace({ space, api: lane.api, data: lane.data(file, req), token })), token };
}

async function run(job, req) {
	const lane = LANES[job.mode];
	const space = spaceFor(job.mode);
	job.status = 'running';
	try {
		if (lane.run) {
			// A lane that runs several calls itself (sam3d): it retries anonymously
			// per call, and hands back the scene to store.
			const out = await lane.run(req, { token: process.env.HF_TOKEN });
			const key = `${STORE_PREFIX}/${job.id}/scene.glb`;
			await putObject({ key, body: out.glb, contentType: 'model/gltf-binary', metadata: { source: 'forge-hf-tools' } });
			const result = { resultGlbUrl: publicUrl(key), objects: out.objects, objectCount: out.objects.length };
			if (out.skipped?.length) result.skipped = out.skipped;
			Object.assign(job, { status: 'done', result, finishedAt: Date.now() });
			await persist(job);
			return;
		}
		const { url } = lane.input(req);
		if (!url) throw new SpaceError('no input to send');
		const inputBytes = Buffer.from((await fetchModel(url, { maxBytes: INPUT_MAX_BYTES, timeoutMs: 60_000 })).bytes);
		let ran;
		try {
			ran = await runOnce(lane, space, req, inputBytes, process.env.HF_TOKEN);
		} catch (err) {
			if (!(err instanceof SpaceError) || !err.quota) throw err;
			// The account's quota is spent; the server's own anonymous quota is separate.
			ran = await runOnce(lane, space, req, inputBytes, null);
		}
		const files = lane.files(ran.output);
		for (const key of lane.required) {
			if (!files[key]) throw new SpaceError(`the Space finished without a ${key} file`);
		}
		const urls = {};
		for (const [key, node] of Object.entries(files)) {
			if (node) urls[key] = await rehost(job, key, node, ran.base, ran.prefix, ran.token);
		}
		Object.assign(job, { status: 'done', result: lane.result(urls, ran.output), finishedAt: Date.now() });
	} catch (err) {
		if (err instanceof SpaceError && err.quota) {
			const seconds = err.resetSeconds || DEFAULT_QUOTA_COOLDOWN_S;
			cooldownUntil.set(job.mode, Date.now() + seconds * 1000);
			Object.assign(job, {
				status: 'failed',
				error: `Today's free GPU time for this tool is used up. It comes back in about ${Math.max(1, Math.round(seconds / 60))} minutes.`,
				errorKind: 'quota',
				retryAt: Date.now() + seconds * 1000,
			});
			// A rig can continue on another rigger (api/_lib/rig-provider.js), which
			// needs the model again. Kept only for a job that ended this way.
			if (job.mode === 'rerig' && req.sourceUrl) job.sourceUrl = req.sourceUrl;
		} else {
			console.warn(`[hf-tools] ${job.mode} on ${space} failed: ${err?.message || err}`);
			Object.assign(job, {
				status: 'failed',
				error: `The free GPU lane for this tool failed: ${String(err?.message || err).slice(0, 200)}`,
				errorKind: 'internal',
				// The unwrapped words, for a handler that classifies them (forge-scene-objects).
				cause: String(err?.message || err).slice(0, 300),
			});
		}
		job.finishedAt = Date.now();
	}
	await persist(job);
}

export function createHfToolProvider() {
	const supports = (mode) => enabled() && Object.hasOwn(LANES, mode) && laneCooldownSeconds(mode) === 0;
	return {
		supportsMode: supports,
		hasAnyMode: () => Object.keys(LANES).some(supports),
		laneSpace: (mode) => (Object.hasOwn(LANES, mode) ? spaceFor(mode) : null),

		async submit(request) {
			const mode = request?.mode;
			if (!supports(mode)) {
				throw Object.assign(new Error(`no free GPU lane for "${mode}" right now`), { code: 'mode_unconfigured', status: 501 });
			}
			prune();
			const id = `${JOB_PREFIX}${randomUUID().replace(/-/g, '')}`;
			const job = { id, mode, status: 'queued', createdAt: Date.now(), space: spaceFor(mode) };
			jobs.set(id, job);
			run(job, request);
			return { extJobId: id, eta: LANES[mode].eta, backend: 'hf-space', multiview: false, viewsUsed: mode === 'triposplat' ? 1 : 0 };
		},

		async status(extJobId) {
			if (!isHfToolJob(extJobId) || !JOB_ID_RE.test(extJobId)) return { status: 'failed', error: 'malformed job id' };
			const job = await loadJob(extJobId);
			if (!job) {
				// Unknown here and never stored: a job from before a restart that
				// had not finished. Its stream died with the process.
				return { status: 'failed', error: 'This job was interrupted by a server restart. Please run it again.', code: 'hf_job_missing' };
			}
			if (job.status === 'done') return { status: 'done', ...job.result, backend: 'hf-space' };
			if (job.status === 'failed') {
				return {
					status: 'failed',
					error: job.error,
					...(job.errorKind ? { errorKind: job.errorKind } : {}),
					...(job.retryAt ? { retryAfter: Math.max(1, Math.ceil((job.retryAt - Date.now()) / 1000)) } : {}),
					...(job.cause ? { cause: job.cause } : {}),
				};
			}
			return { status: job.status === 'queued' ? 'queued' : 'running' };
		},
	};
}

// Test seams.
export function resetHfToolsForTests() {
	jobs.clear();
	cooldownUntil.clear();
}
export function setLaneCooldownForTests(mode, seconds) {
	cooldownUntil.set(mode, Date.now() + seconds * 1000);
}
