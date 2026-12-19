// One request to review a model, shared by POST /api/3d/critique and the
// critique_model MCP tool so the two can never disagree about inputs, limits
// or the answer's shape.
//
//   parseCritiqueInput(body)  validate { glb_url, prompt?, views?, size?, critic?,
//                             apply?, max_rounds?, fix? } into options, or an error
//   runCritique(options, ctx) review (and with apply, run the safe-fix loop; with
//                             fix, run that one fix) and shape the answer
//
// Frames are hosted on our storage (image-persist.js) so an HTTP caller gets a
// URL per view. When storage refuses the write the frame is inlined as a data
// URI instead, so the review still arrives with its pictures.

import { critiqueModel, sanitizeFix, ALL_VIEWS, FIX_TOOLS, CRITIQUE_RUBRIC, SAFE_FIX_TOOLS, CRITICS } from './model-critique.js';
import { applyCritiqueFixes, MAX_ROUNDS_CAP } from './model-critique-loop.js';
import { runFix, fixLabel } from './critique-fixes.js';
import { persistImageBytes } from './image-persist.js';
import { VIEW_ANGLES, MIN_SIZE, MAX_SIZE, normalizeSize } from './3d-vision.js';
import { viewerUrl } from '../_mcp-studio/gpt-forge-client.js';

export const DEFAULT_MAX_ROUNDS = 2;

