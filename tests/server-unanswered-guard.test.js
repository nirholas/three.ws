// A handler that resolves without writing a response used to leave the socket
// open forever: server.requestTimeout is 0 (SSE needs it) and the Cloud Run
// deadline the server relied on is gone since production moved to Oracle
// behind a Cloudflare Tunnel. guardUnanswered gives every API response a
// deadline that starts once the handler has returned.

import { EventEmitter } from 'node:events';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { guardUnanswered, UNANSWERED_GRACE_MS } from '../server/unanswered-guard.mjs';

function fakeRes() {
	const res = new EventEmitter();
	res.headersSent = false;
	res.writableEnded = false;
	res.statusCode = 200;
	res.headers = {};
	res.setHeader = (k, v) => {
		res.headers[k.toLowerCase()] = v;
	};
	res.end = (body) => {
		res.body = body;
		res.headersSent = true;
		res.writableEnded = true;
		res.emit('finish');
	};
	return res;
}

describe('guardUnanswered', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('answers 500 when the handler returned without ever responding', () => {
		const res = fakeRes();
		const onUnanswered = vi.fn();
		guardUnanswered(res, { label: 'GET /api/x', onUnanswered });
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS + 1);
		expect(res.writableEnded).toBe(true);
		expect(res.statusCode).toBe(500);
		expect(JSON.parse(res.body).error).toBe('no_response');
		expect(res.headers['content-type']).toMatch(/application\/json/);
		expect(onUnanswered).toHaveBeenCalledWith('GET /api/x');
	});

	it('leaves a response alone that finishes inside the grace period', () => {
		const res = fakeRes();
		const onUnanswered = vi.fn();
		guardUnanswered(res, { label: 'x', onUnanswered });
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS / 2);
		res.statusCode = 201;
		res.end('{"ok":true}');
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS);
		expect(res.statusCode).toBe(201);
		expect(res.body).toBe('{"ok":true}');
		expect(onUnanswered).not.toHaveBeenCalled();
	});

	it('never touches a stream that has sent its headers (SSE, chunked downloads)', () => {
		const res = fakeRes();
		const end = vi.spyOn(res, 'end');
		res.headersSent = true;
		guardUnanswered(res, { label: 'sse' });
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS * 10);
		expect(end).not.toHaveBeenCalled();
	});

	it('does nothing for a response that already finished', () => {
		const res = fakeRes();
		res.end('done');
		const end = vi.spyOn(res, 'end');
		guardUnanswered(res, { label: 'done' });
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS * 2);
		expect(end).not.toHaveBeenCalled();
	});

	it('stops waiting when the client goes away', () => {
		const res = fakeRes();
		const end = vi.spyOn(res, 'end');
		guardUnanswered(res, { label: 'gone' });
		res.emit('close');
		vi.advanceTimersByTime(UNANSWERED_GRACE_MS * 2);
		expect(end).not.toHaveBeenCalled();
	});

	it('is wired into dispatchApi after the handler returns', async () => {
		const { readFileSync } = await import('node:fs');
		const src = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
		expect(src).toMatch(/import \{ guardUnanswered \} from '\.\/unanswered-guard\.mjs'/);
		const call = src.indexOf('return handler(req, res);');
		expect(call).toBeGreaterThan(-1);
		expect(src.slice(call, call + 400)).toMatch(/guardUnanswered\(res,/);
	});
});
