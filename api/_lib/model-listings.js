// The model library's rules: who may see, get and change a listing.
//
// api/model-listings.js is the HTTP face of this file. The print tool and the
// checkout read the same functions, so "may this person have the file" has one
// answer: mayDownload().

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { sql } from './db.js';
import { env } from './env.js';
import { analyzeMesh } from './print/analyze.js';
import { gateSubject, screenDeterministic } from './print/gate.js';
import { boundsOf, loadMesh } from './print/mesh-io.js';
import { combineSignals, screenImageData, screenText } from './content-safety.js';
import { makePreview } from './model-preview.js';
import { renderGlbToPng } from './render-glb.js';
import { sendOpsAlert } from './alerts.js';
import { modelSalesOpen } from './marketplace-platform-fee.js';
import { SOLANA_USDC_MINT } from '../payments/_config.js';
import * as privateStore from './private-store.js';

export const LISTING_CATEGORIES = Object.freeze([
	'art', 'figures', 'home', 'tools', 'toys', 'gadgets', 'fashion', 'vehicles', 'nature', 'architecture', 'other',
]);
export const LISTING_ACCESS = Object.freeze(['free', 'paid', 'view_only']);
export const LISTING_LICENSES = Object.freeze(['cc0', 'cc-by', 'personal']);
export const MAX_LISTING_BYTES = 64 * 1024 * 1024;
export const PRICE_USD = Object.freeze([0.5, 10_000]);
const MAX_FACES = 2_000_000;
/** The full printability report is only run on meshes this size or smaller. */
const MAX_ANALYZED_FACES = 500_000;
const PREVIEW_TTL_S = 600;
const THUMB_PX = 800;

export class ListingError extends Error {
	constructor(status, code, message) {
		super(message);
		Object.assign(this, { status, code });
	}
}

// ── Input ───────────────────────────────────────────────────────────────────

function text(value, name, max, { required = false } = {}) {
	if (typeof value !== 'string') throw new ListingError(400, 'validation_error', `${name} must be text.`);
	const clean = value.replace(/\r\n/g, '\n').trim();
	if (required && !clean) throw new ListingError(400, 'validation_error', `Add a ${name}.`);
	if (clean.length > max) throw new ListingError(400, 'validation_error', `Keep the ${name} under ${max} characters.`);
	return clean;
}

function oneOf(value, list, name) {
	if (!list.includes(value)) throw new ListingError(400, 'validation_error', `${name} must be one of ${list.join(', ')}.`);
	return value;
}

/** Dollars to USDC base units, by whole cents so no float reaches the chain. */
export function priceAtomics(usd) {
	const cents = Math.round(Number(usd) * 100);
	if (typeof usd !== 'number' || !Number.isFinite(usd) || cents < PRICE_USD[0] * 100 || cents > PRICE_USD[1] * 100) {
		throw new ListingError(400, 'validation_error', `Set a price from $${PRICE_USD[0].toFixed(2)} to $${PRICE_USD[1].toLocaleString('en-US')}.`);
	}
	return String(BigInt(cents) * 10_000n);
}

/**
 * Validate the fields a person may set. `current` is the listing being edited,
 * whose values stand in for anything left out.
 */
export function readFields(body, current = null) {
	const pick = (key, fallback) => (body[key] !== undefined ? body[key] : (current?.[key] ?? fallback));
	const access = oneOf(pick('access', 'free'), LISTING_ACCESS, 'access');
	if (access === 'paid' && !modelSalesOpen()) throw new ListingError(403, 'sales_closed', 'Selling is not open yet. You can share this model for free.');
	const price = access === 'paid' ? priceAtomics(pick('price_usd')) : null;
	return {
		title: text(pick('title', ''), 'title', 100, { required: true }),
		description: text(pick('description', ''), 'description', 2000),
		category: oneOf(pick('category', 'other'), LISTING_CATEGORIES, 'category'),
		access,
		// Only a giveaway can carry an open licence.
		license: access === 'free' ? oneOf(pick('license', 'personal'), LISTING_LICENSES, 'license') : 'personal',
		price,
	};
}

// ── Reads ───────────────────────────────────────────────────────────────────

