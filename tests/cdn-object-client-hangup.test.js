/**
 * /cdn/<key> degraded read: a client that hangs up is not a storage failure.
 *
 * While the R2 credential is refused, /cdn streams the public bucket domain and
 * mirrors the bytes into the GCS fallback bucket, holding the response end until
 * the mirror commits. A client that has its whole Content-Length closes the
 * connection without waiting for that end, and pipeline() rejects with
 * ERR_STREAM_PREMATURE_CLOSE. Production 2026-12-08 logged 375 "public bucket
 * domain failed too" errors in three hours (39% of degraded reads) for requests
 * whose access log reads 200 with every byte delivered and whose mirror landed,
 * so the one log line that says the failover itself broke was mostly noise.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Writable } from 'node:stream';

const send = vi.fn();
vi.mock('../api/_lib/r2.js', async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, r2: { send: (...args) => send(...args) } };
});

const fetchUpstream = vi.fn();
vi.mock('../api/_lib/upstream-fetch.js', async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, fetchUpstream: (...args) => fetchUpstream(...args) };
});

const { default: handler } = await import('../api/cdn-object.js');

const KEYS = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_PUBLIC_DOMAIN', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
let saved;
let errors;

beforeEach(() => {
	saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
	process.env.S3_ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
	process.env.S3_BUCKET = 'three-ws';
	process.env.S3_PUBLIC_DOMAIN = 'https://pub-example.r2.dev';
	process.env.S3_ACCESS_KEY_ID = 'AKIAEXAMPLE';
	process.env.S3_SECRET_ACCESS_KEY = 'secret';
	send.mockReset();
	fetchUpstream.mockReset();
	errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	errors.mockRestore();
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

function credentialFault() {
	const err = new Error('The request signature we calculated does not match the signature you provided.');
	err.name = 'SignatureDoesNotMatch';
	err.Code = 'SignatureDoesNotMatch';
	err.$metadata = { httpStatusCode: 403 };
	return err;
}

/** A response whose client closes the connection as soon as the bytes arrive. */
function hangingUpRes() {
	const res = new Writable({
		write(_chunk, _enc, cb) {
			cb();
			setImmediate(() => res.destroy());
		},
	});
	res.statusCode = 200;
	res.headers = {};
	res.setHeader = (k, v) => {
		res.headers[k.toLowerCase()] = String(v);
	};
	res.getHeader = (k) => res.headers[k.toLowerCase()];
	res.removeHeader = (k) => {
		delete res.headers[k.toLowerCase()];
	};
	Object.defineProperty(res, 'headersSent', { get: () => true });
	return res;
}

/** An upstream body that sends its bytes, then lingers before it ends. */
function lingeringUpstream(bytes) {
	const body = new ReadableStream({
		async start(controller) {
			controller.enqueue(new Uint8Array(bytes));
			await new Promise((r) => setTimeout(r, 50));
			controller.close();
		},
	});
	return { status: 200, ok: true, body, headers: new Headers({ 'content-length': String(bytes.length) }) };
}

const logged = (needle) => errors.mock.calls.some((c) => c.map(String).join(' ').includes(needle));

describe('/cdn degraded read when the client hangs up', () => {
	it('does not report the public bucket domain as failed', async () => {
		send.mockRejectedValue(credentialFault());
		fetchUpstream.mockResolvedValue(lingeringUpstream([1, 2, 3, 4]));
		await handler({ method: 'GET', url: '/api/cdn-object?key=forge/thumb/a.webp', headers: {}, query: { key: 'forge/thumb/a.webp' } }, hangingUpRes());
		expect(logged('public bucket domain failed too')).toBe(false);
		expect(logged('r2 fetch failed')).toBe(false);
	});

	it('still reports an upstream that breaks mid-body', async () => {
		send.mockRejectedValue(credentialFault());
		const body = new ReadableStream({
			start(controller) {
				controller.enqueue(new Uint8Array([1]));
				setTimeout(() => controller.error(new Error('socket hang up')), 10);
			},
		});
		fetchUpstream.mockResolvedValue({ status: 200, ok: true, body, headers: new Headers({ 'content-length': '4' }) });
		const res = new Writable({ write: (_c, _e, cb) => cb() });
		res.statusCode = 200;
		res.headers = {};
		res.setHeader = (k, v) => (res.headers[k.toLowerCase()] = String(v));
		res.getHeader = (k) => res.headers[k.toLowerCase()];
		res.removeHeader = (k) => delete res.headers[k.toLowerCase()];
		Object.defineProperty(res, 'headersSent', { get: () => true });
		await handler({ method: 'GET', url: '/api/cdn-object?key=forge/thumb/b.webp', headers: {}, query: { key: 'forge/thumb/b.webp' } }, res);
		expect(logged('public bucket domain failed too')).toBe(true);
	});
});
