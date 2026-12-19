// Run one critique fix against a model and hand back the new version.
//
// Each allowlisted fix tool (model-critique.js FIX_TOOLS) runs through the same
// internal client its studio tool uses, never through an HTTP call to our own
// critique or MCP endpoints:
//
//   refine_model, forge_free, mesh_forge   gpt-forge-client.js generate()
//                                          (what refine_model, forge_free and
//                                          mesh_forge submit), the refinement
//                                          prompt composed by _lineage.js
//   rig_mesh                               gpt-forge-client.js rig()
//   mesh_repair, mesh_smooth, mesh_decimate  src/mesh-ops applyMeshOp, run in
//                                          this process on the model's bytes
//   retexture_region                       the Magic Brush texture worker
//                                          (_providers/gcp.js, mode
//                                          retex_region), with a UV mask built
//                                          from the critic's view box
//                                          (critique-region-mask.js) and the
//                                          result checked the way
//                                          api/studio/retexture-region.js checks it
//
// Every successful fix is a NEW file; the model it started from is never
// changed, so a caller can always go back.
//
// Result: { status: 'done', glb_url, note }
//       | { status: 'pending', job_id, note }      (still generating; check_job collects it)
//       | { status: 'failed' | 'unavailable', error, code }

import { createHash } from 'node:crypto';
import { generate, rig } from '../_mcp-studio/gpt-forge-client.js';
import { composeRefinement } from '../../mcp-server/src/tools/_lineage.js';
import { applyMeshOp } from '../../src/mesh-ops/gltf.js';
import { fetchModel } from './fetch-model.js';
import { putObject, cdnUrl, workerReadableUrl } from './r2.js';
import { createRegenProvider } from '../_providers/gcp.js';
import { withTextureCheck, textureCheckContext, verifyTextureResult } from './texture-job.js';
import { regionMaskFromView } from './critique-region-mask.js';
import { FIX_TOOLS } from './model-critique.js';

const MESH_OPS = Object.freeze({ mesh_repair: 'repair', mesh_smooth: 'smooth', mesh_decimate: 'decimate' });
const RETEX_MODE = 'retex_region';
const RETEX_TEXTURE_SIZE = 1024;
const RETEX_POLL_MS = 4_000;
const DEFAULT_FIX_BUDGET_MS = 240_000;
const MAX_MODEL_BYTES = 50 * 1024 * 1024;
const COMPRESSION_EXTENSIONS = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_mesh_quantization']);
const UNCHANGED = 'The model you had is unchanged.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ioPromise = null;
/** A glTF-Transform NodeIO that reads every compression the platform produces. */
export function modelIO() {
	if (!ioPromise) {
		ioPromise = (async () => {
			const { NodeIO } = await import('@gltf-transform/core');
			const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
			const { MeshoptDecoder, MeshoptSimplifier } = await import('meshoptimizer');
			await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
			const d = await import('draco3dgltf');
			const draco3d = d.default ?? d;
			const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
				'meshopt.decoder': MeshoptDecoder,
				'draco3d.decoder': await draco3d.createDecoderModule(),
			});
			return { io, simplifier: MeshoptSimplifier };
		})().catch((err) => {
			ioPromise = null;
			throw err;
		});
	}
	return ioPromise;
}

/** Read GLB bytes into a float, uncompressed document. */
export async function readModel(bytes) {
	const { io, simplifier } = await modelIO();
	const { dequantize } = await import('@gltf-transform/functions');
	const doc = await io.readBinary(bytes);
	await doc.transform(dequantize());
	return { doc, io, simplifier };
}

/** Store a new version under critique/<sha256>.glb and return its first-party URL. */
export async function storeVersion(bytes) {
	const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const key = `critique/${createHash('sha256').update(body).digest('hex').slice(0, 40)}.glb`;
	await putObject({ key, body, contentType: 'model/gltf-binary', metadata: { source: 'model-critique' } });
	return cdnUrl(key);
}