const FIELDS = sql`
	l.*, ap.amount as price_amount, u.username as owner_username, u.display_name as owner_name
`;
const FROM = sql`
	model_listings l
	join users u on u.id = l.owner_id and u.deleted_at is null
	left join asset_prices ap on ap.item_type = 'model' and ap.item_id = l.id and ap.is_active
`;

export async function getListing(id) {
	const [row] = await sql`select ${FIELDS} from ${FROM} where l.id = ${id}`;
	return row || null;
}

/** What anyone may know about a listing. Never a storage key. */
export function publicListing(row) {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		category: row.category,
		access: row.access,
		license: row.license,
		price_usd: row.price_amount == null ? null : Number(row.price_amount) / 1e6,
		creator: { name: row.owner_name || row.owner_username || 'A three.ws maker', username: row.owner_username || null },
		faces: row.faces,
		size_mm: row.size_mm,
		print_score: row.print_score,
		file_bytes: row.original_bytes == null ? null : Number(row.original_bytes),
		likes: row.like_count,
		downloads: row.download_count,
		published_at: row.published_at,
		thumb_url: row.thumb_key ? `/api/model-listings/${row.id}/thumb?v=${row.original_sha256.slice(0, 12)}` : null,
	};
}

/** The owner also sees where the listing stands. */
export function ownerListing(row) {
	return {
		...publicListing(row),
		status: row.status,
		status_note: row.status_note,
		preview_close: row.preview_faces != null && row.preview_faces >= row.faces * 0.5,
	};
}

const PAGE_MAX = 60;

export async function searchListings({ q = '', category = null, access = null, sort = 'popular', limit = 24, offset = 0 }) {
	const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
	const where = sql`
		l.status = 'live'
		${q ? sql`and (l.title ilike ${like} or l.description ilike ${like})` : sql``}
		${access ? sql`and l.access = ${access}` : sql``}
	`;
	const take = Math.min(PAGE_MAX, limit);
	const order = sort === 'new' ? sql`l.published_at desc, l.id` : sql`(l.like_count * 3 + l.download_count) desc, l.published_at desc, l.id`;
	const [rows, counts] = await Promise.all([
		sql`
			select ${FIELDS} from ${FROM}
			where ${where} ${category ? sql`and l.category = ${category}` : sql``}
			order by ${order} limit ${take + 1} offset ${offset}
		`,
		sql`select l.category, count(*)::int as n from ${FROM} where ${where} group by l.category`,
	]);
	return {
		items: rows.slice(0, take).map(publicListing),
		next_offset: rows.length > take ? offset + take : null,
		categories: Object.fromEntries(LISTING_CATEGORIES.map((c) => [c, counts.find((r) => r.category === c)?.n || 0])),
	};
}

export async function listMine(userId) {
	const [selling, bought] = await Promise.all([
		sql`select ${FIELDS} from ${FROM} where l.owner_id = ${userId} and l.status <> 'removed' order by l.created_at desc limit 200`,
		sql`
			select ${FIELDS} from ${FROM}
			where l.status <> 'blocked' and exists (
				select 1 from asset_purchases p
				where p.item_type = 'model' and p.item_id = l.id and p.buyer_user_id = ${userId} and p.status = 'confirmed'
			)
			order by l.created_at desc limit 200
		`,
	]);
	return { listings: selling.map(ownerListing), purchases: bought.map(publicListing) };
}

export async function hasBought(listingId, userId) {
	if (!userId) return false;
	const [row] = await sql`
		select 1 as ok from asset_purchases
		where item_type = 'model' and item_id = ${listingId} and buyer_user_id = ${userId} and status = 'confirmed' limit 1
	`;
	return Boolean(row);
}

/** Whether this person may have the original file. */
export async function mayDownload(row, userId) {
	if (!row?.original_key || row.status === 'blocked') return false;
	if (userId && row.owner_id === userId) return true;
	if (row.status === 'live' && row.access === 'free') return true;
	return hasBought(row.id, userId);
}

/** Whether this person may open the listing's page at all. */
export async function maySee(row, userId) {
	if (!row) return false;
	if (row.status === 'live') return true;
	if (userId && row.owner_id === userId) return true;
	return row.status !== 'blocked' && hasBought(row.id, userId);
}

// ── Preview links ───────────────────────────────────────────────────────────
//
// Short-lived so a preview cannot be hot-linked or shared as a file address.
// This is a speed bump, not the protection: that is the preview being rough.

