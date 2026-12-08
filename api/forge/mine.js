// GET /api/forge/mine?limit=&before=
//
// The signed-in user's own finished Forge models, newest first, every
// visibility included. This is the list the PowerPoint add-in
// (integrations/microsoft/office-addin) shows after sign-in: it authenticates
// with a three.ws OAuth access token carrying `avatars:read`, or with the
// site session cookie. Each model says whether /api/forge/export-pptx can put
// it on a slide (public and unlisted can; private cannot until the owner
// changes its visibility on the model page).
//
// Paging: pass the previous page's `nextBefore` as `before`. The response is
// per user, so it is never cached anywhere.
//
// `include=unfinished` (first page only) adds `unfinished`: the owner's recent
// generations that are still running, failed, or stalled, so the /mine library
// can say what happened to them and offer a retry instead of leaving them out.
// Each model also carries its mesh URLs and category for the library's preview,
// download and filter.

import { getRequestUser, requestUserHasScope } from '../_lib/auth.js';
import { cors, error, json, method, wrap } from '../_lib/http.js';
import { listOwnCreations, listOwnUnfinished } from '../_lib/forge-store.js';
import { selfOrigin } from '../_lib/self-origin.js';
import { slideTitle, PIPELINE_TITLES } from './export-pptx.js';

export const SCOPE = 'avatars:read';
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 48;

const iso = (v) => (v instanceof Date ? v.toISOString() : v);

/** The prompt to put back in the box for a retry, or null when the row's prompt
 *  is a pipeline label (an image or rig run) rather than words the owner typed. */
export function retryPromptFor(prompt) {
	const text = String(prompt || '').trim();
	if (!text || PIPELINE_TITLES[text.toLowerCase()]) return null;
	return text;
}

/** One stored row as the add-in and the /mine library read it. */
export function toMineModel(row, origin) {
	const visibility = row.visibility === 'unlisted' || row.visibility === 'private' ? row.visibility : 'public';
	const renamed = typeof row.title === 'string' && row.title.trim() ? row.title.trim() : null;
	return {
		id: row.id,
		// The owner's rename wins; otherwise the name the prompt gives it.
		title: renamed || slideTitle(row.prompt),
		renamed: Boolean(renamed),
		prompt: row.prompt || '',
		previewImageUrl: row.preview_image_url || null,
		glbUrl: row.glb_url || null,
		webGlbUrl: row.web_glb_url || null,
		category: row.model_category || 'other',
		visibility,
		exportable: visibility !== 'private',
		modelUrl: `${origin}/m/${row.id}`,
		createdAt: iso(row.created_at),
	};
}

/** A generation that has no model (yet): running, failed or stalled. */
export function toUnfinished(row) {
	return {
		id: row.id,
		title: slideTitle(row.prompt),
		prompt: row.prompt || '',
		previewImageUrl: row.preview_image_url || null,
		status: row.status,
		stalled: Boolean(row.stalled),
		retryPrompt: retryPromptFor(row.prompt),
		createdAt: iso(row.created_at),
	};
}

function readPage(req) {
	const url = new URL(req.url, 'http://localhost');
	const rawLimit = Number(url.searchParams.get('limit'));
	const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), MAX_LIMIT) : DEFAULT_LIMIT;
	const unfinished = url.searchParams.get('include') === 'unfinished';
	const rawBefore = url.searchParams.get('before');
	if (!rawBefore) return { limit, before: null, unfinished };
	const parsed = new Date(rawBefore);
	if (!/^\d{4}-\d{2}-\d{2}T/.test(rawBefore) || Number.isNaN(parsed.getTime())) return { limit, invalid: true };
	// Unfinished rows are a first-page notice, never repeated on later pages.
	return { limit, before: parsed.toISOString(), unfinished: false };
}

export function createForgeMineHandler({
	authenticate = getRequestUser,
	listOwn = listOwnCreations,
	listUnfinished = listOwnUnfinished,
} = {}) {
	return wrap(async (req, res) => {
		if (cors(req, res, { origins: '*', methods: 'GET,OPTIONS', payments: false })) return;
		if (!method(req, res, ['GET'])) return;

		const user = await authenticate(req, res);
		if (!user) return error(res, 401, 'unauthorized', 'Sign in to three.ws to see your models.');
		if (!requestUserHasScope(user, SCOPE))
			return error(res, 403, 'insufficient_scope', `This token needs the ${SCOPE} scope. Sign in again to grant it.`);

		const page = readPage(req);
		if (page.invalid) return error(res, 400, 'validation_error', 'before must be an ISO timestamp from nextBefore.');

		const [rows, unfinishedRows] = await Promise.all([
			listOwn({ userId: user.id, limit: page.limit, before: page.before }),
			// The notice is extra: if it cannot be read, the finished models still load.
			page.unfinished
				? listUnfinished({ userId: user.id }).catch((err) => {
						console.warn('[forge/mine] unfinished generations unavailable:', err?.message);
						return null;
					})
				: null,
		]);
		const origin = selfOrigin(req);
		const models = rows.map((row) => toMineModel(row, origin));
		const nextBefore = rows.length === page.limit ? models[models.length - 1].createdAt : null;
		const body = { models, nextBefore };
		if (page.unfinished) body.unfinished = unfinishedRows ? unfinishedRows.map(toUnfinished) : [];
		return json(res, 200, body, { 'cache-control': 'private, no-store' });
	});
}

export default createForgeMineHandler();
