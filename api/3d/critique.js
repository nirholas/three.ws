// POST /api/3d/critique   +   GET /api/3d/critique
//
// Review a 3D model from every side and get back what is wrong with it,
// specifically: each issue names the view and region where it was seen, how bad
// it is, the evidence, and the exact three.ws tool call that would fix it. Not a
// score. /api/3d/look gives an agent eyes; this route gives it a reviewer.
//
//   POST { glb_url, prompt?, views?, size?, critic?, apply?: false | "safe", max_rounds?, fix? }
//     → 200 { model_url, viewer_url, critic, critic_model, verdict, summary, issues,
//             dropped_fixes, views:[{view,theta,phi,image_url,issue_ids}], stats?, notes?,
//             message?, apply? }
//     with apply "safe": apply = { stopped, rounds, final, best_glb_url, lineage, proposed }
//     with fix {tool,args}: runs that one fix → { model_url, viewer_url, fix:{ status, glb_url?, ... } }
//     → 400 { error:'invalid_url' | 'invalid_request' | 'invalid_fix', message }
//     → 401 { error:'sign_in_required', ... }
//     → 422 { error:'render_failed', message }
//     → 429 { error:'rate_limited' | 'daily_limit', message, retry_after }
//
//   GET  → the discovery doc: critics, rubric, fix tools, limits, examples.
//
// Same account rule and render bucket as /api/3d/look (six frames hold the
// shared headless browser). Reviews have a per-account daily cap; running fixes
// (the safe loop or one chosen fix) starts generations, so it has its own,
// smaller daily cap. The MCP twin is critique_model on /api/mcp-studio.
// Details: docs/3d-critique.md.

import { cors, wrap, json, readJson } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { requireCreator, forwardCreatorAuth } from '../_lib/creator-account.js';
import { parseCritiqueInput, runCritique, critiqueDiscovery } from '../_lib/model-critique-service.js';
import { originFromReq } from '../_mcp-studio/gpt-forge-client.js';

const MAX_BODY_BYTES = 8_000;
// The platform allows this route 300 s; the fix loop stops starting work well
// before that so the answer always gets out.
const LOOP_BUDGET_MS = 270_000;
// Production sits behind a Cloudflare Tunnel, and Cloudflare answers 524 when
// the origin has not responded in 100 s. A request that came through it (it
// carries cf-ray) gets a budget that answers inside that: the critic then asks
// Grok for low reasoning effort (about 13 s), and a fix still generating comes
// back pending with its job_id. Direct and local calls keep the full budget.
const EDGE_BUDGET_MS = 90_000;

/** Time this request may spend, from where it came in. PURE. */
export function routeBudgetMs(headers = {}) {
	return headers['cf-ray'] ? EDGE_BUDGET_MS : LOOP_BUDGET_MS;
}

function limited(res, rl, error, message) {
	const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
	res.setHeader('retry-after', String(retryAfter));
	return json(res, 429, { error, message, retry_after: retryAfter });
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	const started = Date.now();
	const base = originFromReq(req);

	if (req.method === 'GET' || req.method === 'HEAD') {
		return json(res, 200, critiqueDiscovery(base), { 'cache-control': 'public, max-age=300' });
	}
	if (req.method !== 'POST') {
		res.setHeader('allow', 'GET, POST');
		return json(res, 405, { error: 'method_not_allowed', message: 'Use POST with a glb_url, or GET for the discovery doc.' });
	}

	let body;
	try {
		body = await readJson(req, MAX_BODY_BYTES);
	} catch (err) {
		return json(res, err?.status === 413 ? 413 : 400, {
			error: 'invalid_request',
			message: err?.status === 413 ? 'Request body too large.' : 'Send a JSON body: { "glb_url": "https://..." }.',
		});
	}

	const parsed = parseCritiqueInput(body);
	if (!parsed.ok) return json(res, 400, { error: parsed.error, message: parsed.message });
	const input = parsed.value;

	const who = await requireCreator(req, res, { action: input.fix || input.apply ? 'fix a 3D model' : 'review a 3D model' });
	if (!who) return;
	const key = who.user ? `user:${who.user.id}` : clientIp(req);

	if (!input.fix) {
		const rl = await limits.renderIp(key);
		if (!rl.success) return limited(res, rl, 'rate_limited', 'Too many renders from this account; try again shortly.');
		const daily = await limits.critiqueDaily(key);
		if (!daily.success) return limited(res, daily, 'daily_limit', 'This account has used today\'s model reviews. They reset within a day.');
	}
	if (input.fix || input.apply) {
		const daily = await limits.critiqueApplyDaily(key);
		if (!daily.success) return limited(res, daily, 'daily_limit', 'This account has used today\'s fix runs. Reviews still work; fixes reset within a day.');
	}

	let out;
	try {
		out = await runCritique(input, {
			base,
			account: who.user ? { userId: who.user.id } : null,
			auth: forwardCreatorAuth(req),
			deadline: started + routeBudgetMs(req.headers),
		});
	} catch (err) {
		// A model that could not be drawn, or a URL that is private or points
		// nowhere, is the caller's to fix; say which, like /api/3d/look. Anything
		// else is ours and goes to the 500 handler.
		if (err?.code === 'render_failed') return json(res, 422, { error: 'render_failed', message: String(err.message).slice(0, 300) });
		if (err?.code === 'ssrf_blocked') return json(res, 400, { error: 'invalid_url', message: String(err.message).slice(0, 300) });
		throw err;
	}
	return json(res, 200, out.body, { 'cache-control': 'no-store' });
});

// Six frames on one shared browser, a vision critic, and with apply up to three
// fix rounds that each re-render and re-review.
export const config = { maxDuration: 300 };