const mac = (text) => createHmac('sha256', env.JWT_SECRET).update(text).digest('base64url');
const sign = (id, exp) => mac(`model-preview:v1:${id}:${exp}`);

function macMatches(want, given) {
	const [a, b] = [Buffer.from(want), Buffer.from(given || '')];
	return a.length === b.length && timingSafeEqual(a, b);
}

export function previewUrl(id, now = Date.now()) {
	const exp = Math.floor(now / 1000) + PREVIEW_TTL_S;
	return `/api/model-listings/${id}/preview?t=${exp}.${sign(id, exp)}`;
}

export function previewTokenValid(id, token, now = Date.now()) {
	const [exp, given] = String(token || '').split('.');
	return /^\d{10}$/.test(exp || '') && Number(exp) * 1000 >= now && macMatches(sign(id, exp), given);
}

const PLATE_TTL_S = 3600;
const PLATE_KEY_RE = /^print\/job\/([0-9a-f]{32})\/(plate-\d{1,3}\.(?:stl|3mf))$/;

/**
 * A link to a plate in the private bucket. A slicer names the download after the
 * end of the path and takes no query string, so the pass sits inside the path.
 */
export function plateUrl(key, now = Date.now()) {
	const [, job, file] = PLATE_KEY_RE.exec(key);
	const exp = Math.floor(now / 1000) + PLATE_TTL_S;
	return `${env.APP_ORIGIN}/api/model-listings/plates/${job}-${exp}-${mac(`model-plate:v1:${job}:${file}:${exp}`)}/${file}`;
}

/** The private key a plate link opens, or null when it is wrong or too old. */
export function plateKey(token, file, now = Date.now()) {
	const [, job, exp, given] = /^([0-9a-f]{32})-(\d{10})-([\w-]+)$/.exec(token || '') || [];
	const key = `print/job/${job}/${file}`;
	if (!job || !PLATE_KEY_RE.test(key) || Number(exp) * 1000 < now) return null;
	return macMatches(mac(`model-plate:v1:${job}:${file}:${exp}`), given) ? key : null;
}

// ── Writes ──────────────────────────────────────────────────────────────────

const priceQuery = (id, ownerId, amount) =>
	amount === null
		? sql`update asset_prices set is_active = false, updated_at = now() where item_type = 'model' and item_id = ${id}`
		: sql`
			insert into asset_prices (item_type, item_id, owner_user_id, amount, currency_mint, chain, mint_decimals, is_active)
			values ('model', ${id}, ${ownerId}, ${amount}, ${SOLANA_USDC_MINT}, 'solana', 6, true)
			on conflict (item_type, item_id) do update
			set amount = excluded.amount, currency_mint = excluded.currency_mint, chain = 'solana', mint_decimals = 6,
			    is_active = true, updated_at = now()
		`;

export async function createListing(ownerId, fields, store = privateStore) {
	const id = randomUUID();
	const uploadKey = `uploads/${id}/${randomUUID()}.glb`;
	const uploadUrl = await store.presignPrivateUpload(uploadKey, 'model/gltf-binary');
	await sql.transaction([
		sql`
			insert into model_listings (id, owner_id, title, description, category, access, license, upload_key)
			values (${id}, ${ownerId}, ${fields.title}, ${fields.description}, ${fields.category}, ${fields.access}, ${fields.license}, ${uploadKey})
		`,
		priceQuery(id, ownerId, fields.price),
	]);
	return { id, uploadUrl };
}

const REFUSED = 'This model cannot be listed on three.ws.';

function refuseByRules(fields, longestMm = 0) {
	const { decision } = screenDeterministic({
		subject: gateSubject({ modelTitle: `${fields.title}\n${fields.description}` }),
		analysis: { bbox_mm: { x: longestMm, y: 0, z: 0 } },
	});
	return decision?.verdict === 'refuse' ? decision.message : null;
}