const failed = (error, code = 'fix_failed') => ({ status: 'failed', error: String(error).slice(0, 300), code });

function fixLabel(fix) {
	const a = fix.args || {};
	switch (fix.tool) {
		case 'refine_model':
			return `Refine: ${a.instruction}`;
		case 'retexture_region':
			return `Repaint ${a.view} region: ${a.prompt || a.color}`;
		case 'mesh_repair':
			return 'Repair mesh';
		case 'mesh_smooth':
			return 'Smooth mesh';
		case 'mesh_decimate':
			return `Decimate to ${a.target_triangles} triangles`;
		case 'rig_mesh':
			return 'Rig for animation';
		default:
			return `Generate again: ${a.prompt}`;
	}
}
export { fixLabel };

async function runGeneration(fix, { glbUrl, prompt, base, auth, deadline, deps }) {
	const gen = deps.generate || generate;
	const a = fix.args || {};
	let submit;
	let composed = null;
	if (fix.tool === 'refine_model') {
		composed = composeRefinement(prompt || '', a.instruction);
		submit = { prompt: composed, tier: 'standard', internal: true };
	} else if (fix.tool === 'forge_free') {
		submit = { prompt: a.prompt, path: 'image', tier: 'standard', internal: true };
	} else {
		submit = { prompt: a.prompt, aspect: '1:1', tier: 'standard', internal: true };
	}
	if (auth && Object.keys(auth).length) submit.auth = auth;
	let job;
	try {
		job = await gen(base, submit, { timeoutEnv: fix.tool === 'refine_model' ? 'STUDIO_REFINE_TIMEOUT_MS' : 'STUDIO_FORGE_TIMEOUT_MS', deadline });
	} catch (err) {
		return failed(err?.message || err, err?.code || 'generation_failed');
	}
	if (job?._timedOut) {
		return job.job_id
			? { status: 'pending', job_id: job.job_id, note: 'Still generating. Collect it with check_job, then review it again.', prompt: composed || a.prompt }
			: failed('The generator did not answer in time.', 'timeout');
	}
	if (!job?.glb_url) return failed('The generator finished without a model.', 'no_model');
	return { status: 'done', glb_url: job.glb_url, prompt: composed || a.prompt || prompt || null, note: fixLabel(fix), source: glbUrl };
}

async function runRig(fix, { glbUrl, base, auth, deadline, deps }) {
	const rigImpl = deps.rig || rig;
	let job;
	try {
		job = await rigImpl(base, glbUrl, { timeoutEnv: 'STUDIO_RIG_TIMEOUT_MS', deadline, auth });
	} catch (err) {
		return err?.code === 'not_configured' ? { status: 'unavailable', error: err.message, code: 'not_configured' } : failed(err?.message || err, err?.code || 'rig_failed');
	}
	if (job?._timedOut) return job.job_id ? { status: 'pending', job_id: job.job_id, note: 'Still rigging. Collect it with check_job.' } : failed('The rigger did not answer in time.', 'timeout');
	if (!job?.glb_url) return failed('The rigger finished without a model.', 'no_model');
	return { status: 'done', glb_url: job.glb_url, note: fixLabel(fix) };
}

async function loadBytes(glbUrl, deps) {
	const { bytes } = await (deps.fetchModel || fetchModel)(glbUrl, { maxBytes: MAX_MODEL_BYTES });
	return bytes;
}

async function runMeshOp(fix, { glbUrl, deps }) {
	const op = MESH_OPS[fix.tool];
	let bytes;
	try {
		bytes = await loadBytes(glbUrl, deps);
	} catch (err) {
		return failed(`Could not download the model: ${err?.message || err}`, 'fetch_failed');
	}
	try {
		const { doc, io, simplifier } = await readModel(bytes);
		const params = fix.tool === 'mesh_smooth' ? { iterations: fix.args?.iterations } : fix.tool === 'mesh_decimate' ? { targetTriangles: fix.args?.target_triangles } : {};
		const stats = applyMeshOp(doc, op, params, { simplifier });
		for (const ext of doc.getRoot().listExtensionsUsed()) if (COMPRESSION_EXTENSIONS.has(ext.extensionName)) ext.dispose();
		const out = await io.writeBinary(doc);
		const url = await (deps.store || storeVersion)(out);
		return { status: 'done', glb_url: url, note: fixLabel(fix), stats: { triangles_before: stats.trianglesBefore, triangles_after: stats.trianglesAfter } };
	} catch (err) {
		return failed(`The ${op} step failed: ${err?.message || err}`, 'mesh_op_failed');
	}
}

