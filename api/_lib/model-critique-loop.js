// The critique fix loop: apply the safe fixes a review proposed, look again,
// and stop as soon as looking again stops paying.
//
//   round:  run every safe fix of the current review, worst issue first, one
//           fix per issue, each on top of the version the previous fix made;
//           then render the result from every side and review it again.
//   stop:   the review comes back clean ............................ 'clean'
//           the new review is no lighter than the last one ......... 'no_improvement'
//           maxRounds rounds ran ................................... 'max_rounds'
//           nothing safe was proposed (only a regeneration, say) ... 'no_safe_fixes'
//           every fix of a round failed ............................ 'fixes_failed'
//           a fix is still generating .............................. 'pending'
//           the critic could not answer the re-review .............. 'critic_unavailable'
//           the call's time ran out ................................ 'deadline'
//
// "Safe" is FIX_TOOLS[tool].safe: steps that produce a new version of THIS
// model (refine, region repaint, mesh repair). A regeneration, a smoothing pass,
// a decimation or a rig is proposed and returned in `proposed`, never run here;
// a person or agent runs one of those on purpose with runFix.
//
// Every version produced is kept in a refine_model-compatible lineage
// (mcp-server/src/tools/_lineage.js), the starting model at index 0, so the
// caller can go back to any of them; `best_glb_url` names the version whose
// review weighed least, which is not always the last one.

import { critiqueModel, critiqueWeight, ALL_VIEWS } from './model-critique.js';
import { runFix, fixLabel } from './critique-fixes.js';
import { seedLineage, appendVersion } from '../../mcp-server/src/tools/_lineage.js';
import { viewerUrl } from '../_mcp-studio/gpt-forge-client.js';

export const MAX_ROUNDS_CAP = 3;
const DEFAULT_BUDGET_MS = 280_000;
// A round needs a fix and a re-review; with less than this left it cannot
// finish, so it is not started.
const MIN_ROUND_MS = 45_000;

/** The parts of a critique a round reports (frames stay out: they are bytes). PURE. */
export function critiqueSummary(c) {
	return {
		critic: c.critic,
		verdict: c.verdict,
		summary: c.summary,
		issues: c.issues,
		weight: critiqueWeight(c),
		...(c.message ? { message: c.message } : {}),
	};
}

/** Issues whose fix is safe to run unattended, worst first, one per issue. PURE. */
export function safeFixes(critique) {
	return (critique?.issues || []).filter((i) => i.fix && i.fix.safe).sort((a, b) => b.severity - a.severity);
}

/** Issues whose fix is only proposed (regenerate, smooth, decimate, rig). PURE. */
export function proposedFixes(critique) {
	return (critique?.issues || []).filter((i) => i.fix && !i.fix.safe).map((i) => ({ issue_id: i.id, view: i.view, severity: i.severity, fix: i.fix }));
}

/**
 * @param {{
 *   critique: object, glbUrl: string, prompt?: string, account?: { userId?: string }|null,
 *   auth?: object, base: string, maxRounds?: number, apply?: 'safe', views?: string[],
 *   critic?: string, deadline?: number, deps?: object
 * }} opts
 */
export async function applyCritiqueFixes({
	critique,
	glbUrl,
	prompt = '',
	account = null,
	auth = {},
	base,
	maxRounds = 2,
	apply = 'safe',
	views = ALL_VIEWS,
	critic = 'auto',
	deadline,
	deps = {},
}) {
	if (apply !== 'safe') throw Object.assign(new Error('apply must be "safe"'), { code: 'invalid_apply' });
	const rounds = Math.max(1, Math.min(MAX_ROUNDS_CAP, Math.round(Number(maxRounds)) || 2));
	const now = deps.now || Date.now;
	const endAt = deadline ?? now() + DEFAULT_BUDGET_MS;
	const review = deps.critique || critiqueModel;

	let lineage = seedLineage({ glbUrl, viewerUrl: viewerUrl(base, glbUrl), prompt: prompt || null });
	let current = { glbUrl, prompt, critique, weight: critiqueWeight(critique), index: 0 };
	let best = current;
	const log = [];
	let stopped = null;

	if (critique.verdict === 'clean') stopped = 'clean';

	for (let round = 1; !stopped && round <= rounds; round++) {
		const todo = safeFixes(current.critique);
		if (!todo.length) {
			stopped = 'no_safe_fixes';
			break;
		}
		if (endAt - now() < MIN_ROUND_MS) {
			stopped = 'deadline';
			break;
		}
		const applied = [];
		let model = current.glbUrl;
		let modelPrompt = current.prompt;
		let parentIndex = current.index;
		let pending = false;
		for (const issue of todo) {
			if (endAt - now() < MIN_ROUND_MS / 3) break;
			const result = await runFix({ fix: issue.fix, glbUrl: model, prompt: modelPrompt, base, auth, deadline: endAt - 20_000, deps });
			const entry = { issue_id: issue.id, tool: issue.fix.tool, label: fixLabel(issue.fix), status: result.status };
			if (result.status === 'done') {
				lineage = appendVersion(lineage, {
					glbUrl: result.glb_url,
					viewerUrl: viewerUrl(base, result.glb_url),
					prompt: result.prompt || modelPrompt || null,
					instruction: entry.label,
					refKind: 'text',
					parentIndex,
				});
				parentIndex = lineage.length - 1;
				model = result.glb_url;
				if (result.prompt) modelPrompt = result.prompt;
				entry.glb_url = result.glb_url;
				entry.version = parentIndex;
			} else if (result.status === 'pending') {
				entry.job_id = result.job_id;
				entry.note = result.note;
				pending = true;
			} else {
				entry.error = result.error;
				entry.code = result.code;
			}
			applied.push(entry);
			if (pending) break;
		}

		const made = applied.filter((a) => a.status === 'done');
		if (pending) {
			log.push({ round, applied, model_url: model });
			stopped = 'pending';
			break;
		}
		if (!made.length) {
			log.push({ round, applied, model_url: model });
			stopped = 'fixes_failed';
			break;
		}

		const next = await review({ glbUrl: model, prompt: modelPrompt, views, critic, base, accountId: account?.userId ?? null, deadline: endAt, deps: deps.critiqueDeps || {} });
		log.push({ round, applied, model_url: model, version: parentIndex, critique: critiqueSummary(next), frames: next.frames });
		if (next.critic === 'unavailable') {
			stopped = 'critic_unavailable';
			break;
		}
		const weight = critiqueWeight(next);
		const improved = weight < current.weight;
		current = { glbUrl: model, prompt: modelPrompt, critique: next, weight, index: parentIndex };
		if (weight < best.weight) best = current;
		if (next.verdict === 'clean') {
			stopped = 'clean';
			break;
		}
		if (!improved) {
			stopped = 'no_improvement';
			break;
		}
	}
	if (!stopped) stopped = 'max_rounds';

	return {
		stopped,
		rounds: log,
		final: { glb_url: current.glbUrl, version: current.index, critique: critiqueSummary(current.critique) },
		best_glb_url: best.glbUrl,
		best_version: best.index,
		lineage,
		proposed: proposedFixes(current.critique),
	};
}