export async function updateListing(row, fields, { screen = screenText } = {}) {
	const reworded = fields.title !== row.title || fields.description !== row.description;
	if (reworded && row.status === 'live') {
		const refusal = refuseByRules(fields);
		if (refusal) throw new ListingError(451, 'refused', refusal);
		const verdict = await screen(`${fields.title}\n${fields.description}`);
		if (verdict.flagged) throw new ListingError(451, 'refused', 'That wording is not allowed. Change it and save again.');
		if (!verdict.checked) throw new ListingError(503, 'check_unavailable', 'The wording check is not answering. Your listing is unchanged. Try again in a few minutes.');
	}
	await sql.transaction([
		sql`
			update model_listings
			set title = ${fields.title}, description = ${fields.description}, category = ${fields.category},
			    access = ${fields.access}, license = ${fields.license}, updated_at = now()
			where id = ${row.id}
		`,
		priceQuery(row.id, row.owner_id, fields.price),
	]);
}

/** Take a listing down. The files stay only if someone paid, or is paying, for them. */
export async function removeListing(row, store = privateStore) {
	if (row.status === 'blocked') throw new ListingError(409, 'blocked', 'A refused model stays on record and cannot be deleted here.');
	const [paid] = await sql`
		select 1 as ok from asset_purchases
		where item_type = 'model' and item_id = ${row.id}
		  and (status in ('confirmed', 'tipped') or (status = 'pending' and expires_at > now() - interval '1 day'))
		limit 1
	`;
	const off = sql`update asset_prices set is_active = false, updated_at = now() where item_type = 'model' and item_id = ${row.id}`;
	if (paid) {
		await sql.transaction([sql`update model_listings set status = 'removed', updated_at = now() where id = ${row.id}`, off]);
		return;
	}
	await sql.transaction([sql`delete from model_listings where id = ${row.id}`, off]);
	const keys = [row.upload_key, row.original_key, row.preview_key, row.thumb_key].filter(Boolean);
	const gone = await Promise.allSettled(keys.map((key) => store.deletePrivate(key)));
	for (const [i, r] of gone.entries()) if (r.status === 'rejected') console.error('[model-listings] file left behind:', keys[i], r.reason?.message);
}

export async function setLike(id, userId, liked) {
	const change = liked
		? sql`insert into model_listing_likes (listing_id, user_id) values (${id}, ${userId}) on conflict do nothing`
		: sql`delete from model_listing_likes where listing_id = ${id} and user_id = ${userId}`;
	const [, [row]] = await sql.transaction([
		change,
		sql`
			update model_listings set like_count = (select count(*) from model_listing_likes where listing_id = ${id})
			where id = ${id} returning like_count
		`,
	]);
	return row.like_count;
}

export async function hasLiked(id, userId) {
	if (!userId) return false;
	const [row] = await sql`select 1 as ok from model_listing_likes where listing_id = ${id} and user_id = ${userId}`;
	return Boolean(row);
}

export async function downloadLink(row, { store = privateStore, count = true } = {}) {
	const url = await store.presignPrivateDownload(row.original_key, { filename: `${row.title}.glb` });
	if (count) await sql`update model_listings set download_count = download_count + 1 where id = ${row.id}`;
	return url;
}

// ── Publishing ──────────────────────────────────────────────────────────────

/** Render from the uploaded file itself, so a seller cannot show a different picture. */
async function renderShots(bytes) {
	const { default: sharp } = await import('sharp');
	const shots = [];
	for (const yaw of [26, 206]) {
		const png = await renderGlbToPng({ glbBytes: bytes, width: THUMB_PX, height: THUMB_PX, background: '#e9e9ec', pose: 'bind', yaw, maxBytes: MAX_LISTING_BYTES });
		shots.push(await sharp(png).webp({ quality: 82 }).toBuffer());
	}
	return shots;
}

async function screenListing(fields, shots) {
	const [wording, ...images] = await Promise.all([
		screenText(`${fields.title}\n${fields.description}`),
		...shots.map((shot) => screenImageData(shot.toString('base64'), 'image/webp')),
	]);
	return combineSignals({ text: wording, image: images[0], sources: images.slice(1) });
}

async function measure(bytes) {
	const mesh = await loadMesh(bytes, { maxBytes: MAX_LISTING_BYTES, maxTriangles: MAX_FACES, color: false });
	const box = boundsOf(mesh.positions);
	const size = box.size.map((n) => Math.round(n * 10_000) / 10);
	let score = null;
	if (mesh.indices.length / 3 <= MAX_ANALYZED_FACES) {
		try {
			score = Math.round((await analyzeMesh(mesh)).score);
		} catch (err) {
			console.warn('[model-listings] no printability score:', err?.message);
		}
	}
	return { size, score };
}

