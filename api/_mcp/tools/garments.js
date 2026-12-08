// MCP tools for the Garment Forge: agents generate wearable, rigged catalog
// garments from a text prompt and follow the job to its published manifest.
//
// The heavy pipeline runs on the garment-forge Cloud Run worker
// (workers/garment-forge/README.md): Vertex reference image → GPU mesh fleet
// → composed onto the canonical body → auto-rigged → fit-checked against the
// slot and the rules of specs/GARMENT_MANIFEST.md → staged. These tools are
// the agent-facing face of the same lane the /api/garment-forge HTTP route
// exposes, under the same rules: the request is checked before anything is
// charged (api/_lib/garment-request.js), and a finished garment is STAGED for
// the person the agent acts for. It enters the public wardrobe only when that
// person has seen it worn on an avatar at the review link and confirmed it.
// The worker's bearer secret stays server-side.

import { limits } from '../../_lib/rate-limit.js';
import { env } from '../../_lib/env.js';
import { fetchUpstream } from '../../_lib/upstream-fetch.js';
import { GARMENT_SLOTS, checkGarmentRequest, describeGarmentFailure, screenGarmentPrompt } from '../../_lib/garment-request.js';
import { screenText } from '../../_lib/content-safety.js';

const reviewUrl = (jobId) => `${env.APP_ORIGIN}/wardrobe?job=${jobId}`;
const CATALOG_URL = 'https://storage.googleapis.com/three-ws-garments/garments/catalog.json';
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function rpcError(code, message, data) {
	const e = new Error(message);
	e.code = code;
	e.data = data;
	return e;
}

function workerConfig() {
	const base = (process.env.GCP_GARMENT_FORGE_URL || '').replace(/\/$/, '');
	const key = process.env.GCP_RECONSTRUCTION_KEY || '';
	if (!base || !key) {
		throw rpcError(
			-32001,
			'garment generation is not configured (GCP_GARMENT_FORGE_URL / GCP_RECONSTRUCTION_KEY unset)',
		);
	}
	return { base, key };
}

