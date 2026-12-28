// /api/model-listings: the model library behind /models.
//
//   GET    /api/model-listings               search live listings, with category counts
//   GET    /api/model-listings?mine=1        the caller's own listings and purchases
//   POST   /api/model-listings               start a listing, get a private upload link
//   GET    /api/model-listings/:id           one listing, with a short-lived preview link
//   PATCH  /api/model-listings/:id           owner: change the details, access or price
//   DELETE /api/model-listings/:id           owner: take it down
//   POST   /api/model-listings/:id/publish   owner: check the uploaded file and go live
//   POST   /api/model-listings/:id/download  a link to the original, for those allowed it
//   POST   /api/model-listings/:id/like      { liked: boolean }
//   POST   /api/model-listings/:id/block     admin: take a listing off the site
//   GET    /api/model-listings/:id/preview   the rough copy the viewer shows
//   GET    /api/model-listings/:id/thumb     the listing picture
//   GET    /api/model-listings/plates/:token/plate-N.stl|3mf   a prepared plate of a
//                                            private model, for the slicer to fetch
//
// The rules live in api/_lib/model-listings.js. Buying is the existing
// /api/marketplace/buy-asset checkout with item_type 'model'.

import { cors, error, json, method, rateLimited, readJson, wrap } from './_lib/http.js';
import { clientIp, limits } from './_lib/rate-limit.js';
import { requireCsrf } from './_lib/csrf.js';
import { resolveCreator, signInRequired } from './_lib/creator-account.js';
import { isUuid } from './_lib/validate.js';
import { sql } from './_lib/db.js';
import { modelSalesFeeBps, modelSalesOpen } from './_lib/marketplace-platform-fee.js';
import * as privateStore from './_lib/private-store.js';
import {
	createListing,
	downloadLink,
	getListing,
	hasLiked,
	LISTING_ACCESS,
	LISTING_CATEGORIES,
	listMine,
	ListingError,
	MAX_LISTING_BYTES,
	mayDownload,
	maySee,
	ownerListing,
	plateKey,
	previewTokenValid,
	previewUrl,
	publicListing,
	publishListing,
	readFields,
	removeListing,
	searchListings,
	setLike,
	updateListing,
} from './_lib/model-listings.js';

const NO_STORE = { 'cache-control': 'no-store' };
const MISSING = [404, 'not_found', 'That model does not exist, or is not public.'];

async function sellerCanBePaid(userId) {
	const [row] = await sql`
		select 1 as ok from agent_payout_wallets
		where user_id = ${userId} and chain = 'solana' and is_default = true and approved_at is not null and effective_at <= now() limit 1
	`;
	return Boolean(row);
}

async function bodyOf(req) {
	const body = await readJson(req, 20_000).catch(() => null);
	if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ListingError(400, 'validation_error', 'A JSON object body is required.');
	return body;
}

function sendFile(req, res, bytes, type, cache) {
	res.statusCode = 200;
	res.setHeader('content-type', type);
	// Cloud hosts cap a response of known length near 32 MB; past that it is streamed.
	if (bytes.length < 30 * 1024 * 1024) res.setHeader('content-length', String(bytes.length));
	res.setHeader('cache-control', cache);
	res.setHeader('x-content-type-options', 'nosniff');
	res.setHeader('content-security-policy', "default-src 'none'; sandbox");
	res.end(req.method === 'HEAD' ? undefined : bytes);
}

