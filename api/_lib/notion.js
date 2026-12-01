// Notion: write every finished Forge model into a database in the owner's
// Notion workspace.
//
// three.ws is a public Notion connection (OAuth, "Any workspace"). A signed-in
// account connects a workspace and picks a page during Notion's consent step;
// three.ws creates a "three.ws models" database under that page and adds one
// row per finished model: the prompt as the title, the preview image, the GLB,
// the viewer link, tier, category, visibility, size and date. New models land
// within a couple of minutes (api/cron/notion-sync.js), and "Sync now" in
// settings runs the same sweep on demand.
//
// Tokens are sealed with the secret box. The OAuth state names the installing
// account and carries a nonce also set in a short-lived HttpOnly cookie, so the
// callback is only honoured in the browser that started the connect.
//
//   notionConfigured        whether Connect to Notion can work (client id + secret)
//   notionAuthorizeUrl      the consent URL, with a signed state
//   exchangeNotionCode      code -> tokens + workspace
//   saveNotionConnection    upsert the connection row, tokens sealed, backfill bounded
//   syncNotionConnection    ensure the database exists, then push pending models
//   dueNotionConnections    the connections a sweep should visit
//   disconnectNotion        revoke at Notion, erase the tokens, keep the history

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from './db.js';
import { encryptSecret, decryptSecret } from './secret-box.js';
import { cacheSetIfAbsent, cacheDel } from './cache.js';
import { normalizeStoredUrl } from './r2.js';
import { appOrigin } from './gateway/format.js';

export const NOTION_API = 'https://api.notion.com/v1';
export const NOTION_VERSION = '2026-03-11';
export const NOTION_AUTHORIZE_URL = `${NOTION_API}/oauth/authorize`;
export const INSTALL_COOKIE = 'tws_notion_install';
export const DATABASE_TITLE = 'three.ws models';
export const BACKFILL_LIMIT = 50;
export const PAGES_PER_RUN = 25;

const STATE_TTL_S = 15 * 60;
const HTTP_TIMEOUT_MS = 15_000;
const MAX_RETRY_WAIT_MS = 10_000;
const NEEDS_PAGE_RETRY_MS = 10 * 60_000;
const ERROR_RETRY_MS = 5 * 60_000;
const SYNC_LOCK_S = 120;
const TEXT_MAX = 2000;
const UA = 'three.ws-notion (+https://three.ws/notion)';

export const MODEL_CATEGORIES = ['avatar', 'accessory', 'item', 'scene', 'creature', 'vehicle', 'other'];
const CATEGORY_COLORS = { avatar: 'purple', accessory: 'pink', item: 'blue', scene: 'green', creature: 'orange', vehicle: 'yellow', other: 'gray' };
const VISIBILITY_COLORS = { public: 'green', unlisted: 'blue', private: 'gray' };

