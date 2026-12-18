/**
 * Forge creation — a single durable creation, fetched by id for sharing.
 *
 *   GET /api/forge-creation?id=<uuid>   → { enabled, creation }
 *
 * Unlike /api/forge-gallery (which is scoped to the requesting browser's
 * anonymous client key), this is a PUBLIC read: it returns any finished,
 * durably-stored creation by id so a share-link recipient — who never forged
 * the model and has no matching gallery row — can still view it in the full
 * forge UI. The share page (api/forge-share.js) lands real browsers on
 * /forge?share=<id>, and the page fetches this endpoint to open the model.
 *
 * Only finished creations with a durable glb_url are exposed; in-flight or
 * failed rows return { creation: null }. When persistence isn't configured the
 * endpoint returns { enabled: false, creation: null } so the page degrades
 * cleanly instead of showing a broken state.
 *
 * The model detail page (/m/:id) uses two additive params:
 *   ?related=<1..12>  includes a `related` array of suggested models
 *                     (same category first, newest, never the model itself)
 *   ?view=1           counts one page impression (fire-and-forget increment
 *                     of forge_creations.view_count; never blocks the read)
 *
 *   DELETE /api/forge-creation?id=<uuid>  → { deleted: true }
 *
 *   PATCH /api/forge-creation?id=<uuid>  { tags: string[] } → { tags, generatedTags }
 *   PATCH /api/forge-creation?id=<uuid>  { visibility } → { visibility }
 *     ('public' needs a signed-in account; 401 sign_in_required otherwise)
 *   PATCH /api/forge-creation?id=<uuid>  { title } → { title }
 *     (up to 120 characters; "" or null goes back to the prompt-derived name;
 *     422 rejected when the name fails the slur filter or the text check)
 *
 * Owner credentials (any one is enough, issue #639):
 *   x-forge-client        the browser id the model was forged under
 *   session cookie        the signed-in account the model was forged under
 *   x-forge-manage-token  the per-creation `manage_token` the forge returned
 *                         with the job, for API callers that never sent (or
 *                         have lost) a client id
 * The shared anonymous bucket (callers that sent no x-forge-client) is never a
 * credential: everyone in it would otherwise own everyone else's models.
 *
 * Visibility: 'public' lists the model in the showcase, feeds, search and
 * sitemaps; 'unlisted' keeps its /m/:id page and share links working but out
 * of every list; 'private' takes the page down entirely.
 *
 * Owner tag edit (work order 819). Florence-2 tags every creation's poster;
 * the owner (the forging browser's x-forge-client, or the signed-in account
 * the model was forged under) can replace or clear them. Tags go through the
 * same normalization and blocklist as generated ones, and a later re-describe
 * never overwrites an edit. GET answers `can_edit_tags` so the page knows
 * whether to show the editor, and `is_owner` for the visibility and delete
 * controls.
 *
 * Deletion takes the same owner credentials. It permanently removes the stored GLB, the stored preview, every recorded
 * source upload (the reference photos an image-to-3D run was conditioned on),
 * every delivery variant stored under the creation's prefix, and the row, so a deleted creation is gone from the gallery, the
 * community showcase, and the share/embed pages alike.
 */

import { embedReadCors, json, method, wrap, rateLimited, readJson } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import {
	getPublicCreation,
	listRelated,
	recordCreationView,
	deleteCreation,
	hashClient,
	forgeStoreEnabled,
	isCreationOwner,
	setCreationVisibility,
	setCreationTitle,
	CREATION_VISIBILITIES,
} from './_lib/forge-store.js';
import { MAX_CREATION_TITLE, normalizeCreationTitle } from './_lib/creation-title.js';
import { containsHateSlur } from './_lib/display-name-safety.js';
import { screenText } from './_lib/content-safety.js';
import { setOwnerTags } from './_lib/creation-descriptions.js';
import { MAX_TAGS } from './_lib/creation-tags.js';
import { ownerCredentials } from './_lib/forge-owner-credentials.js';
import { resolveCreator, signInRequired } from './_lib/creator-account.js';
import { actingForVerdict, hasActingForHeader, sendActingForError } from './_lib/acting-for.js';
import { isUuid } from './_lib/validate.js';
import { invalidateCdnPaths, ownerDeleteCdnPaths } from './_lib/cdn-invalidate.js';