export function createModelListingsHandler({ who = resolveCreator, store = privateStore, publish = publishListing } = {}) {
	async function route(req, res) {
		if (cors(req, res, { methods: 'GET,POST,PATCH,DELETE,OPTIONS', credentials: true })) return;
		if (!method(req, res, ['GET', 'POST', 'PATCH', 'DELETE'])) return;
		const query = new URL(req.url, 'http://x').searchParams;
		const id = query.get('id');
		const op = query.get('op');
		const get = req.method === 'GET';

		if (get) {
			const rl = await limits.widgetRead(clientIp(req));
			if (!rl.success) return rateLimited(res, rl);
		}

		if (get && op === 'plate') {
			const file = query.get('file');
			const key = plateKey(query.get('token'), file);
			if (!key) return error(res, 403, 'link_expired', 'This link has expired. Prepare the print file again.');
			res.setHeader('content-disposition', `attachment; filename="${file}"`);
			return sendFile(req, res, await store.getPrivate(key), file.endsWith('.stl') ? 'model/stl' : 'model/3mf', 'private, no-store');
		}
		if (id && !isUuid(id)) return error(res, ...MISSING);
		if (get && op === 'thumb') {
			const row = await getListing(id);
			if (!row?.thumb_key || row.status !== 'live') return error(res, ...MISSING);
			return sendFile(req, res, await store.getPrivate(row.thumb_key), 'image/webp', 'public, max-age=3600');
		}
		if (get && op === 'preview') {
			// A link pasted into the address bar, or used by another site, gets nothing.
			const dest = req.headers['sec-fetch-dest'];
			if (dest === 'document' || req.headers['sec-fetch-site'] === 'cross-site' || !previewTokenValid(id, query.get('t'))) {
				return error(res, 403, 'preview_expired', 'This preview link has expired. Reload the page.');
			}
			const row = await getListing(id);
			if (!row?.preview_key || row.status === 'blocked') return error(res, ...MISSING);
			return sendFile(req, res, await store.getPrivate(row.preview_key), 'model/gltf-binary', 'private, no-store');
		}

		const user = (await who(req, res))?.user || null;

		if (!id && get && !query.has('mine')) {
			const number = (name, fallback, max) => Math.min(max, Math.max(0, Math.floor(Number(query.get(name) ?? fallback)) || 0));
			const known = (name, list) => (list.includes(query.get(name)) ? query.get(name) : null);
			const found = await searchListings({
				q: (query.get('q') || '').trim().slice(0, 80),
				category: known('category', LISTING_CATEGORIES),
				access: known('access', LISTING_ACCESS),
				sort: known('sort', ['popular', 'new']) || 'popular',
				limit: number('limit', 24, 60) || 24,
				offset: number('offset', 0, 10_000),
			});
			return json(res, 200, { ...found, sales_open: modelSalesOpen() }, { 'cache-control': 'public, max-age=30' });
		}
		if (!id && !user) return signInRequired(res, { action: 'share or sell your models' });
		if (!id && get) {
			const [mine, canBePaid] = await Promise.all([listMine(user.id), sellerCanBePaid(user.id)]);
			return json(res, 200, { ...mine, sales_open: modelSalesOpen(), can_be_paid: canBePaid, fee_percent: modelSalesFeeBps() / 100, max_bytes: MAX_LISTING_BYTES }, NO_STORE);
		}

		// Everything below changes something, except reading one listing and
		// asking for a free file, which a signed-out visitor may do.
		const open = get || op === 'download';
		if (!open) {
			if (!user) return signInRequired(res, { action: op === 'like' ? 'like a model' : 'manage your models' });
			if (!(await requireCsrf(req, res, user.id))) return;
		}

		if (!id) {
			if (req.method !== 'POST') return error(res, 405, 'method_not_allowed', 'Name a listing.');
			const rl = await limits.upload(`model-listing:${user.id}`);
			if (!rl.success) return rateLimited(res, rl, 'Upload limit reached. Try again later.');
			const body = await bodyOf(req);
			if (body.owns_rights !== true) throw new ListingError(400, 'rights_required', 'Confirm that you made this model or have the right to share it.');
			const { id: made, uploadUrl } = await createListing(user.id, readFields(body), store);
			return json(res, 201, { id: made, upload_url: uploadUrl, method: 'PUT', headers: { 'content-type': 'model/gltf-binary' }, max_bytes: MAX_LISTING_BYTES }, NO_STORE);
		}

		const row = await getListing(id);
		if (!(await maySee(row, user?.id)) && !(op === 'block' && row)) return error(res, ...MISSING);
		const owner = Boolean(user) && row.owner_id === user.id;

		if (get && !op) {
			const [canDownload, liked, forSale] = await Promise.all([
				mayDownload(row, user?.id),
				hasLiked(id, user?.id),
				modelSalesOpen() && row.status === 'live' && row.access === 'paid' ? sellerCanBePaid(row.owner_id) : false,
			]);
			return json(
				res,
				200,
				{
					listing: owner ? ownerListing(row) : publicListing(row),
					preview_url: row.preview_key && row.status !== 'blocked' ? previewUrl(id) : null,
					can_download: canDownload,
					for_sale: forSale,
					fee_percent: modelSalesFeeBps() / 100,
					liked,
					owner,
				},
				NO_STORE,
			);
		}
		if (req.method === 'POST' && op === 'download') {
			const rl = await limits.widgetRead(clientIp(req));
			if (!rl.success) return rateLimited(res, rl);
			if (!(await mayDownload(row, user?.id))) {
				if (row.access === 'paid') return error(res, 402, 'purchase_required', user ? 'Buy this model to get the file.' : 'Sign in to the account that bought this model.');
				return error(res, 403, 'view_only', 'The creator shares this model to look at only.');
			}
			return json(res, 200, { url: await downloadLink(row, { store, count: !owner }), expires_in: 3600 }, NO_STORE);
		}
		if (req.method === 'POST' && op === 'like') {
			const { liked } = await bodyOf(req);
			if (typeof liked !== 'boolean') throw new ListingError(400, 'validation_error', 'liked must be true or false.');
			return json(res, 200, { liked, likes: await setLike(id, user.id, liked) }, NO_STORE);
		}
		if (req.method === 'POST' && op === 'block') {
			const [admin] = await sql`select 1 as ok from users where id = ${user.id} and is_admin = true and deleted_at is null`;
			if (!admin) return error(res, ...MISSING);
			await sql`update model_listings set status = 'blocked', status_note = 'Taken down by three.ws.', updated_at = now() where id = ${id}`;
			return json(res, 200, { status: 'blocked' }, NO_STORE);
		}

		if (!owner) return error(res, 403, 'forbidden', 'Only the person who listed this model can change it.');
		if (req.method === 'POST' && op === 'publish') {
			const rl = await limits.upload(`model-publish:${user.id}`);
			if (!rl.success) return rateLimited(res, rl, 'Too many tries. Try again later.');
			const out = await publish(row, { store });
			return json(res, 200, { status: out.status, status_note: out.note }, NO_STORE);
		}
		if (req.method === 'PATCH' && !op) {
			if (row.status === 'blocked' || row.status === 'removed') throw new ListingError(409, 'closed', 'This listing is closed and cannot be changed.');
			const current = { ...row, price_usd: row.price_amount == null ? undefined : Number(row.price_amount) / 1e6 };
			await updateListing(row, readFields(await bodyOf(req), current));
			return json(res, 200, { listing: ownerListing(await getListing(id)) }, NO_STORE);
		}
		if (req.method === 'DELETE' && !op) {
			await removeListing(row, store);
			return json(res, 200, { removed: true }, NO_STORE);
		}
		return error(res, 404, 'not_found', 'Unknown action.');
	}

	return async (req, res) => {
		try {
			return await route(req, res);
		} catch (err) {
			if (err instanceof ListingError || err?.code === 'storage_unavailable') return error(res, err.status, err.code, err.message);
			throw err;
		}
	};
}

export default wrap(createModelListingsHandler());
