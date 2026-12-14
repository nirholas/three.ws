// Request-keyed dispatch tables must only answer for their own keys.
//
// A handler that picks its route with `TABLE[action]` on a plain object literal
// also "finds" every inherited Object.prototype member: ?action=constructor
// resolves to the global Object function, toString/valueOf/hasOwnProperty to
// their prototype methods. The `if (!route)` 404 guard then passes, the
// inherited function runs as if it were a handler, returns without writing a
// response, and the request hangs (server/index.mjs sets requestTimeout = 0, so
// nothing reaps it). Where the looked-up entry is a config object instead of a
// function, a missing field leaks into the logic: api/share/x.js read the body
// with `spec.max === undefined`, which readBody treated as no size cap at all.
//
// The [action] files are reachable with any query string: a path the
// vercel.json table does not list (e.g. /api/kol/zzz?action=constructor) falls
// through to filesystem dispatch of the same file, so the raw query reaches the
// lookup. Every case below must END the response with a 4xx naming the unknown
// action.

import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';

import { readBody } from '../api/_lib/http.js';

const PROTO_KEYS = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'];

function fakeReq({ method = 'GET', url, query = {}, headers = {} }) {
	const req = Readable.from([]);
	req.method = method;
	req.url = url;
	req.query = query;
	req.headers = { host: 'three.ws', ...headers };
	req.socket = { remoteAddress: '127.0.0.1' };
	return req;
}

function fakeRes() {
	const res = {
		statusCode: 200,
		ended: false,
		body: '',
		_h: {},
		setHeader(k, v) {
			this._h[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this._h[String(k).toLowerCase()];
		},
		removeHeader(k) {
			delete this._h[String(k).toLowerCase()];
		},
		writeHead(status, headers) {
			this.statusCode = status;
			for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v);
			return this;
		},
		write(chunk) {
			this.body += chunk == null ? '' : String(chunk);
			return true;
		},
		end(chunk) {
			if (chunk != null) this.body += String(chunk);
			this.ended = true;
			return this;
		},
		on() {
			return this;
		},
		once() {
			return this;
		},
		get headersSent() {
			return this.ended;
		},
		get writableEnded() {
			return this.ended;
		},
	};
	return res;
}

async function call(handler, req) {
	const res = fakeRes();
	await handler(req, res);
	return res;
}

// [handler module, how it reads the action]
const DISPATCHERS = [
	['../api/google-cloud-marketplace/[action].js', 'search'],
	['../api/crawl/[action].js', 'search'],
	['../api/kol/[action].js', 'query'],
];

describe('request-keyed dispatch ignores inherited Object.prototype keys', () => {
	for (const [mod, style] of DISPATCHERS) {
		for (const key of PROTO_KEYS) {
			it(`${mod.replace('../api/', '')} answers 404 for action=${key}`, async () => {
				const { default: handler } = await import(mod);
				const base = mod.replace('../api/', '/api/').replace(/\/\[action\]\.js$/, '');
				const req = fakeReq({
					url: `${base}/zzz?action=${encodeURIComponent(key)}`,
					query: style === 'query' ? { action: key } : {},
				});
				const res = await call(handler, req);
				expect(res.ended, 'the handler must write a response, not hang').toBe(true);
				expect(res.statusCode).toBe(404);
			});
		}
	}

	it('avatars dispatch() answers 404 for inherited keys', async () => {
		const { dispatch } = await import('../api/avatars/_actions.js');
		for (const key of PROTO_KEYS) {
			const res = fakeRes();
			await dispatch(key, fakeReq({ url: `/api/avatars/${key}` }), res);
			expect(res.ended, `action=${key}`).toBe(true);
			expect(res.statusCode, `action=${key}`).toBe(404);
		}
	});

	it('lobehub manifests answer 404 for inherited keys', async () => {
		const { default: handler } = await import('../api/lobehub/[action].js');
		for (const key of PROTO_KEYS) {
			const res = await call(handler, fakeReq({ url: `/api/lobehub/${key}?action=${key}`, query: { action: key } }));
			expect(res.ended, `action=${key}`).toBe(true);
			expect(res.statusCode, `action=${key}`).toBe(404);
		}
	});

	it('club leaderboard rejects an inherited window name', async () => {
		const { default: handler } = await import('../api/club/leaderboard.js');
		for (const key of PROTO_KEYS) {
			const res = await call(handler, fakeReq({ url: `/api/club/leaderboard?window=${key}`, query: { window: key } }));
			expect(res.ended, `window=${key}`).toBe(true);
			expect(res.statusCode, `window=${key}`).toBe(400);
		}
	});
});

// Every `[action]` dispatcher shares one shape, so a new one copied from an old
// file would bring the bug back. Pin the shape: an action lookup on a table must
// go through Object.hasOwn (the convention api/gacha/[action].js and
// api/pump-fun-mcp.js already followed).
describe('no handler indexes a dispatch table by a raw action', () => {
	it('every `TABLE[action]` lookup in api/ is guarded by Object.hasOwn', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const { join } = await import('node:path');
		const root = new URL('../api/', import.meta.url).pathname;
		const offenders = [];
		const walk = (dir) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, entry.name);
				if (entry.isDirectory()) walk(p);
				else if (entry.name.endsWith('.js')) {
					readFileSync(p, 'utf8')
						.split('\n')
						.forEach((line, i) => {
							if (/=\s*[A-Z][A-Z0-9_]*\[action\]\s*;/.test(line) && !line.includes('Object.hasOwn')) {
								offenders.push(`${p.slice(root.length - 4)}:${i + 1}`);
							}
						});
				}
			}
		};
		walk(root);
		expect(offenders).toEqual([]);
	});
});

describe('readBody refuses to stream without a byte limit', () => {
	it('rejects an undefined limit instead of reading an unbounded body', async () => {
		const req = Readable.from([Buffer.alloc(1024, 1)]);
		req.headers = {};
		await expect(readBody(req, undefined)).rejects.toMatchObject({ status: 500 });
	});

	it('rejects a non-finite limit', async () => {
		const req = Readable.from([Buffer.alloc(16, 1)]);
		req.headers = {};
		await expect(readBody(req, Number.NaN)).rejects.toMatchObject({ status: 500 });
	});

	it('still reads a body under a real limit', async () => {
		const req = Readable.from([Buffer.from('hello')]);
		req.headers = {};
		const buf = await readBody(req, 1024);
		expect(buf.toString()).toBe('hello');
	});
});