export default wrap(async (req, res) => {
	// The anonymous read is public and is made from other origins (embeds, the Power
	// BI visual's sandboxed iframe), so it is open to any origin. DELETE keeps the
	// strict allowlist with credentials.
	if (embedReadCors(req, res, { methods: 'GET,OPTIONS', authedMethods: 'GET,PATCH,DELETE,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'PATCH', 'DELETE'])) return;

	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl);
	}

	if (!forgeStoreEnabled()) {
		return json(res, 200, { enabled: false, creation: null });
	}

	const url = new URL(req.url, 'http://localhost');
	const id = url.searchParams.get('id');
	if (!id || !isUuid(id)) {
		return json(res, 400, { enabled: true, creation: null, error: 'invalid id' });
	}

	if (req.method === 'PATCH') {
		const creds = await ownerCredentials(req, res);
		const body = await readJson(req, 16_000).catch(() => null);
		if (body && Object.prototype.hasOwnProperty.call(body, 'visibility')) {
			if (!CREATION_VISIBILITIES.includes(body.visibility)) {
				return json(res, 400, { error: 'invalid_visibility', message: `visibility must be one of: ${CREATION_VISIBILITIES.join(', ')}.` });
			}
			// Listing a model publicly puts it in front of everyone, so it needs an
			// account that answers for it. A browser id or manage token can still
			// hide or unlist a model; only a signed-in owner can publish one.
			if (body.visibility === 'public' && !creds.userId) {
				return signInRequired(res, { action: 'make a model public' });
			}
			const out = await setCreationVisibility({ id, ...creds, visibility: body.visibility });
			if (out.outcome === 'updated') return json(res, 200, { visibility: out.visibility });
			if (out.outcome === 'not_found') {
				return json(res, 404, { error: 'not_found', message: 'Only the creator of this model can change who sees it.' });
			}
			if (out.outcome === 'pending') {
				return json(res, 202, {
					visibility: 'unlisted',
					pending: true,
					message: 'Your model is being checked before it goes public. It stays link-shareable meanwhile and will be listed automatically once the check passes.',
				});
			}
			if (out.outcome === 'blocked') {
				return json(res, 403, {
					error: 'blocked_by_safety_review',
					message: 'This model did not pass our content review, so it cannot be public or shared by link. If you think this is a mistake, tell us at https://three.ws/support and include the model link.',
				});
			}
			return json(res, 503, { error: 'update_failed', message: 'Could not change visibility right now. Nothing changed; try again shortly.' });
		}
		if (body && Object.prototype.hasOwnProperty.call(body, 'title')) {
			const parsed = normalizeCreationTitle(body.title);
			if (!parsed.ok) {
				return json(res, 400, { error: 'invalid_title', message: `A name is text of at most ${MAX_CREATION_TITLE} characters. Send an empty name to go back to the prompt.` });
			}
			// Ownership first, with the same answer for "missing" and "not yours":
			// a stranger learns nothing and never spends a text-check call.
			if (!(await isCreationOwner({ id, ...creds }))) {
				return json(res, 404, { error: 'not_found', message: 'Only the creator of this model can rename it.' });
			}
			if (parsed.title) {
				// The name heads the public model page and its link preview, so it
				// passes the same checks as a comment. A text classifier that is not
				// configured or does not answer is not a verdict.
				const screen = containsHateSlur(parsed.title) ? { flagged: true } : await screenText(parsed.title).catch(() => null);
				if (screen?.flagged) {
					return json(res, 422, { error: 'rejected', message: 'That name did not pass the content check. Choose a different name.' });
				}
			}
			const out = await setCreationTitle({ id, ...creds, title: parsed.title });
			if (out.outcome === 'updated') return json(res, 200, { title: out.title });
			if (out.outcome === 'not_found') {
				return json(res, 404, { error: 'not_found', message: 'Only the creator of this model can rename it.' });
			}
			return json(res, 503, { error: 'update_failed', message: 'Could not rename it right now. Nothing changed; try again shortly.' });
		}
		const owner = await isCreationOwner({ id, ...creds });
		if (!owner) {
			// Same answer for "missing" and "not yours", so ids cannot be probed.
			return json(res, 404, { error: 'not_found', message: 'Only the creator of this model can edit its tags.' });
		}
		if (!body || !Array.isArray(body.tags) || body.tags.length > 50 || body.tags.some((t) => typeof t !== 'string')) {
			return json(res, 400, { error: 'invalid_tags', message: `Send { "tags": [...] } with up to ${MAX_TAGS} short words or phrases.` });
		}
		const saved = await setOwnerTags({ creationId: id, tags: body.tags });
		return json(res, 200, saved);
	}

	if (req.method === 'DELETE') {
		// A service account deleting for one X user (x-three-acting-for, see
		// _lib/acting-for.js) may remove only a row it owns that was made for that
		// same subject. Its browser id and manage tokens do not count here, and
		// every other row answers the not-found below, exactly like a stranger.
		let creds;
		if (hasActingForHeader(req)) {
			const who = await resolveCreator(req, res);
			const acting = actingForVerdict(req, who);
			if (acting.error) return sendActingForError(res, acting);
			creds = { userId: who.user.id, actingFor: acting.subject };
		} else {
			creds = await ownerCredentials(req, res);
		}
		if (!creds.clientKey && !creds.userId && !creds.manageToken) {
			return json(res, 401, {
				error: 'missing_credentials',
				message:
					'Send the x-forge-client id the model was forged under, the x-forge-manage-token the forge returned, or sign in to the account that made it. Lost all three? Ask for removal at /api/forge-removal-request.',
			});
		}
		let removed = null;
		const outcome = await deleteCreation({ id, ...creds, onDeleted: (info) => (removed = info) });
		if (outcome === 'deleted') {
			// The bucket no longer holds the files, but Cloud CDN would keep serving
			// them for up to 30 days. Awaited (bounded) because Cloud Run throttles
			// the CPU once the response is sent; never fails the delete.
			if (removed) {
				const purge = await invalidateCdnPaths(ownerDeleteCdnPaths(removed));
				if (purge.status === 'error' || purge.failed?.length) {
					console.warn(`[forge-creation] delete ${id}: CDN invalidation incomplete`, purge.error || purge.failed);
				}
			}
			return json(res, 200, { deleted: true });
		}
		if (outcome === 'not_found') {
			// Either the id doesn't exist or it belongs to another client; both
			// answer the same so ids can't be probed for existence.
			return json(res, 404, { deleted: false, error: 'not_found' });
		}
		return json(res, 503, {
			deleted: false,
			error: 'delete_failed',
			message: 'Could not delete right now. Nothing was removed; try again shortly.',
		});
	}

	// Optional anonymous browser id (same forge:cid the gallery uses) resolves
	// this browser's own voted-state on the model's like button.
	const rawClient = req.headers['x-forge-client'];
	const clientHeader = Array.isArray(rawClient) ? rawClient[0] : rawClient;
	const voterKey = clientHeader ? hashClient(clientHeader) : null;

	// Whether to show the owner's tag, visibility and delete controls. Only
	// resolved when the caller carries an identity at all, so the anonymous
	// public read stays one query.
	const creds = await ownerCredentials(req, res, { lazySession: true });
	const hasCreds = Boolean(creds.clientKey || creds.userId || creds.manageToken);

	let creation = await getPublicCreation({ id, voterKey });
	let isOwner = creation && hasCreds ? await isCreationOwner({ id, ...creds }) : false;
	// A private model is invisible to everyone but its maker, who still needs
	// the page to publish it again or delete it. Ownership is proven before the
	// private row is read, and that answer is never cached.
	let ownerOnly = false;
	if (!creation && hasCreds && (await isCreationOwner({ id, ...creds }))) {
		creation = await getPublicCreation({ id, voterKey, includePrivate: true });
		isOwner = Boolean(creation);
		ownerOnly = isOwner;
	}
	if (!creation) {
		return json(res, 404, { enabled: true, creation: null });
	}
	creation.can_edit_tags = isOwner;
	creation.is_owner = isOwner;
	const headers = ownerOnly || creation.visibility === 'private' ? { 'cache-control': 'private, no-store' } : undefined;

	if (url.searchParams.get('view') === '1') {
		// Deliberately not awaited past the increment failing soft: an uncounted
		// view must never break (or slow) the model read.
		recordCreationView({ id }).catch(() => {});
	}

	const relatedParam = Number(url.searchParams.get('related'));
	if (Number.isFinite(relatedParam) && relatedParam > 0) {
		const related = await listRelated({
			id,
			category: creation.model_category,
			limit: relatedParam,
		});
		return json(res, 200, { enabled: true, creation, related }, headers);
	}
	return json(res, 200, { enabled: true, creation }, headers);
});
