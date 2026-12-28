import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';

import { createPrintJobHandler } from '../api/print/job.js';
import { createPrintJobTool } from '../api/_mcp3d/tools/print-job.js';

const ID = '3f6a2c1e-8b47-4d09-a1c5-9e72d04b6f13';

async function call(handler, method, body) {
	const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
	Object.assign(req, { method, url: '/api/print/job', headers: { 'content-type': 'application/json' }, socket: { remoteAddress: '203.0.113.9' } });
	let text = '';
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		removeHeader(k) { delete this.headers[k.toLowerCase()]; },
		writeHead(s) { this.statusCode = s; return this; },
		end(chunk) { text += chunk || ''; this.writableEnded = true; },
	};
	await handler(req, res);
	return { status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null };
}

function handlerWith(result, { signedIn = true } = {}) {
	const calls = [];
	const tool = { ...createPrintJobTool(), handler: async (args, auth) => (calls.push([args, auth]), result) };
	const account = async (_req, res) => {
		if (signedIn) return { user: { id: 'u1' } };
		res.statusCode = 401;
		res.end('{"error":"sign_in_required"}');
		return null;
	};
	return { handler: createPrintJobHandler({ tool, account }), calls };
}
const fine = { structuredContent: { plates: [] } };
const failed = (code, extra) => ({ isError: true, structuredContent: { error: true, code, message: 'because', ...extra } });

describe('/api/print/job', () => {
	it('lists printers to anyone', async () => {
		const out = await call(handlerWith(fine).handler, 'GET');
		expect(out.status).toBe(200);
		expect(out.body.printers.map((p) => p.id)).toContain(out.body.default_printer);
	});

	it('needs an account only for a file from somewhere else', async () => {
		const { handler, calls } = handlerWith(fine, { signedIn: false });
		expect((await call(handler, 'POST', { creation_id: ID })).status).toBe(200);
		expect((await call(handler, 'POST', { catalog_id: 'object:vase' })).status).toBe(200);
		expect((await call(handler, 'POST', { glb_url: 'https://a.example/x.glb' })).status).toBe(401);
		// Asking for both must not slip a foreign file past the account check.
		expect((await call(handler, 'POST', { creation_id: ID, glb_url: 'https://a.example/x.glb' })).status).toBe(401);
		expect(calls).toHaveLength(2);
	});

	it('refuses unknown fields and bodies that are not objects', async () => {
		const { handler, calls } = handlerWith(fine);
		expect((await call(handler, 'POST', { creation_id: ID, colour: 'red' })).body.error_description).toMatch(/colour/);
		expect((await call(handler, 'POST', [1])).status).toBe(400);
		expect(calls).toHaveLength(0);
	});

	it.each([
		['refused', 451],
		['too_many_parts', 422],
		['catalog_item_not_found', 404],
		['fetch_failed', 502],
		['internal_error', 500],
	])('answers %s with %i', async (code, status) => {
		const out = await call(handlerWith(failed(code)).handler, 'POST', { creation_id: ID });
		expect(out.status).toBe(status);
		expect(out.body.error).toBe(code);
	});

	it('passes the wait time on when rate limited', async () => {
		const out = await call(handlerWith(failed('rate_limited', { retry_after: 30 })).handler, 'POST', { creation_id: ID });
		expect(out.status).toBe(429);
		expect(Number(out.headers['retry-after'])).toBeGreaterThan(0);
	});
});