export class NotionError extends Error {
	constructor(message, { code = 'notion_error', status = 0, retryAfterMs = null } = {}) {
		super(message);
		this.code = code;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

export function notionConfigured(env = process.env) {
	return Boolean(env.NOTION_CLIENT_ID && env.NOTION_CLIENT_SECRET);
}

export function notionRedirectUri() {
	return `${appOrigin()}/api/notion/oauth`;
}

// ---------------------------------------------------------------------------
// OAuth state

export function newInstallNonce() {
	return randomBytes(18).toString('base64url');
}

function mac(env, body) {
	return createHmac('sha256', `three-ws-notion-install:${env.NOTION_CLIENT_SECRET}`).update(body).digest('base64url');
}

/** A signed, expiring OAuth state naming the connecting account and the browser nonce. */
export function signInstallState({ userId, nonce }, { env = process.env, now = Date.now() } = {}) {
	const body = `${userId}.${nonce}.${Math.floor(now / 1000)}`;
	return `${body}.${mac(env, body)}`;
}

/** `{ userId, nonce }` for a genuine, unexpired state, else null. */
export function verifyInstallState(state, { env = process.env, now = Date.now() } = {}) {
	const m = /^([0-9a-f-]{36})\.([\w-]{16,64})\.(\d{1,12})\.([\w-]{43})$/i.exec(String(state || ''));
	if (!m || !env.NOTION_CLIENT_SECRET) return null;
	const a = Buffer.from(m[4]);
	const b = Buffer.from(mac(env, `${m[1]}.${m[2]}.${m[3]}`));
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
	const age = now / 1000 - Number(m[3]);
	if (age > STATE_TTL_S || age < -60) return null;
	return { userId: m[1], nonce: m[2] };
}

export function installNonceMatches(verified, cookieNonce) {
	if (!verified || !cookieNonce) return false;
	const a = Buffer.from(String(cookieNonce));
	const b = Buffer.from(verified.nonce);
	return a.length === b.length && timingSafeEqual(a, b);
}

export function installCookie(nonce, { clear = false } = {}) {
	return `${INSTALL_COOKIE}=${clear ? '' : nonce}; Path=/api/notion; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : STATE_TTL_S}`;
}

export function notionAuthorizeUrl({ userId, nonce }, env = process.env) {
	const q = new URLSearchParams({
		client_id: env.NOTION_CLIENT_ID,
		redirect_uri: notionRedirectUri(),
		response_type: 'code',
		owner: 'user',
		state: signInstallState({ userId, nonce }, { env }),
	});
	return `${NOTION_AUTHORIZE_URL}?${q.toString()}`;
}

// ---------------------------------------------------------------------------
// HTTP

const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Retry-After (integer seconds per Notion's docs, or an HTTP date) in ms. */
export function parseRetryAfter(header, now = Date.now()) {
	if (header == null || header === '') return null;
	const n = Number(header);
	if (Number.isFinite(n) && n >= 0) return Math.round(n * 1000);
	const at = Date.parse(header);
	return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

async function readError(res) {
	const body = await res.json().catch(() => ({}));
	return new NotionError(body.message || `Notion answered HTTP ${res.status}`, {
		code: body.code || body.error || `http_${res.status}`,
		status: res.status,
		retryAfterMs: parseRetryAfter(res.headers?.get?.('retry-after')),
	});
}

/**
 * One Notion REST call with the connection's bearer token. Retries 429/5xx
 * that ask for a short wait; resolves to the JSON body, throws NotionError
 * with Notion's error code (`unauthorized`, `object_not_found`,
 * `validation_error`, `rate_limited`, ...) or `network`.
 */
export async function notionRequest(token, method, path, body, { fetchImpl = fetch, sleep = realSleep, maxAttempts = 3 } = {}) {
	for (let attempt = 1; ; attempt++) {
		let res;
		try {
			res = await fetchImpl(`${NOTION_API}${path}`, {
				method,
				headers: {
					authorization: `Bearer ${token}`,
					'notion-version': NOTION_VERSION,
					'content-type': 'application/json',
					'user-agent': UA,
				},
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
			});
		} catch (err) {
			if (attempt < maxAttempts) { await sleep(500 * attempt); continue; }
			throw new NotionError(`Notion could not be reached: ${err?.message || err}`, { code: 'network' });
		}
		if (res.ok) return res.json().catch(() => ({}));
		const err = await readError(res);
		const wait = err.retryAfterMs ?? 1000 * attempt;
		if (RETRYABLE.has(res.status) && attempt < maxAttempts && wait <= MAX_RETRY_WAIT_MS) {
			await sleep(wait);
			continue;
		}
		throw err;
	}
}

function basicAuth(env) {
	return `Basic ${Buffer.from(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`).toString('base64')}`;
}

async function oauthPost(path, payload, { env = process.env, fetchImpl = fetch } = {}) {
	let res;
	try {
		res = await fetchImpl(`${NOTION_API}${path}`, {
			method: 'POST',
			headers: {
				authorization: basicAuth(env),
				'notion-version': NOTION_VERSION,
				'content-type': 'application/json',
				'user-agent': UA,
			},
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
		});
	} catch (err) {
		throw new NotionError(`Notion could not be reached: ${err?.message || err}`, { code: 'network' });
	}
	if (!res.ok) throw await readError(res);
	return res.json().catch(() => ({}));
}

function iconUrl(icon) {
	const v = String(icon || '');
	return /^https:\/\//.test(v) ? v.slice(0, 1000) : null;
}

/** Exchange the consent code for the connection's tokens and the workspace it belongs to. */
export async function exchangeNotionCode(code, opts = {}) {
	const j = await oauthPost('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: notionRedirectUri() }, opts);
	if (!j.access_token || !j.bot_id || !j.workspace_id) throw new NotionError('Notion returned no token for this workspace', { code: 'oauth_failed' });
	return {
		botId: j.bot_id,
		workspaceId: j.workspace_id,
		workspaceName: j.workspace_name || null,
		workspaceIcon: iconUrl(j.workspace_icon),
		accessToken: j.access_token,
		refreshToken: j.refresh_token || null,
		duplicatedTemplateId: j.duplicated_template_id || null,
	};
}

export async function refreshNotionToken(refreshToken, opts = {}) {
	const j = await oauthPost('/oauth/token', { grant_type: 'refresh_token', refresh_token: refreshToken }, opts);
	if (!j.access_token) throw new NotionError('Notion returned no token on refresh', { code: 'invalid_grant' });
	return { accessToken: j.access_token, refreshToken: j.refresh_token || refreshToken };
}

export async function revokeNotionToken(token, opts = {}) {
	await oauthPost('/oauth/revoke', { token }, opts);
}

// ---------------------------------------------------------------------------
// Connections

/** The backfill floor: the creation time of the account's Nth newest eligible model, or null for all. */
async function backfillFloor(userId, includePrivate = false) {
	const rows = await sql`
		select created_at from forge_creations
		where user_id = ${userId} and status = 'done' and glb_url is not null and superseded_by is null
		  and coalesce(internal, false) = false
		  and (${includePrivate} or coalesce(visibility, 'public') <> 'private')
		order by created_at desc
		offset ${BACKFILL_LIMIT - 1} limit 1`;
	return rows[0]?.created_at || null;
}

export async function saveNotionConnection({ userId, botId, workspaceId, workspaceName, workspaceIcon, accessToken, refreshToken, duplicatedTemplateId }) {
	const sealedAccess = await encryptSecret(accessToken);
	const sealedRefresh = refreshToken ? await encryptSecret(refreshToken) : null;
	const floor = await backfillFloor(userId);
	const [row] = await sql`
		insert into notion_connections (bot_id, user_id, workspace_id, workspace_name, workspace_icon, access_token, refresh_token,
			duplicated_template_id, sync_from, status)
		values (${botId}, ${userId}, ${workspaceId}, ${workspaceName}, ${workspaceIcon}, ${sealedAccess}, ${sealedRefresh},
			${duplicatedTemplateId}, ${floor}, 'needs_page')
		on conflict (bot_id) do update set
			user_id = excluded.user_id,
			workspace_id = excluded.workspace_id,
			workspace_name = excluded.workspace_name,
			workspace_icon = excluded.workspace_icon,
			access_token = excluded.access_token,
			refresh_token = excluded.refresh_token,
			duplicated_template_id = coalesce(excluded.duplicated_template_id, notion_connections.duplicated_template_id),
			status = case when notion_connections.data_source_id is null then 'needs_page' else 'ready' end,
			sync_from = case when notion_connections.user_id = excluded.user_id then notion_connections.sync_from else excluded.sync_from end,
			last_error = null,
			next_attempt_at = null,
			revoked_at = null,
			updated_at = now()
		returning bot_id, workspace_id, workspace_name, workspace_icon, database_id, database_url, status, last_error,
		include_private, synced_count, last_synced_at, created_at, updated_at, revoked_at`;
	return row;
}

export async function listNotionConnections(userId) {
	return sql`select bot_id, workspace_id, workspace_name, workspace_icon, database_id, database_url, status, last_error,
		include_private, synced_count, last_synced_at, created_at, updated_at, revoked_at from notion_connections where user_id = ${userId} order by revoked_at is not null, created_at desc`;
}

export async function getNotionConnection(userId, botId) {
	const [row] = await sql`select bot_id, workspace_id, workspace_name, workspace_icon, database_id, database_url, status, last_error,
		include_private, synced_count, last_synced_at, created_at, updated_at, revoked_at from notion_connections where user_id = ${userId} and bot_id = ${botId}`;
	return row || null;
}

export async function setNotionIncludePrivate(userId, botId, includePrivate) {
	const [row] = await sql`
		update notion_connections set include_private = ${Boolean(includePrivate)}, next_attempt_at = null, updated_at = now()
		where user_id = ${userId} and bot_id = ${botId} and revoked_at is null
		returning bot_id, workspace_id, workspace_name, workspace_icon, database_id, database_url, status, last_error,
		include_private, synced_count, last_synced_at, created_at, updated_at, revoked_at`;
	return row || null;
}

/** Notion rejected the token or the owner disconnected: erase the tokens, keep the row and its history. */
async function markRevoked(botId, reason) {
	await sql`
		update notion_connections
		set revoked_at = coalesce(revoked_at, now()), status = 'revoked', access_token = '', refresh_token = null,
			last_error = ${reason}, next_attempt_at = null, updated_at = now()
		where bot_id = ${botId}`;
}

/** Revoke the token at Notion (best effort: it may already be gone) and erase it here. */
export async function disconnectNotion(userId, botId, opts = {}) {
	const [row] = await sql`select access_token from notion_connections where user_id = ${userId} and bot_id = ${botId} and revoked_at is null`;
	if (!row) return false;
	try {
		const token = await decryptSecret(row.access_token);
		await revokeNotionToken(token, opts);
	} catch (err) {
		console.warn('[notion] revoke at Notion failed; erasing the token here anyway', err?.code || err?.message);
	}
	await markRevoked(botId, 'Disconnected by the owner.');
	return true;
}

// ---------------------------------------------------------------------------
// Database

export function databaseSchema() {
	return {
		Name: { title: {} },
		Viewer: { url: {} },
		GLB: { url: {} },
		Preview: { files: {} },
		Category: { select: { options: MODEL_CATEGORIES.map((name) => ({ name, color: CATEGORY_COLORS[name] })) } },
		Tier: { select: { options: [] } },
		Visibility: { select: { options: Object.entries(VISIBILITY_COLORS).map(([name, color]) => ({ name, color })) } },
		'Size (KB)': { number: { format: 'number' } },
		Created: { date: {} },
		'Model ID': { rich_text: {} },
	};
}

function text(content) {
	return [{ type: 'text', text: { content: String(content).slice(0, TEXT_MAX) } }];
}

/**
 * The page a connection's database lives under: the template page Notion
 * duplicated during consent, else the best page the owner shared (a top-level
 * page first, then the most recently edited one).
 */
export function pickParentPage(results) {
	const pages = (results || []).filter((p) => p && p.object === 'page' && !p.in_trash && !p.archived && !p.is_archived);
	return (pages.find((p) => p.parent?.type === 'workspace') || pages.find((p) => p.parent?.type === 'page_id') || pages[0] || null)?.id || null;
}

async function findParentPage(token, conn, opts) {
	if (conn.duplicated_template_id) return conn.duplicated_template_id;
	if (conn.parent_page_id) return conn.parent_page_id;
	const found = await notionRequest(token, 'POST', '/search', {
		filter: { property: 'object', value: 'page' },
		sort: { timestamp: 'last_edited_time', direction: 'descending' },
		page_size: 50,
	}, opts);
	return pickParentPage(found.results);
}

/** Create the models database under the chosen page; returns its ids and URL. */
export async function createModelsDatabase(token, parentPageId, opts = {}) {
	const db = await notionRequest(token, 'POST', '/databases', {
		parent: { type: 'page_id', page_id: parentPageId },
		title: text(DATABASE_TITLE),
		description: text('Every finished 3D model from Forge by three.ws, added automatically. Open a row for the preview, the 3D viewer and the GLB.'),
		icon: { type: 'external', external: { url: `${appOrigin()}/apple-touch-icon.png` } },
		initial_data_source: { properties: databaseSchema() },
	}, opts);
	let dataSourceId = db.data_sources?.[0]?.id || null;
	if (!dataSourceId && db.id) {
		const again = await notionRequest(token, 'GET', `/databases/${db.id}`, undefined, opts);
		dataSourceId = again.data_sources?.[0]?.id || null;
	}
	if (!db.id || !dataSourceId) throw new NotionError('Notion created the database without a data source', { code: 'no_data_source' });
	return { databaseId: db.id, dataSourceId, databaseUrl: db.url || null };
}

// ---------------------------------------------------------------------------
// Rows

function absoluteHttps(url, origin) {
	const v = normalizeStoredUrl(url);
	if (!v) return null;
	try {
		const u = new URL(v, origin);
		return u.protocol === 'https:' && u.href.length <= TEXT_MAX ? u.href : null;
	} catch {
		return null;
	}
}

/** The Notion page (properties, cover, body) for one finished creation. */
export function pageForCreation(c, { dataSourceId, origin = appOrigin() } = {}) {
	const viewer = `${origin}/m/${c.id}`;
	const glb = absoluteHttps(c.glb_url, origin);
	const preview = absoluteHttps(c.preview_image_url, origin);
	const prompt = String(c.prompt || '').trim() || '3D model';
	const category = MODEL_CATEGORIES.includes(c.model_category) ? c.model_category : null;
	const visibility = Object.hasOwn(VISIBILITY_COLORS, c.visibility || '') ? c.visibility : 'public';
	const tier = String(c.tier || '').replace(/,/g, ' ').trim().slice(0, 100) || null;
	const created = c.created_at instanceof Date ? c.created_at.toISOString() : new Date(c.created_at).toISOString();

	const properties = {
		Name: { title: text(prompt) },
		Viewer: { url: viewer },
		GLB: { url: glb },
		Preview: { files: preview ? [{ name: 'preview', type: 'external', external: { url: preview } }] : [] },
		Category: { select: category ? { name: category } : null },
		Tier: { select: tier ? { name: tier } : null },
		Visibility: { select: { name: visibility } },
		'Size (KB)': { number: Number.isFinite(Number(c.size_bytes)) && c.size_bytes ? Math.round(Number(c.size_bytes) / 1024) : null },
		Created: { date: { start: created } },
		'Model ID': { rich_text: text(c.id) },
	};

	const children = [];
	if (preview) children.push({ object: 'block', type: 'image', image: { type: 'external', external: { url: preview } } });
	children.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: text(`Made in Forge by three.ws from the prompt: ${prompt}`) } });
	children.push({ object: 'block', type: 'bookmark', bookmark: { url: viewer } });
	if (glb) {
		children.push({
			object: 'block',
			type: 'paragraph',
			paragraph: { rich_text: [{ type: 'text', text: { content: 'Download the GLB', link: { url: glb } } }] },
		});
	}

	return {
		parent: { type: 'data_source_id', data_source_id: dataSourceId },
		properties,
		...(preview ? { cover: { type: 'external', external: { url: preview } } } : {}),
		children,
	};
}

async function pendingCreations(conn, limit) {
	return sql`
		select f.id, f.prompt, f.preview_image_url, f.glb_url, f.size_bytes, f.tier, f.model_category, f.visibility, f.created_at
		from forge_creations f
		where f.user_id = ${conn.user_id} and f.status = 'done' and f.glb_url is not null and f.superseded_by is null
		  and coalesce(f.internal, false) = false
		  and (${conn.include_private} or coalesce(f.visibility, 'public') <> 'private')
		  and f.created_at >= coalesce(${conn.sync_from}::timestamptz, '-infinity'::timestamptz)
		  and not exists (select 1 from notion_synced_creations s where s.bot_id = ${conn.bot_id} and s.creation_id = f.id)
		order by f.created_at asc
		limit ${limit}`;
}

/**
 * Connections a sweep should visit: not revoked, not backing off, and either
 * still without a database or holding at least one model Notion does not have.
 */
export async function dueNotionConnections(limit = 100) {
	const rows = await sql`
		select c.bot_id from notion_connections c
		join users u on u.id = c.user_id and u.deleted_at is null
		where c.revoked_at is null and (c.next_attempt_at is null or c.next_attempt_at <= now())
		  and (c.data_source_id is null or exists (
			select 1 from forge_creations f
			where f.user_id = c.user_id and f.status = 'done' and f.glb_url is not null and f.superseded_by is null
			  and coalesce(f.internal, false) = false
			  and (c.include_private or coalesce(f.visibility, 'public') <> 'private')
			  and f.created_at >= coalesce(c.sync_from, '-infinity'::timestamptz)
			  and not exists (select 1 from notion_synced_creations s where s.bot_id = c.bot_id and s.creation_id = f.id)
		  ))
		order by c.last_synced_at nulls first
		limit ${limit}`;
	return rows.map((r) => r.bot_id);
}

// ---------------------------------------------------------------------------
// Sync

// A deleted account stops syncing at once; its rows go with the purge (user_id cascades).
async function loadConnection(botId) {
	const [row] = await sql`
		select c.* from notion_connections c
		join users u on u.id = c.user_id and u.deleted_at is null
		where c.bot_id = ${botId} and c.revoked_at is null`;
	return row || null;
}

async function backOff(botId, ms, lastError) {
	await sql`
		update notion_connections set next_attempt_at = now() + make_interval(secs => ${Math.ceil(ms / 1000)}),
			last_error = ${lastError}, updated_at = now()
		where bot_id = ${botId}`;
}

/**
 * Run `fn(token)`; when Notion rejects the token, refresh once (rotating the
 * stored pair) and retry. A refresh Notion refuses means the workspace removed
 * the connection: the row is revoked and NotionError('revoked') thrown.
 */
async function withToken(conn, fn, opts) {
	let token = await decryptSecret(conn.access_token);
	try {
		return await fn(token);
	} catch (err) {
		if (err?.code !== 'unauthorized' && err?.status !== 401) throw err;
	}
	let refreshed = null;
	if (conn.refresh_token) {
		try {
			refreshed = await refreshNotionToken(await decryptSecret(conn.refresh_token), opts);
		} catch (err) {
			if (err?.code === 'network') throw err;
		}
	}
	if (!refreshed) {
		await markRevoked(conn.bot_id, 'Notion no longer accepts this connection. It was removed from the workspace; connect it again to resume.');
		throw new NotionError('connection revoked in Notion', { code: 'revoked', status: 401 });
	}
	await sql`
		update notion_connections set access_token = ${await encryptSecret(refreshed.accessToken)},
			refresh_token = ${await encryptSecret(refreshed.refreshToken)}, updated_at = now()
		where bot_id = ${conn.bot_id}`;
	token = refreshed.accessToken;
	try {
		return await fn(token);
	} catch (err) {
		if (err?.code === 'unauthorized' || err?.status === 401) {
			await markRevoked(conn.bot_id, 'Notion no longer accepts this connection. Connect it again to resume.');
			throw new NotionError('connection revoked in Notion', { code: 'revoked', status: 401 });
		}
		throw err;
	}
}

async function ensureDatabase(conn, token, opts) {
	if (conn.data_source_id) return true;
	if (conn.database_id) {
		const db = await notionRequest(token, 'GET', `/databases/${conn.database_id}`, undefined, opts);
		const dataSourceId = db.data_sources?.[0]?.id;
		if (dataSourceId && !db.in_trash) {
			await sql`update notion_connections set data_source_id = ${dataSourceId}, status = 'ready', updated_at = now() where bot_id = ${conn.bot_id}`;
			conn.data_source_id = dataSourceId;
			return true;
		}
	}
	const parent = await findParentPage(token, conn, opts);
	if (!parent) {
		await sql`
			update notion_connections set status = 'needs_page', database_id = null, data_source_id = null,
				last_error = 'No Notion page is shared with three.ws yet.',
				next_attempt_at = now() + make_interval(secs => ${NEEDS_PAGE_RETRY_MS / 1000}), updated_at = now()
			where bot_id = ${conn.bot_id}`;
		return false;
	}
	const { databaseId, dataSourceId, databaseUrl } = await createModelsDatabase(token, parent, opts);
	await sql`
		update notion_connections set parent_page_id = ${parent}, database_id = ${databaseId}, data_source_id = ${dataSourceId},
			database_url = ${databaseUrl}, status = 'ready', last_error = null, updated_at = now()
		where bot_id = ${conn.bot_id}`;
	Object.assign(conn, { parent_page_id: parent, database_id: databaseId, data_source_id: dataSourceId, database_url: databaseUrl, status: 'ready' });
	return true;
}

/** The database (or its parent page) is gone from Notion: forget it so the next run makes a new one. */
async function forgetDatabase(conn, { parentGone = false } = {}) {
	await sql`
		update notion_connections set database_id = null, data_source_id = null, database_url = null,
			parent_page_id = case when ${parentGone} then null else parent_page_id end,
			duplicated_template_id = case when ${parentGone} then null else duplicated_template_id end,
			status = 'needs_page', updated_at = now()
		where bot_id = ${conn.bot_id}`;
}

/**
 * Create one row. If Notion rejects the full page as invalid (most often a
 * preview URL it will not fetch), write it again without the image parts so
 * one odd model never blocks the models behind it; if even that is refused,
 * record it as skipped with the reason.
 */
async function createRow(token, c, dataSourceId, origin, opts) {
	const full = pageForCreation(c, { dataSourceId, origin });
	try {
		return await notionRequest(token, 'POST', '/pages', full, opts);
	} catch (err) {
		if (err?.code !== 'validation_error' || isGone(err)) throw err;
		console.warn('[notion] row rejected, retrying without images', c.id, err.message);
	}
	const plain = pageForCreation({ ...c, preview_image_url: null }, { dataSourceId, origin });
	try {
		return await notionRequest(token, 'POST', '/pages', plain, opts);
	} catch (err) {
		if (err?.code !== 'validation_error' || isGone(err)) throw err;
		console.warn('[notion] row rejected twice, skipping', c.id, err.message);
		return { id: `skipped:${String(err.message).slice(0, 200)}`, url: null };
	}
}

const isGone = (err) => err?.code === 'object_not_found' || err?.status === 404 || /archived|in trash|trashed/i.test(err?.message || '');

/**
 * Bring one connection up to date: make sure its database exists, then write
 * up to `limit` pending models as rows. Holds a per-connection lock so the
 * cron and "Sync now" never write the same model twice.
 *
 * @returns {Promise<{ status: string, synced: number, more: boolean, error?: string, skipped?: string }>}
 */
export async function syncNotionConnection(botId, { deadline = Date.now() + 60_000, limit = PAGES_PER_RUN, origin = appOrigin(), ...opts } = {}) {
	const lockKey = `notion:sync:${botId}`;
	if (!(await cacheSetIfAbsent(lockKey, '1', SYNC_LOCK_S))) return { status: 'busy', synced: 0, more: true, skipped: 'locked' };
	try {
		const conn = await loadConnection(botId);
		if (!conn) return { status: 'revoked', synced: 0, more: false, skipped: 'revoked' };
		let synced = 0;
		let more = false;
		try {
			await withToken(conn, async (token) => {
				let ready;
				try {
					ready = await ensureDatabase(conn, token, opts);
				} catch (err) {
					if (!isGone(err)) throw err;
					await forgetDatabase(conn, { parentGone: true });
					Object.assign(conn, { database_id: null, data_source_id: null, parent_page_id: null, duplicated_template_id: null });
					ready = await ensureDatabase(conn, token, opts);
				}
				if (!ready) return;
				const rows = await pendingCreations(conn, limit + 1);
				more = rows.length > limit;
				for (const c of rows.slice(0, limit)) {
					if (Date.now() > deadline) { more = true; break; }
					let page;
					try {
						page = await createRow(token, c, conn.data_source_id, origin, opts);
					} catch (err) {
						if (isGone(err)) {
							await forgetDatabase(conn);
							more = true;
							return;
						}
						throw err;
					}
					await sql`
						insert into notion_synced_creations (bot_id, creation_id, page_id, page_url)
						values (${conn.bot_id}, ${c.id}, ${page.id}, ${page.url || null})
						on conflict (bot_id, creation_id) do nothing`;
					if (page.url) synced++;
				}
			}, opts);
		} catch (err) {
			if (err?.code === 'revoked') return { status: 'revoked', synced, more: false, error: err.message };
			const wait = err?.code === 'rate_limited' ? Math.max(err.retryAfterMs || 0, 30_000) : ERROR_RETRY_MS;
			await sql`update notion_connections set synced_count = synced_count + ${synced}, last_synced_at = case when ${synced} > 0 then now() else last_synced_at end where bot_id = ${botId}`;
			await backOff(botId, wait, `Notion answered: ${String(err?.message || err).slice(0, 300)}`);
			console.warn('[notion] sync failed', botId, err?.code || err?.message);
			return { status: conn.status, synced, more: true, error: err?.message || String(err) };
		}
		const [after] = await sql`
			update notion_connections set synced_count = synced_count + ${synced},
				last_synced_at = case when ${synced} > 0 then now() else last_synced_at end,
				last_error = case when status = 'ready' then null else last_error end,
				next_attempt_at = case when status = 'ready' then null else next_attempt_at end,
				updated_at = now()
			where bot_id = ${botId}
			returning status`;
		return { status: after?.status || conn.status, synced, more };
	} finally {
		await cacheDel(lockKey).catch(() => {});
	}
}
