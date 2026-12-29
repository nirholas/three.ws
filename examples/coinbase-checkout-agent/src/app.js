// The HTTP layer: the shop's API, MCP, Coinbase webhooks and the static page.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoinbaseError } from './coinbase.js';
import { createMcp } from './mcp.js';
import { verifyWebhook } from './webhook.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const MAX_BODY = 64 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const CREATES_PER_MINUTE = 20;
const MAX_CALLERS = 5000;
const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8',
	'.svg': 'image/svg+xml',
};

class HttpError extends Error {
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

async function readText(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY) throw new HttpError(413, 'too_large', 'That request is too large.');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		throw new HttpError(400, 'bad_json', 'That is not valid JSON.');
	}
	if (value === null || typeof value !== 'object') throw new HttpError(400, 'bad_json', 'Send a JSON object.');
	return value;
}

async function readJson(req) {
	// Requiring JSON means another website cannot post here with a plain form.
	if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
		throw new HttpError(415, 'not_json', 'Send JSON with content-type: application/json.');
	}
	return parseJson(await readText(req));
}

/** At most `limit` calls per minute for each caller. */
export function rateLimiter(limit, now = Date.now) {
	const seen = new Map();
	let current;
	return (key) => {
		const minute = Math.floor(now() / 60_000);
		if (minute !== current) seen.clear();
		current = minute;
		const count = (seen.get(key) ?? 0) + 1;
		// When the table is full, new callers wait. Clearing it would reset everyone's count.
		const full = count === 1 && seen.size >= MAX_CALLERS;
		if (!full) seen.set(key, count);
		if (full || count > limit) throw new HttpError(429, 'slow_down', 'Too many requests. Try again in a minute.');
	};
}

export function shopRoutes({ shop, webhookSecret, agentId }) {
	const mcp = createMcp(shop);
	const limitCreates = rateLimiter(CREATES_PER_MINUTE);
	const caller = (req) => req.socket.remoteAddress || 'unknown';

	return {
		'GET /api/shop': () => ({
			name: shop.name,
			currency: shop.currency,
			products: shop.products(),
			sandbox: !shop.live,
			agentId: agentId || null,
		}),
		'POST /api/checkouts': async (req) => {
			const body = await readJson(req);
			limitCreates(caller(req));
			return shop.buy({ sku: body.sku, quantity: body.quantity });
		},
		'GET /api/checkouts/:id': (_req, { id }) => shop.status(id),
		'POST /webhooks/coinbase': async (req) => {
			const payload = await readText(req);
			const signature = req.headers['x-webhook-signature'];
			if (!verifyWebhook({ payload, signature, secret: webhookSecret, headers: req.headers })) {
				throw new HttpError(400, 'bad_signature', 'The webhook signature does not match.');
			}
			return { known: shop.applyWebhook(parseJson(payload)) };
		},
		'POST /mcp': async (req) => {
			// Browsers always send Origin. Assistants call from a server and do not.
			if (req.headers.origin) throw new HttpError(403, 'no_browsers', 'MCP is not open to web pages.');
			const message = await readJson(req);
			if (message.method === 'tools/call' && message.params?.name === 'create_checkout') limitCreates(caller(req));
			return mcp(message);
		},
		// MCP clients probe for an event stream. 405 tells them this server has none.
		'GET /mcp': () => {
			throw new HttpError(405, 'post_only', 'Send MCP messages with POST.');
		},
	};
}

function matchRoute(routes, method, pathname) {
	const exact = routes[`${method} ${pathname}`];
	if (exact) return { handler: exact, params: {} };
	const parts = pathname.split('/');
	for (const [key, handler] of Object.entries(routes)) {
		const [m, pattern] = key.split(' ');
		const want = pattern.split('/');
		if (m !== method || !pattern.includes(':') || want.length !== parts.length) continue;
		const params = {};
		const hit = want.every((piece, i) => {
			if (!piece.startsWith(':')) return piece === parts[i];
			params[piece.slice(1)] = parts[i];
			return /^[A-Za-z0-9-]{1,64}$/.test(parts[i]);
		});
		if (hit) return { handler, params };
	}
	return null;
}

// A path that cannot name a file is simply not found.
const NO_FILE = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG']);

function parsePath(url) {
	try {
		return decodeURIComponent(new URL(url, 'http://localhost').pathname);
	} catch {
		throw new HttpError(400, 'bad_path', 'Bad path.');
	}
}

async function sendFile(res, pathname) {
	const name = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
	const file = path.join(PUBLIC, path.normalize(name));
	if (!file.startsWith(PUBLIC + path.sep) || file.includes('\0')) return false;
	try {
		const body = await readFile(file);
		res.writeHead(200, {
			'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
			'cache-control': 'no-cache',
			'x-content-type-options': 'nosniff',
		});
		res.end(body);
		return true;
	} catch (err) {
		if (!NO_FILE.has(err.code)) throw err;
		return false;
	}
}

/**
 * @param {{ routes: Record<string, Function>, log?: Function }} opts
 *   A route returns the JSON body, or null for 202 with no body.
 */
export function createApp({ routes, log = console.error }) {
	const send = (res, status, body) => {
		res.writeHead(status, {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			...(status === 405 ? { allow: 'POST' } : {}),
			...(status === 413 ? { connection: 'close' } : {}), // the rest of the body is not read
		});
		res.end(body === null ? undefined : JSON.stringify(body));
	};
	return createServer({ requestTimeout: REQUEST_TIMEOUT_MS }, async (req, res) => {
		try {
			const pathname = parsePath(req.url);
			const method = req.method === 'HEAD' ? 'GET' : req.method; // Node leaves the body out
			const route = matchRoute(routes, method, pathname);
			if (route) {
				const body = await route.handler(req, route.params);
				return send(res, body === null ? 202 : 200, body);
			}
			if (method === 'GET' && (await sendFile(res, pathname))) return;
			send(res, 404, { error: 'not_found', message: 'Nothing here.' });
		} catch (err) {
			if (err instanceof HttpError || err instanceof CoinbaseError) {
				if (err.status >= 500) log(`[${err.code}] ${err.message}`);
				return send(res, err.status, { error: err.code, message: err.message });
			}
			log(err);
			send(res, 500, { error: 'internal', message: 'Something went wrong here. The server log has details.' });
		}
	});
}
