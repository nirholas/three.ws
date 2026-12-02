// /api/usd/validate: the real handler behind a real HTTP server, talking to a real
// HTTP server on loopback that speaks the workers/usd-check contract (POST
// /validate with a bearer key, 200 report, 400 detail for an unreadable stage).

import { createServer } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createValidateHandler } from '../api/usd/validate.js';

const KEY = 'worker-secret';
const REPORT = {
	passed: true,
	openusd: '26.8',
	usdchecker: { errors: [], warnings: [{ rule: 'x', message: 'm', at: '' }] },
	asset_validator: { errors: [], warnings: [] },
};

const seen = { requests: [], mode: 'ok' };
let workerServer;
let apiServer;
let base;
let configured = true;

beforeAll(async () => {
	workerServer = createServer((req, res) => {
		const chunks = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => {
			const send = (status, body) => {
				res.writeHead(status, { 'content-type': 'application/json' });
				res.end(JSON.stringify(body));
			};
			if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { detail: 'invalid API key' });
			seen.requests.push({ url: req.url, type: req.headers['content-type'], bytes: Buffer.concat(chunks) });
			if (seen.mode === 'bad-stage') return send(400, { detail: 'OpenUSD could not open this stage: internal error (ref abc)' });
			if (seen.mode === 'down') return send(503, { detail: 'overloaded' });
			send(200, REPORT);
		});
	});
	await new Promise((r) => workerServer.listen(0, '127.0.0.1', r));
	const workerBase = `http://127.0.0.1:${workerServer.address().port}`;
	const handler = createValidateHandler({ config: () => (configured ? { base: workerBase, key: KEY } : { base: '', key: '' }) });
	apiServer = createServer((req, res) => handler(req, res));
	await new Promise((r) => apiServer.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${apiServer.address().port}/api/usd/validate`;
});

afterAll(async () => {
	await new Promise((r) => apiServer.close(r));
	await new Promise((r) => workerServer.close(r));
});

beforeEach(() => {
	configured = true;
	seen.requests = [];
	seen.mode = 'ok';
});

const post = (body, type = 'model/vnd.usdz+zip') => fetch(base, { method: 'POST', headers: { 'content-type': type }, body });

describe('POST /api/usd/validate', () => {
	it('forwards the exact bytes with the worker key and returns the report', async () => {
		const bytes = Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3, 250, 251]);
		const r = await post(bytes);
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual(REPORT);
		expect(seen.requests).toHaveLength(1);
		expect(seen.requests[0]).toMatchObject({ url: '/validate', type: 'model/vnd.usdz+zip' });
		expect(Buffer.compare(seen.requests[0].bytes, bytes)).toBe(0);
	});

	it('answers 400 on an empty body and does not call the worker', async () => {
		const r = await post(Buffer.alloc(0));
		expect(r.status).toBe(400);
		expect((await r.json()).error).toBe('empty_body');
		expect(seen.requests).toHaveLength(0);
	});

	it('turns a stage OpenUSD cannot open into a 422 that carries the reason', async () => {
		seen.mode = 'bad-stage';
		const r = await post(Buffer.from('not usd'), 'model/vnd.usda');
		expect(r.status).toBe(422);
		const body = await r.json();
		expect(body.error).toBe('invalid_stage');
		expect(body.error_description).toMatch(/could not open/);
	});

	it('maps a worker outage to an actionable 502', async () => {
		seen.mode = 'down';
		const r = await post(Buffer.from('#usda 1.0\n'));
		expect(r.status).toBe(502);
		expect((await r.json()).error).toBe('validator_failed');
	});

	it('answers 503 naming the variables to set when the worker is not configured', async () => {
		configured = false;
		const r = await post(Buffer.from('#usda 1.0\n'));
		expect(r.status).toBe(503);
		expect((await r.json()).error_description).toMatch(/GCP_USD_CHECK_URL/);
	});

	it('refuses other methods', async () => {
		const r = await fetch(base);
		expect(r.status).toBe(405);
	});
});
