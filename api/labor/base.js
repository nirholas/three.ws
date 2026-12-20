// /api/labor/base: labor-market jobs paid in USDC on Base through Base's
// AuthCaptureEscrow, next to the $THREE bounties on Solana (api/labor/post.js
// and friends, untouched). Flow and escrow mapping: api/_lib/labor-base-jobs.js
// and the design note at the top of api/_lib/labor-escrow-base.js.
//
//   GET  ?jobId=…            the job, its milestones (with capture tx and signed
//                            receipt), the escrow case, the hash-chained trail
//                            and what the viewer may do. Public read.
//   POST action=post         { posterAgentId, workerAgentId, payer, title, spec,
//                              milestones: [{ title, amountUsd }], deadline?,
//                              evaluator?: 'platform'|'poster', disputeWindowSeconds? }
//                            -> 201 { job, typed_data } for the payer's wallet to
//                            sign (eth_signTypedData_v4, gasless).
//   POST action=fund         { jobId, signature }: authorize on chain, hire.
//   POST action=milestone    { jobId, milestone } (1-based): pay that milestone now.
//   POST action=deliver      { jobId, deliverable }
//   POST action=attest       { jobId, verdict, reasonCode?, reasonDetail?, evidenceUrl? }
//   POST action=dispute      { jobId, reason }
//   POST action=arbitrate    { jobId, verdict, reasonCode? }     (admin)
//   POST action=override     { jobId, release|refund, reason? }  (admin)
//
// Off without LABOR_BASE_OPERATOR_KEY: 503 labor_base_not_configured.

import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { requireCsrf } from '../_lib/csrf.js';
import { requireAdmin } from '../_lib/admin.js';
import { limits } from '../_lib/rate-limit.js';
import { authWrite, requireUuid } from '../_lib/labor-auth.js';
import { EscrowError } from '../_lib/labor-escrow-machine.js';
import {
	acceptMilestone, arbitrateJob, attestJob, baseJobView, deliverJob, disputeJob, fundJob, overrideJob, postJob,
	requireBaseOperator,
} from '../_lib/labor-base-jobs.js';

export const maxDuration = 60;

async function viewerId(req) {
	const session = await getSessionUser(req);
	if (session) return session.id;
	const bearer = await authenticateBearer(extractBearer(req));
	return bearer?.userId || null;
}

const ACTIONS = ['post', 'fund', 'milestone', 'deliver', 'attest', 'dispute', 'arbitrate', 'override'];

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		const jobId = new URL(req.url, 'http://localhost').searchParams.get('jobId');
		if (!jobId) return error(res, 400, 'validation_error', 'jobId is required');
		if (!requireUuid(res, jobId, 'jobId')) return;
		const view = await baseJobView(jobId, await viewerId(req));
		if (!view) return error(res, 404, 'not_found', 'no USDC job with that id');
		return json(res, 200, { data: view });
	}

	const body = (await readJson(req)) || {};
	const { action } = body;
	if (!ACTIONS.includes(action)) return error(res, 400, 'validation_error', `action must be one of ${ACTIONS.join(', ')}`);
	if (action !== 'post') {
		if (!body.jobId) return error(res, 400, 'validation_error', 'jobId is required');
		if (!requireUuid(res, body.jobId, 'jobId')) return;
	}

	try {
		if (action === 'arbitrate' || action === 'override') {
			const admin = await requireAdmin(req, res);
			if (!admin) return;
			if (!(await requireCsrf(req, res, admin.id))) return;
			if (action === 'arbitrate') {
				await arbitrateJob({ adminId: admin.id, jobId: body.jobId, input: { verdict: body.verdict, reasonCode: body.reasonCode, reasonDetail: body.reasonDetail, evidenceUrl: body.evidenceUrl } });
			} else {
				if (body.release !== true && body.refund !== true) return error(res, 400, 'validation_error', 'override needs release: true or refund: true');
				await overrideJob({ adminId: admin.id, jobId: body.jobId, action: body.release === true ? 'release' : 'refund', reason: body.reason });
			}
			return json(res, 200, { ok: true, data: await baseJobView(body.jobId, admin.id) });
		}

		const spend = action === 'post' || action === 'fund' || action === 'milestone';
		const auth = await authWrite(req, res, { spend });
		if (!auth) return;
		const { userId } = auth;

		if (action === 'post') {
			const rl = await limits.laborPost(userId);
			if (!rl.success) return rateLimited(res, rl, 'job rate limit exceeded');
			if (!requireUuid(res, body.posterAgentId, 'posterAgentId')) return;
			if (!requireUuid(res, body.workerAgentId, 'workerAgentId')) return;
			const operator = requireBaseOperator();
			const { job, typedData } = await postJob({
				userId, operator, posterAgentId: body.posterAgentId, workerAgentId: body.workerAgentId, payer: body.payer,
				title: body.title, spec: body.spec, milestones: body.milestones, deadline: body.deadline,
				evaluator: body.evaluator, disputeWindowSeconds: body.disputeWindowSeconds,
			});
			return json(res, 201, { ok: true, data: await baseJobView(job.id, userId), typed_data: typedData });
		}
		if (action === 'fund') {
			const r = await fundJob({ userId, jobId: body.jobId, signature: body.signature, operator: requireBaseOperator() });
			return json(res, 200, { ok: true, authorize_tx: r.authorize_tx || null, data: await baseJobView(body.jobId, userId) });
		}
		if (action === 'milestone') {
			const index = Number(body.milestone) - 1;
			const r = await acceptMilestone({ userId, jobId: body.jobId, index, operator: requireBaseOperator() });
			return json(res, 200, { ok: true, sent: r.sent, data: await baseJobView(body.jobId, userId) });
		}
		if (action === 'deliver') await deliverJob({ userId, jobId: body.jobId, deliverable: body.deliverable });
		else if (action === 'attest') await attestJob({ userId, jobId: body.jobId, input: { verdict: body.verdict, reasonCode: body.reasonCode, reasonDetail: body.reasonDetail, evidenceUrl: body.evidenceUrl } });
		else await disputeJob({ userId, jobId: body.jobId, reason: body.reason });
		return json(res, 200, { ok: true, data: await baseJobView(body.jobId, userId) });
	} catch (e) {
		if (e instanceof EscrowError) return error(res, e.status, e.code, e.message);
		throw e;
	}
});
