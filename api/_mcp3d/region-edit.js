// The MCP side of "Edit a part": regenerate_region starts a region edit and
// generation_status advances and reports it. The job itself is shared with
// the Forge page's endpoint (api/_lib/region-edit-job.js), so an agent and a
// person get the same steps, checks and result.
//
// An MCP caller is authenticated by the MCP server (OAuth, API key or an x402
// payment), not by a browser cookie, so the part's /api/forge job goes out as
// a platform job on that caller's behalf (platformAuthHeaders), owned by the
// signed-in account when there is one.

import { platformAuthHeaders } from '../_lib/creator-account.js';
import { territoryRelayHeaders } from '../_lib/forge-territory.js';
import { originFromReq } from '../_mcp-studio/forge-client.js';
import { RegionEditError } from '../_lib/glb-region-replace.js';
import {
	advanceRegionJob,
	cleanInstruction,
	createRegionJob,
	fetchGlbBytes,
	resolveRegionInput,
	STAGES,
} from '../_lib/region-edit-job.js';
import { CODES, failureResult } from './agent-errors.js';

export { isRegionJobToken } from '../_lib/region-edit-job.js';

function ownerOf(auth) {
	return auth?.userId ? String(auth.userId) : `mcp:${auth?.rateKey || 'anon'}`;
}

function invalid(message, extra = {}) {
	return failureResult({ code: CODES.INVALID_INPUT, message, extra });
}

/** regenerate_region's handler body, after the caller's limit is taken. */
export async function startRegenerateRegion(args, auth) {
	let job;
	try {
		const instruction = cleanInstruction(args.instruction);
		const source = await fetchGlbBytes(args.mesh_url);
		const { selection, faces, how } = await resolveRegionInput(source, {
			partName: typeof args.part_name === 'string' ? args.part_name : undefined,
			bbox: args.bbox,
		});
		job = await createRegionJob({ owner: ownerOf(auth), glbUrl: args.mesh_url, selection, faces, how, instruction, parentPrompt: null });
	} catch (err) {
		if (err instanceof RegionEditError) {
			if (err.status >= 500 || err.status === 404) {
				return failureResult({ code: CODES.UPSTREAM_ERROR, message: err.message, retryable: err.status >= 500, extra: { reason: err.code } });
			}
			return invalid(err.message, { reason: err.code });
		}
		throw err;
	}
	const where = job.state.how.kind === 'part' ? `part "${job.state.how.part_name}"` : 'the faces inside that box';
	return {
		content: [
			{
				type: 'text',
				text:
					`Rebuilding ${where} (${job.state.replaced_faces} faces) as: "${job.state.instruction}". Everything else stays byte for byte.\n` +
					`Job ID: ${job.token}\n` +
					'Steps: draw the new part, build it in 3D (usually 1 to 3 minutes), fit it into the model. ' +
					'Call generation_status with this job_id; each call moves the job forward.',
			},
		],
		structuredContent: {
			job_id: job.token,
			status: 'queued',
			stage: job.state.stage,
			source_mesh_url: args.mesh_url,
			instruction: job.state.instruction,
			region: { ...job.state.how, faces: job.state.replaced_faces },
			poll_after: 2,
		},
	};
}

/**
 * generation_status for a region edit job. `viewerArtifact` is the studio's
 * inline <model-viewer> resource builder.
 */
export async function regionStatusResult(jobId, auth, req, { viewerArtifact }) {
	const out = await advanceRegionJob(jobId, {
		owner: ownerOf(auth),
		base: originFromReq(req),
		// The engine licence gate decides on where the person is, so their territory
		// travels with the platform's credential.
		forgeHeaders: { ...platformAuthHeaders({ onBehalf: true, userId: auth?.userId || null }), ...territoryRelayHeaders(req) },
	});
	if (out.status !== 200) {
		return failureResult({
			code: CODES.UNKNOWN_JOB,
			message: `${out.body.message} Check it was copied whole from the regenerate_region result.`,
			extra: { job_id: jobId, status: 'unknown' },
		});
	}
	const view = out.body;
	if (view.status === 'done') {
		const r = view.result;
		return {
			content: [
				{
					type: 'text',
					text:
						`The region is rebuilt: ${view.region.faces} faces replaced by node ${r.node_name}; the rest of the model is unchanged.\n` +
						`GLB: ${r.glb_url}\nOpen in a browser: ${r.viewer_url}\n` +
						'Display the attached text/html resource as an inline 3D artifact. To change another part, call regenerate_region with this GLB as mesh_url.',
				},
				viewerArtifact({ glbUrl: r.glb_url, name: 'Edited 3D model' }),
			],
			structuredContent: {
				job_id: jobId,
				status: 'done',
				glb_url: r.glb_url,
				viewer_url: r.viewer_url,
				node_name: r.node_name,
				replaced_faces: view.region.faces,
				reference_url: view.reference_url,
				lineage: r.lineage,
				active_index: r.active_index,
			},
		};
	}
	if (view.status === 'failed') {
		return failureResult({
			code: view.error.code === 'refused' ? CODES.SAFETY_BLOCKED : CODES.GENERATION_FAILED,
			message: `The region edit failed while ${STAGES.find((s) => s.id === view.error.stage)?.label.toLowerCase() || 'working'}: ${view.error.message} ${view.error.hint} The source model is unchanged.`,
			extra: { job_id: jobId, status: 'failed', stage: view.error.stage, error: view.error.message },
		});
	}
	const active = view.stages.find((s) => s.state === 'active') || view.stages[0];
	const wait = view.retry_after ? ` The generator asked to wait ${view.retry_after} s.` : '';
	return {
		content: [
			{
				type: 'text',
				text: `Still working: ${active.label.toLowerCase()}.${wait} Call generation_status again in ${view.poll_after} s with the same job_id.`,
			},
		],
		structuredContent: { job_id: jobId, status: view.status, stage: view.stage, stages: view.stages, poll_after: view.poll_after },
	};
}