/**
 * Check an uploaded file and put the listing live.
 *
 * The bytes are copied to a new key before anything trusts them: the upload link
 * stays valid for minutes, so the object behind it could still be swapped.
 * A check that cannot answer holds the listing; it never lets it through.
 */
export async function publishListing(row, deps = {}) {
	const { store = privateStore, render = renderShots, screen = screenListing, alert = sendOpsAlert } = deps;
	const [claimed] = await sql`
		update model_listings set status = 'processing', status_note = null, updated_at = now()
		where id = ${row.id}
		  and (status in ('draft', 'held') or (status = 'processing' and updated_at < now() - interval '10 minutes'))
		returning id
	`;
	if (!claimed) throw new ListingError(409, 'not_publishable', 'This model is already published or is being checked.');

	const back = async (note) =>
		sql`update model_listings set status = 'draft', status_note = ${note}, updated_at = now() where id = ${row.id} and status = 'processing'`;
	try {
		const source = row.original_key || row.upload_key;
		const bytesUp = await store.privateSize(source);
		if (!bytesUp) throw new ListingError(409, 'file_missing', 'The file did not finish uploading. Upload it again.');
		if (bytesUp > MAX_LISTING_BYTES) throw new ListingError(413, 'too_large', `Models can be up to ${MAX_LISTING_BYTES / 1048576} MB.`);
		const bytes = await store.getPrivate(source);

		const { size, score } = await measure(bytes);
		const refusal = refuseByRules(row, Math.max(...size));
		if (refusal) {
			await sql`update model_listings set status = 'blocked', status_note = ${refusal}, updated_at = now() where id = ${row.id}`;
			throw new ListingError(451, 'refused', refusal);
		}
		const preview = await makePreview(bytes);
		const shots = await render(bytes);

		const sha = createHash('sha256').update(bytes).digest('hex');
		const base = `listings/${row.id}/${sha}`;
		const keys = { original: `${base}/original.glb`, preview: `${base}/preview.glb`, thumb: `${base}/thumb.webp` };
		await Promise.all([
			store.putPrivate(keys.original, bytes, 'model/gltf-binary'),
			store.putPrivate(keys.preview, preview.glb, 'model/gltf-binary'),
			store.putPrivate(keys.thumb, shots[0], 'image/webp'),
		]);

		const safety = await screen(row, shots);
		const status = { clear: 'live', blocked: 'blocked' }[safety.verdict] || 'held';
		const note = {
			live: null,
			blocked: REFUSED,
			held: 'The safety check is not answering, so this is not public yet. Try publishing again later.',
		}[status];
		await sql`
			update model_listings
			set status = ${status}, status_note = ${note}, upload_key = null,
			    original_key = ${keys.original}, original_bytes = ${bytes.length}, original_sha256 = ${sha},
			    preview_key = ${keys.preview}, thumb_key = ${keys.thumb},
			    faces = ${preview.faces}, preview_faces = ${preview.previewFaces},
			    size_mm = ${JSON.stringify(size)}::jsonb, print_score = ${score},
			    safety = ${JSON.stringify(safety)}::jsonb,
			    published_at = ${status === 'live' ? sql`coalesce(published_at, now())` : sql`published_at`},
			    updated_at = now()
			where id = ${row.id}
		`;
		if (row.upload_key) await store.deletePrivate(row.upload_key).catch((err) => console.error('[model-listings] upload left behind:', row.upload_key, err?.message));
		if (safety.csam) {
			await alert('Model listing refused: possible child abuse material', `Listing ${row.id}. The files are kept, private, for review. Do not delete them.`, {
				signature: `model-listing-csam:${row.id}`,
				severity: 'critical',
			}).catch((err) => console.error('[model-listings] alert failed:', err?.message));
		}
		return { status, note };
	} catch (err) {
		await back(err instanceof ListingError ? err.message : 'Something went wrong while checking the file. Try publishing again.');
		if (err?.name === 'MeshIoError' || err?.code === 'invalid_model') throw new ListingError(422, err.code, err.message);
		throw err;
	}
}