function regenProvider(deps) {
	if (deps.regenProvider) return deps.regenProvider();
	let provider;
	try {
		provider = createRegenProvider();
	} catch {
		return null;
	}
	return provider.supportsMode(RETEX_MODE) ? provider : null;
}

async function runRetexture(fix, { glbUrl, deadline, deps }) {
	const provider = regenProvider(deps);
	if (!provider) {
		return { status: 'unavailable', error: 'Region repaint (Magic Brush) is not available on this deployment right now: the texture worker is not running.', code: 'not_configured' };
	}
	let mask;
	try {
		const { doc } = await readModel(await loadBytes(glbUrl, deps));
		mask = await (deps.regionMask || regionMaskFromView)(doc, { view: fix.args.view, box: fix.args.box });
	} catch (err) {
		return failed(err?.message || err, err?.code || 'region_mask_failed');
	}
	const src = workerReadableUrl(glbUrl);
	let token;
	try {
		const submission = await provider.submit({
			mode: RETEX_MODE,
			sourceUrl: src,
			params: {
				prompt: fix.args.prompt || '',
				mask_b64: mask.maskB64,
				color: fix.args.color || null,
				texture_size: RETEX_TEXTURE_SIZE,
				strength: 0.85,
				feather: 24,
				seed: 0,
			},
		});
		token = withTextureCheck(submission.extJobId, { src, size: RETEX_TEXTURE_SIZE });
	} catch (err) {
		return failed(err?.message || 'The texture worker refused the job.', err?.code || 'provider_error');
	}
	const now = deps.now || Date.now;
	const wait = deps.sleep || sleep;
	while (now() < deadline) {
		let update;
		try {
			update = await provider.status(token);
		} catch (err) {
			return failed(err?.message || 'The texture worker could not be polled.', 'provider_error');
		}
		if (update.status === 'failed') return failed(update.error || 'The region repaint failed.', 'retexture_failed');
		if (update.status === 'done' && update.resultGlbUrl) {
			const rejected = await (deps.verifyTexture || verifyTextureResult)(textureCheckContext(token), update.resultGlbUrl, { unchanged: UNCHANGED });
			if (rejected) return failed(rejected.error, 'texture_check_failed');
			return { status: 'done', glb_url: update.resultGlbUrl, note: fixLabel(fix), mask_triangles: mask.triangles };
		}
		await wait(RETEX_POLL_MS);
	}
	return failed('The region repaint did not finish in time.', 'timeout');
}

/**
 * Run one fix on one model.
 * @param {{ fix: { tool: string, args: object }, glbUrl: string, prompt?: string, base: string,
 *   auth?: object, deadline?: number, deps?: object }} opts
 */
export async function runFix({ fix, glbUrl, prompt = '', base, auth = {}, deadline, deps = {} }) {
	if (!fix || !Object.hasOwn(FIX_TOOLS, fix.tool)) return failed(`"${fix?.tool}" is not a fix this review can run.`, 'unknown_fix');
	const ctx = { glbUrl, prompt, base, auth, deadline: deadline ?? Date.now() + DEFAULT_FIX_BUDGET_MS, deps };
	if (fix.tool === 'rig_mesh') return runRig(fix, ctx);
	if (Object.hasOwn(MESH_OPS, fix.tool)) return runMeshOp(fix, ctx);
	if (fix.tool === 'retexture_region') return runRetexture(fix, ctx);
	return runGeneration(fix, ctx);
}
