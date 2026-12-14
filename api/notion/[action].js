// Notion connection: the OAuth round trip and the settings API behind
// /settings/notion. Dispatches on ?action= (routes in vercel.json):
//
//   GET    /api/notion/connect      Start: a signed-in account goes to Notion's consent page
//                                  (state signed, nonce cookie set). Signed out: sign in first.
//   GET    /api/notion/oauth        Notion's redirect. With our state: exchange the code, store
//                                  the connection, create the database, land on /settings/notion.
//                                  Without one (started from Notion or its Marketplace): exchange
//                                  the code, hold it 15 minutes, and ask the account to confirm.
//   GET    /api/notion/status       { configured, connections, pending? } for the signed-in account.
//   POST   /api/notion/claim        { pending } attach a held Notion authorization to this account.
//   POST   /api/notion/sync         { bot_id } run the sync now (bounded; the cron does the rest).
//   PATCH  /api/notion/settings     { bot_id, include_private }
//   POST   /api/notion/disconnect   { bot_id } revoke at Notion, erase the tokens here.
//
// Library: api/_lib/notion.js. Docs: docs/notion.md.

import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getSessionUser } from '../_lib/auth.js';
import { requireCsrf } from '../_lib/csrf.js';
import { cors, method, wrap, error, json, redirect, readJson, rateLimited } from '../_lib/http.js';
import { limits } from '../_lib/rate-limit.js';
import { readCookie } from '../_lib/acquisition.js';
import { cacheGet, cacheSet, cacheDel } from '../_lib/cache.js';
import { encryptSecret, decryptSecret } from '../_lib/secret-box.js';
import {
	notionConfigured, notionAuthorizeUrl, newInstallNonce, installCookie, verifyInstallState, installNonceMatches,
	INSTALL_COOKIE, exchangeNotionCode, saveNotionConnection, listNotionConnections, getNotionConnection,
	setNotionIncludePrivate, disconnectNotion, syncNotionConnection,
} from '../_lib/notion.js';

const SETTINGS_PATH = '/settings/notion';
const PENDING_TTL_S = 15 * 60;
const SYNC_BUDGET_MS = 20_000;
const PENDING_ID = /^[\w-]{24,64}$/;
const BOT_ID = z.string().min(8).max(64).regex(/^[\w-]+$/);

const settingsUrl = (params) => `${SETTINGS_PATH}?${new URLSearchParams(params).toString()}`;
const pendingKey = (id) => `notion:pending:${id}`;

async function requireUser(req, res) {
	const user = await getSessionUser(req);
	if (!user) {
		error(res, 401, 'unauthorized', 'Sign in to manage your Notion connection.');
		return null;
	}
	return user;
}

function publicConnection(c) {
	return {
		bot_id: c.bot_id,
		workspace_id: c.workspace_id,
		workspace_name: c.workspace_name,
		workspace_icon: c.workspace_icon,
		database_url: c.database_url,
		status: c.revoked_at ? 'revoked' : c.status,
		last_error: c.last_error,
		include_private: c.include_private,
		synced_count: c.synced_count,
		last_synced_at: c.last_synced_at,
		created_at: c.created_at,
		revoked_at: c.revoked_at,
	};
}

async function connectStart(req, res) {
	const user = await getSessionUser(req);
	if (!user) return redirect(res, `/login?next=${encodeURIComponent('/api/notion/connect')}`);
	if (!notionConfigured()) return redirect(res, settingsUrl({ error: 'not_configured' }));
	const nonce = newInstallNonce();
	res.setHeader('set-cookie', installCookie(nonce));
	return redirect(res, notionAuthorizeUrl({ userId: user.id, nonce }));
}

/** Store the authorization and make the database right away, so the owner lands on a working connection. */
async function connectAndSync(userId, exchange) {
	const conn = await saveNotionConnection({ userId, ...exchange });
	const run = await syncNotionConnection(conn.bot_id, { deadline: Date.now() + SYNC_BUDGET_MS }).catch((err) => {
		console.warn('[notion] first sync failed', err?.code || err?.message);
		return null;
	});
	return { conn, run };
}

async function oauthCallback(req, res, q) {
	if (!notionConfigured()) return redirect(res, settingsUrl({ error: 'not_configured' }));
	const state = q.get('state');
	if (q.get('error')) {
		res.setHeader('set-cookie', installCookie('', { clear: true }));
		return redirect(res, settingsUrl({ error: 'cancelled' }));
	}
	const code = q.get('code');
	if (!code || code.length > 512) return redirect(res, settingsUrl({ error: 'failed' }));

	if (state) {
		const verified = verifyInstallState(state);
		if (!installNonceMatches(verified, readCookie(req.headers.cookie, INSTALL_COOKIE))) return redirect(res, settingsUrl({ error: 'expired' }));
		res.setHeader('set-cookie', installCookie('', { clear: true }));
		const session = await getSessionUser(req).catch(() => null);
		if (session && session.id !== verified.userId) return redirect(res, settingsUrl({ error: 'session_changed' }));
		let result;
		try {
			result = await connectAndSync(verified.userId, await exchangeNotionCode(code));
		} catch (err) {
			console.warn('[notion] oauth exchange failed', err?.code || err?.message);
			return redirect(res, settingsUrl({ error: 'failed' }));
		}
		return redirect(res, settingsUrl({ connected: result.conn.bot_id }));
	}

	// Started from Notion itself: there is no state naming a three.ws account,
	// so the authorization is held briefly and the account confirms it. Never
	// attached silently, or a forged link could pour someone's models into a
	// workspace they do not own.
	let exchange;
	try {
		exchange = await exchangeNotionCode(code);
	} catch (err) {
		console.warn('[notion] oauth exchange failed (no state)', err?.code || err?.message);
		return redirect(res, settingsUrl({ error: 'failed' }));
	}
	const id = randomBytes(24).toString('base64url');
	await cacheSet(pendingKey(id), await encryptSecret(JSON.stringify(exchange)), PENDING_TTL_S);
	const target = settingsUrl({ pending: id });
	const session = await getSessionUser(req).catch(() => null);
	return redirect(res, session ? target : `/login?next=${encodeURIComponent(target)}`);
}