export const toolDefs = [
	{
		name: 'generate_garment',
		scope: 'avatars:write',
		title: 'Generate a wearable garment from a text prompt',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Turn a text prompt (e.g. "a red varsity jacket") into a rigged, wearable garment ' +
			'for the three.ws wardrobe. The pipeline generates a reference image, sculpts a ' +
			'PBR mesh on the GPU fleet, skins it to the canonical humanoid skeleton, and fit-' +
			'checks it (bind coverage, the bones its slot hangs from, size and triangle budget). ' +
			'Runs asynchronously for about 7 minutes; poll with garment_status. A finished ' +
			'garment is NOT listed automatically: give the user the review_url, where they see ' +
			'it worn on an avatar and add it to the wardrobe themselves. The prompt must describe ' +
			'something worn in the chosen slot; a non-wearable object or a garment for another ' +
			'slot is refused before anything starts. Use this when nothing in ' +
			'list_garment_catalog fits and the user wants a new wearable item made.',
		inputSchema: {
			type: 'object',
			properties: {
				prompt: {
					type: 'string',
					minLength: 3,
					maxLength: 500,
					description: 'Describe the garment (fabric, color, style).',
				},
				slot: {
					type: 'string',
					enum: GARMENT_SLOTS,
					description: 'Wardrobe slot the garment occupies.',
				},
			},
			required: ['prompt', 'slot'],
			additionalProperties: false,
		},
		async handler(args, auth) {
			// Answered before the allowance is charged: an unknown slot, an empty
			// description, a thing that is not worn, a garment for another slot,
			// and a description the prompt content check flags.
			const checked = checkGarmentRequest(args);
			if (!checked.ok) {
				const { ok: _ok, status: _status, message, ...detail } = checked;
				throw rpcError(-32602, message, detail);
			}
			const blocked = await screenGarmentPrompt(checked.prompt, screenText);
			if (blocked) {
				const { status: _status, message, ...detail } = blocked;
				throw rpcError(-32602, message, detail);
			}
			const rl = await limits.mcp3dGenerate(auth.userId || auth.rateKey);
			if (!rl.success) {
				throw rpcError(-32000, 'rate_limited', {
					retry_after: Math.ceil((rl.reset - Date.now()) / 1000),
				});
			}
			const { base, key } = workerConfig();
			const res = await fetchUpstream(`${base}/generate`, {
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
				body: JSON.stringify({
					prompt: checked.prompt,
					slot: checked.slot,
					publish: 'manual',
					requester: auth.userId || null,
				}),
			}, { name: 'garment-worker', timeoutMs: 30_000, attempts: 2, okWhen: () => true }).catch(() => null);
			if (!res || !res.ok) {
				throw new Error(`garment worker ${res ? `returned ${res.status}` : 'unreachable'}`);
			}
			const job = await res.json();
			return {
				content: [{
					type: 'text',
					text:
						`Garment job ${job.job_id} queued (slot: ${checked.slot}). The pipeline takes ` +
						'about 7 minutes; call garment_status with this job_id to follow ' +
						'image → mesh → compose → rig → extract → validate. When it is done the ' +
						`user reviews it worn on an avatar and adds it to the wardrobe at ${reviewUrl(job.job_id)}.`,
				}],
				structuredContent: {
					job_id: job.job_id,
					status: job.status || 'queued',
					eta_seconds: 450,
					review_url: reviewUrl(job.job_id),
				},
			};
		},
	},
	{
		name: 'garment_status',
		title: 'Check a garment generation job',
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Poll a generate_garment job. While running, reports the pipeline stage. When ' +
			'done, returns the glb_url, manifest_url, thumbnail, measured bind coverage, the ' +
			'occluded body regions, whether it is published, and the review_url where the user ' +
			'sees it worn and adds it to the wardrobe. A failure is explained in plain words ' +
			'(which step failed, whether the wording is the cause) with a log reference. Use ' +
			'this after generate_garment to follow the job until it finishes.',
		inputSchema: {
			type: 'object',
			properties: {
				job_id: { type: 'string', description: 'Job id returned by generate_garment.' },
			},
			required: ['job_id'],
			additionalProperties: false,
		},
		async handler(args, auth) {
			const rl = await limits.mcp3dStatus(auth.userId || auth.rateKey);
			if (!rl.success) {
				throw rpcError(-32000, 'rate_limited', {
					retry_after: Math.ceil((rl.reset - Date.now()) / 1000),
				});
			}
			if (!JOB_ID_RE.test(args.job_id)) throw new Error('malformed job id');
			const { base, key } = workerConfig();
			const res = await fetchUpstream(`${base}/jobs/${args.job_id}`, {
				headers: { authorization: `Bearer ${key}` },
			}, { name: 'garment-worker', timeoutMs: 15_000, attempts: 2, okWhen: () => true }).catch(() => null);
			if (!res) throw new Error('garment worker unreachable');
			if (res.status === 404) throw new Error('no such garment job');
			if (!res.ok) throw new Error(`garment worker returned ${res.status}`);
			const job = await res.json();
			// A worker that predates staging listed every finished garment at once,
			// so a done job without the field is in the catalog.
			const published = job.status === 'done' && job.published !== false && !job.discarded;
			const pub = {
				job_id: job.job_id,
				status: job.status,
				stage: job.stage || null,
				published,
				review_url: reviewUrl(job.job_id),
				glb_url: job.glb_url || null,
				manifest_url: job.manifest_url || null,
				thumb_url: job.thumb_url || null,
				coverage: typeof job.coverage === 'number' ? job.coverage : null,
				occludes: Array.isArray(job.occludes) ? job.occludes : null,
				garment_id: job.garment_id || null,
				error: null,
			};
			if (job.status === 'failed') {
				const why = describeGarmentFailure(job);
				pub.error = why.message;
				pub.error_code = why.code;
				pub.ref = why.ref;
			}
			// A job can finish without the worker reporting coverage. `null * 100`
			// is 0, so interpolating it directly announced a measured "0.0%" bind
			// coverage, a number the pipeline never produced and one that reads as
			// a failure of the 60% gate the garment actually passed.
			const coverageText =
				pub.coverage === null
					? 'coverage not reported'
					: `coverage ${(pub.coverage * 100).toFixed(1)}%`;
			const fit = `${coverageText}, occludes ${pub.occludes?.join(', ') || 'nothing'}`;
			let line;
			if (pub.status === 'done' && job.discarded) line = `Garment ${pub.garment_id} was discarded by its owner.`;
			else if (pub.status === 'done' && published) line = `Garment ${pub.garment_id} published: ${pub.glb_url} (${fit}).`;
			else if (pub.status === 'done') {
				line =
					`Garment ${pub.garment_id} passed its fit checks (${fit}) and is not in the wardrobe yet. ` +
					`Ask the user to open ${pub.review_url}, see it worn on an avatar, and add it to the wardrobe or discard it.`;
			} else if (pub.status === 'failed') line = `Garment job failed: ${pub.error}`;
			else line = `Garment job ${pub.status}, stage: ${pub.stage}.`;
			return {
				content: [{ type: 'text', text: line }],
				structuredContent: pub,
			};
		},
	},
	{
		name: 'list_garment_catalog',
		title: 'List the wardrobe garment catalog',
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Fetch the public three.ws wardrobe catalog: every published garment manifest ' +
			'(id, slot, name, GLB url, thumbnail, occluded regions). Any entry attaches to ' +
			'any humanoid avatar via the additive wardrobe. Use this to pick an existing ' +
			'garment before generating a new one with generate_garment.',
		inputSchema: {
			type: 'object',
			properties: {
				slot: {
					type: 'string',
					enum: GARMENT_SLOTS,
					description: 'Optional: only garments for this slot.',
				},
			},
			additionalProperties: false,
		},
		async handler(args, auth) {
			const rl = await limits.mcp3dStatus(auth.userId || auth.rateKey);
			if (!rl.success) {
				throw rpcError(-32000, 'rate_limited', {
					retry_after: Math.ceil((rl.reset - Date.now()) / 1000),
				});
			}
			const res = await fetchUpstream(CATALOG_URL, {}, { name: 'gcs-garments', timeoutMs: 15_000, attempts: 2, okWhen: () => true }).catch(() => null);
			if (!res || !res.ok) throw new Error('garment catalog unreachable');
			const raw = await res.json();
			const garments = (Array.isArray(raw) ? raw : [])
				.filter((m) => !args.slot || m?.slot === args.slot)
				.map((m) => ({
					id: m.id,
					name: m.name,
					slot: m.slot,
					version: m.version,
					glb_url: m.model?.uri || null,
					thumbnail: m.preview?.thumbnail || null,
					occludes: m.occludes || [],
					license: m.license,
				}));
			return {
				content: [{
					type: 'text',
					text: garments.length
						? garments.map((g) => `${g.slot}/${g.id} v${g.version}: ${g.name}`).join('\n')
						: 'The catalog is empty for that filter.',
				}],
				structuredContent: { garments, count: garments.length },
			};
		},
	},
];