/** Validate a request body. Returns { ok: true, value } or { ok: false, error, message }. PURE. */
export function parseCritiqueInput(body) {
	const bad = (message, error = 'invalid_request') => ({ ok: false, error, message });
	const glbUrl = typeof body?.glb_url === 'string' ? body.glb_url.trim() : '';
	if (!/^https:\/\//i.test(glbUrl) || glbUrl.length > 2048) return bad('"glb_url" must be a public https URL to a .glb file.', 'invalid_url');
	const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
	let views = ALL_VIEWS;
	if (body?.views !== undefined) {
		if (!Array.isArray(body.views) || !body.views.length) return bad(`"views" must be a non-empty list of: ${ALL_VIEWS.join(', ')}.`);
		const asked = [...new Set(body.views.map((v) => String(v).trim().toLowerCase()))];
		const unknown = asked.filter((v) => !Object.hasOwn(VIEW_ANGLES, v));
		if (unknown.length) return bad(`Unknown view(s): ${unknown.join(', ')}. Use: ${ALL_VIEWS.join(', ')}.`);
		views = ALL_VIEWS.filter((v) => asked.includes(v));
	}
	const size = body?.size === undefined ? 512 : Number(body.size);
	if (!Number.isFinite(size) || size < MIN_SIZE || size > MAX_SIZE) return bad(`"size" must be between ${MIN_SIZE} and ${MAX_SIZE}.`);
	const critic = body?.critic === undefined ? 'auto' : String(body.critic);
	if (!['auto', 'grok', 'platform-vision'].includes(critic)) return bad('"critic" must be auto, grok or platform-vision.');
	const apply = body?.apply === undefined || body.apply === false ? false : body.apply;
	if (apply !== false && apply !== 'safe') return bad('"apply" must be false or "safe".');
	const maxRounds = body?.max_rounds === undefined ? DEFAULT_MAX_ROUNDS : Math.round(Number(body.max_rounds));
	if (!Number.isFinite(maxRounds) || maxRounds < 1 || maxRounds > MAX_ROUNDS_CAP) return bad(`"max_rounds" must be 1 to ${MAX_ROUNDS_CAP}.`);
	let fix = null;
	if (body?.fix !== undefined && body.fix !== null) {
		if (apply) return bad('Send either "apply" or one "fix", not both.');
		fix = sanitizeFix(body.fix, { views: ALL_VIEWS });
		if (!fix) return bad(`"fix" must be { tool, args } with a tool from: ${Object.keys(FIX_TOOLS).join(', ')}, and that tool's arguments.`, 'invalid_fix');
	}
	return { ok: true, value: { glbUrl, prompt, views, size: normalizeSize(size), critic, apply, maxRounds, fix } };
}

async function hostFrame(png) {
	try {
		return { image_url: await persistImageBytes(png) };
	} catch (err) {
		console.warn('[model-critique] frame storage refused the write, inlining:', err?.message);
		return { image_url: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, inline: true };
	}
}

/** Frames as { view, theta, phi, image_url, issue_ids } with each view's issues listed. */
async function shapeViews(frames, issues) {
	const out = [];
	for (const f of frames) {
		const angle = VIEW_ANGLES[f.view] || {};
		out.push({
			view: f.view,
			theta: f.theta ?? angle.theta,
			phi: f.phi ?? angle.phi,
			...(await hostFrame(f.png)),
			issue_ids: issues.filter((i) => i.view === f.view).map((i) => i.id),
		});
	}
	return out;
}

/**
 * Review a model and, when asked, run fixes.
 * @param {ReturnType<typeof parseCritiqueInput>['value']} input
 * @param {{ base: string, account?: { userId?: string }|null, auth?: object, deadline?: number, deps?: object }} ctx
 * @returns {Promise<{ body: object, frames: object[] }>}  body is the JSON answer; frames keep the PNG bytes for MCP image blocks
 */
export async function runCritique(input, { base, account = null, auth = {}, deadline, deps = {} }) {
	const links = { model_url: input.glbUrl, viewer_url: viewerUrl(base, input.glbUrl) };

	if (input.fix) {
		const result = await runFix({ fix: input.fix, glbUrl: input.glbUrl, prompt: input.prompt, base, auth, deadline, deps: deps.fix || {} });
		const made = result.status === 'done' ? { glb_url: result.glb_url, viewer_url: viewerUrl(base, result.glb_url) } : {};
		return { body: { ...links, fix: { tool: input.fix.tool, args: input.fix.args, safe: input.fix.safe, ...result, ...made } }, frames: [] };
	}

	const critique = await critiqueModel({
		glbUrl: input.glbUrl,
		prompt: input.prompt,
		views: input.views,
		size: input.size,
		critic: input.critic,
		base,
		accountId: account?.userId ?? null,
		deadline: deadline ?? null,
		deps: deps.critique || {},
	});
	const body = {
		...links,
		critic: critique.critic,
		critic_model: critique.model || null,
		verdict: critique.verdict,
		summary: critique.summary,
		// Each fix carries the short label a button or a log line shows for it.
		issues: critique.issues.map((i) => (i.fix ? { ...i, fix: { ...i.fix, label: fixLabel(i.fix) } } : i)),
		dropped_fixes: critique.dropped_fixes,
		views: await shapeViews(critique.frames, critique.issues),
		...(critique.missing_views?.length ? { missing_views: critique.missing_views } : {}),
		...(critique.stats ? { stats: critique.stats, notes: critique.notes } : {}),
		...(critique.message ? { message: critique.message } : {}),
		...(critique.grok_key ? { grok_key: critique.grok_key } : {}),
		...(critique.grok_error ? { grok_note: 'Grok could not answer, so the platform vision chain reviewed this model.' } : {}),
	};

	if (input.apply === 'safe' && critique.critic !== 'unavailable') {
		const loop = await applyCritiqueFixes({
			critique,
			glbUrl: input.glbUrl,
			prompt: input.prompt,
			account,
			auth,
			base,
			maxRounds: input.maxRounds,
			views: input.views,
			critic: input.critic,
			deadline,
			deps: deps.loop || {},
		});
		const rounds = [];
		for (const r of loop.rounds) {
			const { frames, ...rest } = r;
			rounds.push({
				...rest,
				viewer_url: viewerUrl(base, r.model_url),
				...(frames?.length ? { views: await shapeViews(frames, r.critique?.issues || []) } : {}),
			});
		}
		body.apply = {
			mode: 'safe',
			stopped: loop.stopped,
			rounds,
			final: { ...loop.final, viewer_url: viewerUrl(base, loop.final.glb_url) },
			best_glb_url: loop.best_glb_url,
			best_version: loop.best_version,
			best_viewer_url: viewerUrl(base, loop.best_glb_url),
			lineage: loop.lineage,
			proposed: loop.proposed,
		};
	}
	return { body, frames: critique.frames };
}

/** The GET discovery doc. PURE. */
export function critiqueDiscovery(base) {
	return {
		route: '/api/3d/critique',
		summary: 'Review a 3D model from six angles and get specific, fixable issues, each with the three.ws tool call that fixes it.',
		account_required: 'POST needs a signed-in session or Authorization: Bearer <three.ws API key>.',
		critics: {
			order: CRITICS,
			grok: 'Grok vision through the xAI Responses API with a strict JSON schema, on the caller\'s own xAI key saved at PATCH /api/user/provider-keys. The platform\'s xAI key serves internal accounts only.',
			'platform-vision': 'The platform vision chain, shown one labelled contact sheet of the six views.',
			unavailable: 'Neither answered: the frames still come back, with a plain message.',
		},
		rubric: CRITIQUE_RUBRIC,
		views: Object.fromEntries(Object.entries(VIEW_ANGLES).map(([k, v]) => [k, `theta ${v.theta}, phi ${v.phi}`])),
		fix_tools: Object.fromEntries(Object.entries(FIX_TOOLS).map(([k, v]) => [k, { args: v.args, runs_in_safe_loop: v.safe }])),
		safe_fix_tools: SAFE_FIX_TOOLS,
		limits: {
			views: ALL_VIEWS.length,
			min_size: MIN_SIZE,
			max_size: MAX_SIZE,
			max_rounds: MAX_ROUNDS_CAP,
			reviews_per_account_per_day: 40,
			fix_runs_per_account_per_day: 10,
		},
		example: {
			method: 'POST',
			body: { glb_url: 'https://three.ws/avatars/default.glb', prompt: 'a woman in a navy jacket', apply: false },
		},
		apply_example: {
			method: 'POST',
			body: { glb_url: 'https://example.com/model.glb', prompt: 'a wooden chair', apply: 'safe', max_rounds: 2 },
		},
		one_fix_example: {
			method: 'POST',
			body: { glb_url: 'https://example.com/model.glb', fix: { tool: 'mesh_repair', args: {} } },
		},
		mcp_equivalent: { server: `${base}/api/mcp-studio`, tool: 'critique_model' },
		docs: `${base}/docs/3d-critique`,
	};
}

