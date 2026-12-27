// In-process transports for the MCP packages the unified registry mounts
// (api/_mcpall/sources-3d.js).
//
// Several 3D packages ship as stdio MCP servers that talk to the public
// three.ws API (@three-ws/scene-mcp calls /api/diorama, @three-ws/portal calls
// /api/portal, 3d-ar-studio speaks MCP to the studio connector). Mounted here,
// the package's own tool code runs unchanged, and only its transport is
// swapped for one that stays inside this process:
//
//   localApiFetch  a fetch() that answers a short allow-list of three.ws API
//                  paths by calling their route handlers directly, as the
//                  signed-in caller of the MCP request, from the caller's own
//                  address, so the route's rate limits key on the real client;
//   localViewFetch a fetch() that answers MCP JSON-RPC by dispatching it to a
//                  view of the unified server (api/_mcpall/server.js), so a
//                  package that calls forge_free runs the suite's own forge_free
//                  with its sign-in, quota and policy checks.
//
// Nothing outside the allow-list is reachable: any other URL is refused before
// a request object is built, so a package can never be turned into a fetch of
// an arbitrary address from this server.

import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import { creatorForgeAuth } from '../_mcp/creator-gate.js';

const ORIGIN = 'https://three.ws';

// path -> loader of the route module whose default export is the handler.
const ROUTES = Object.freeze({
	'/api/diorama': () => import('../diorama.js'),
	'/api/portal': () => import('../portal.js'),
});

// Headers the route needs to see the real client (clientIp), copied from the
// MCP request. Credentials are never copied: the account travels as the
// resolved creator below.
const CLIENT_HEADERS = ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'host', 'user-agent', 'accept-language'];

/** A minimal ServerResponse that records what a route handler sends. */
class CapturedResponse extends EventEmitter {
	constructor() {
		super();
		this.statusCode = 200;
		this.statusMessage = '';
		this._headers = new Map();
		this._chunks = [];
		this.headersSent = false;
		this.writableEnded = false;
		this.finished = false;
	}
	setHeader(name, value) {
		this._headers.set(String(name).toLowerCase(), value);
		return this;
	}
	getHeader(name) {
		return this._headers.get(String(name).toLowerCase());
	}
	getHeaders() {
		return Object.fromEntries(this._headers);
	}
	getHeaderNames() {
		return [...this._headers.keys()];
	}
	hasHeader(name) {
		return this._headers.has(String(name).toLowerCase());
	}
	removeHeader(name) {
		this._headers.delete(String(name).toLowerCase());
	}
	writeHead(status, message, headers) {
		this.statusCode = status;
		const h = typeof message === 'object' && message ? message : headers;
		if (typeof message === 'string') this.statusMessage = message;
		for (const [k, v] of Object.entries(h || {})) this.setHeader(k, v);
		this.headersSent = true;
		return this;
	}
	flushHeaders() {
		this.headersSent = true;
	}
	write(chunk, encoding) {
		if (chunk != null) this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8'));
		this.headersSent = true;
		return true;
	}
	end(chunk, encoding) {
		if (typeof chunk === 'function') chunk = null;
		if (chunk != null) this.write(chunk, encoding);
		this.headersSent = true;
		this.writableEnded = true;
		this.finished = true;
		this.emit('finish');
		this.emit('close');
		return this;
	}
	toResponse() {
		const headers = new Headers();
		for (const [k, v] of this._headers) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
		const body = Buffer.concat(this._chunks);
		const nullBody = this.statusCode === 204 || this.statusCode === 304;
		return new Response(nullBody ? null : body, { status: this.statusCode, headers });
	}
}

function bodyBuffer(body) {
	if (body == null) return null;
	if (typeof body === 'string') return Buffer.from(body, 'utf8');
	if (body instanceof Uint8Array) return Buffer.from(body);
	if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
	throw new TypeError('localApiFetch takes a string or byte body');
}

/**
 * A fetch() over the allow-listed three.ws routes, acting as `account`.
 * @param {{ req?: object, account?: { userId: string }|null }} ctx
 *   req: the MCP request (for the client address); account: the signed-in
 *   caller, or null for an anonymous one.
 */
export function localApiFetch({ req = null, account = null } = {}) {
	return async function fetchLocal(input, init = {}) {
		const url = new URL(typeof input === 'string' ? input : input?.url || String(input), ORIGIN);
		if (url.origin !== ORIGIN || !Object.hasOwn(ROUTES, url.pathname)) {
			throw new TypeError(`localApiFetch: ${url.origin}${url.pathname} is not a route this server answers in-process`);
		}
		const { default: handler } = await ROUTES[url.pathname]();
		const method = String(init.method || 'GET').toUpperCase();
		const buf = method === 'GET' || method === 'HEAD' ? null : bodyBuffer(init.body);
		const local = Readable.from(buf ? [buf] : []);
		local.method = method;
		local.url = `${url.pathname}${url.search}`;
		local.headers = {};
		for (const h of CLIENT_HEADERS) {
			const v = req?.headers?.[h];
			if (v != null) local.headers[h] = v;
		}
		local.headers.host ||= 'three.ws';
		const given = new Headers(init.headers || {});
		for (const h of ['content-type', 'accept']) if (given.has(h)) local.headers[h] = given.get(h);
		if (buf) local.headers['content-length'] = String(buf.length);
		local.socket = req?.socket || { remoteAddress: '127.0.0.1' };
		local.connection = local.socket;
		// The outer MCP request is the one telemetry observes.
		local.__zauthInstrumented = true;
		// The MCP layer already verified who is calling (api/_lib/creator-account.js
		// resolveCreator reads this before any header, so nothing a client sends can
		// stand in for it). Anonymous callers are resolved as nobody.
		local.__twxCreator = account?.userId
			? { user: { id: account.userId, source: 'bearer', scope: account.scope || '' }, platform: false }
			: { user: null, platform: false };
		// A route that forges on the caller's behalf (diorama build) forwards
		// these instead of a credential this request does not have: the same
		// headers the free studio sends for a signed-in MCP caller.
		if (account?.userId) local.__twxForgeAuth = creatorForgeAuth({ userId: account.userId }, req || { headers: {} });
		const res = new CapturedResponse();
		await handler(local, res);
		if (!res.writableEnded) res.end();
		return res.toResponse();
	};
}

/**
 * A fetch() that answers MCP JSON-RPC from a view of the unified server, as
 * the MCP request's own caller.
 * @param {{ view: object, auth: object, req: object }} ctx
 */
export function localViewFetch({ view, auth, req }) {
	return async function fetchView(_input, init = {}) {
		const { dispatch } = await import('./server.js');
		let msg;
		try {
			msg = JSON.parse(typeof init.body === 'string' ? init.body : Buffer.from(init.body || '').toString('utf8'));
		} catch {
			return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }), {
				status: 400,
				headers: { 'content-type': 'application/json' },
			});
		}
		const out = await dispatch(msg, auth, req, view);
		if (out == null) return new Response(null, { status: 202 });
		return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
	};
}