async function readPending(id) {
	if (!PENDING_ID.test(String(id || ''))) return null;
	const sealed = await cacheGet(pendingKey(id));
	if (!sealed) return null;
	try {
		return JSON.parse(await decryptSecret(sealed));
	} catch {
		return null;
	}
}

async function status(req, res, q) {
	const user = await requireUser(req, res);
	if (!user) return;
	const body = {
		configured: notionConfigured(),
		connect_url: '/api/notion/connect',
		connections: (await listNotionConnections(user.id)).map(publicConnection),
	};
	if (q.get('pending')) {
		const p = await readPending(q.get('pending'));
		body.pending = p ? { workspace_name: p.workspaceName, workspace_icon: p.workspaceIcon } : { expired: true };
	}
	return json(res, 200, body, { 'cache-control': 'no-store' });
}

async function writeGate(req, res) {
	const user = await requireUser(req, res);
	if (!user) return null;
	if (!(await requireCsrf(req, res, user.id))) return null;
	const rl = await limits.notionWrite(user.id);
	if (!rl.success) {
		rateLimited(res, rl, 'Too many Notion changes in a short time. Wait a minute and try again.');
		return null;
	}
	return user;
}

async function claim(req, res) {
	const user = await writeGate(req, res);
	if (!user) return;
	const body = (await readJson(req)) || {};
	const exchange = await readPending(body.pending);
	if (!exchange) return error(res, 410, 'pending_expired', 'That Notion authorization expired. Choose Connect Notion to start again.');
	await cacheDel(pendingKey(body.pending));
	const { conn, run } = await connectAndSync(user.id, exchange);
	const fresh = await getNotionConnection(user.id, conn.bot_id);
	return json(res, 200, { connection: publicConnection(fresh || conn), run }, { 'cache-control': 'no-store' });
}

async function botIdFrom(req, res) {
	const body = (await readJson(req)) || {};
	const parsed = BOT_ID.safeParse(body.bot_id);
	if (!parsed.success) {
		error(res, 400, 'validation_error', 'bot_id is required');
		return null;
	}
	return { botId: parsed.data, body };
}

async function sync(req, res) {
	const user = await writeGate(req, res);
	if (!user) return;
	const parsed = await botIdFrom(req, res);
	if (!parsed) return;
	const conn = await getNotionConnection(user.id, parsed.botId);
	if (!conn || conn.revoked_at) return error(res, 404, 'not_found', 'That Notion connection does not exist or was disconnected.');
	const run = await syncNotionConnection(parsed.botId, { deadline: Date.now() + SYNC_BUDGET_MS });
	const fresh = await getNotionConnection(user.id, parsed.botId);
	return json(res, 200, { connection: publicConnection(fresh), run }, { 'cache-control': 'no-store' });
}

async function settings(req, res) {
	const user = await writeGate(req, res);
	if (!user) return;
	const parsed = await botIdFrom(req, res);
	if (!parsed) return;
	if (typeof parsed.body.include_private !== 'boolean') return error(res, 400, 'validation_error', 'include_private must be true or false');
	const conn = await setNotionIncludePrivate(user.id, parsed.botId, parsed.body.include_private);
	if (!conn) return error(res, 404, 'not_found', 'That Notion connection does not exist or was disconnected.');
	return json(res, 200, { connection: publicConnection(conn) }, { 'cache-control': 'no-store' });
}

async function disconnect(req, res) {
	const user = await writeGate(req, res);
	if (!user) return;
	const parsed = await botIdFrom(req, res);
	if (!parsed) return;
	if (!(await disconnectNotion(user.id, parsed.botId))) return error(res, 404, 'not_found', 'That Notion connection does not exist or was already disconnected.');
	return json(res, 200, { ok: true, connections: (await listNotionConnections(user.id)).map(publicConnection) }, { 'cache-control': 'no-store' });
}

const ROUTES = {
	connect: ['GET', connectStart],
	oauth: ['GET', oauthCallback],
	status: ['GET', status],
	claim: ['POST', claim],
	sync: ['POST', sync],
	settings: ['PATCH', settings],
	disconnect: ['POST', disconnect],
};

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,PATCH,OPTIONS', credentials: true })) return;
	const q = new URL(req.url, 'http://x').searchParams;
	const action = String(req.query?.action || q.get('action') || '');
	const route = Object.hasOwn(ROUTES, action) ? ROUTES[action] : null;
	if (!route) return error(res, 404, 'not_found', 'unknown Notion action');
	if (!method(req, res, [route[0]])) return;
	return route[1](req, res, q);
});
