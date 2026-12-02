// Sealed wallet drops are a closed product: the platform funded each drop from
// its own wallet for a flat $0.05 fee, with the amount chosen by the caller, so
// anyone could create a claim-time drop, claim it themselves and walk away with
// the platform's money. Creating a drop must now be refused with 451 before any
// payment challenge, grind or on-chain funding. Claim, reveal and reclaim of
// drops that already exist stay open.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ fund: [] }));

vi.mock('../api/_lib/sealed-drop-funding.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		fundingConfigured: () => true,
		fundDropAddress: async (args) => {
			calls.fund.push(args);
			return { signature: 'test-signature' };
		},
	};
});

function fakeReq(method, url, body) {
	const payload = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
	const listeners = {};
	const req = {
		method,
		url,
		headers: { host: 'three.ws', 'content-type': 'application/json', 'content-length': String(payload.length) },
		socket: { remoteAddress: '127.0.0.1' },
		on(event, fn) {
			(listeners[event] ||= []).push(fn);
			if (event === 'end') {
				queueMicrotask(() => {
					for (const d of listeners.data || []) d(payload);
					for (const e of listeners.end || []) e();
				});
			}
			return req;
		},
		[Symbol.asyncIterator]: async function* () {
			if (payload.length) yield payload;
		},
	};
	return req;
}

function fakeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		removeHeader(k) {
			delete this.headers[String(k).toLowerCase()];
		},
		writeHead(code, headers) {
			this.statusCode = code;
			for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v);
			return this;
		},
		write(chunk) {
			this.body += chunk;
			return true;
		},
		end(chunk) {
			if (chunk) this.body += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

let handler;

beforeEach(async () => {
	calls.fund.length = 0;
	process.env.X402_PAY_TO_SOLANA ||= 'THREEsynthetic11111111111111111111111111111';
	handler = (await import('../api/vanity/drops.js')).default;
});

describe('sealed wallet drops are closed to new drops', () => {
	it('refuses create with 451 product_closed before charging or funding anything', async () => {
		const res = fakeRes();
		await handler(
			fakeReq('POST', '/api/vanity/drops?action=create', {
				prefix: 'ab',
				asset: 'SOL',
				amount: '50',
				sealMode: 'claim-time',
			}),
			res,
		);
		expect(res.statusCode).toBe(451);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('product_closed');
		expect(body.product).toBe('sealed_drops');
		expect(body.info_path).toBe('/legal/closed-products');
		expect(calls.fund).toHaveLength(0);
	});

	it('also refuses a create that already carries a payment proof', async () => {
		const res = fakeRes();
		const req = fakeReq('POST', '/api/vanity/drops', { prefix: 'ab', asset: 'SOL', amount: '1', sealMode: 'claim-time' });
		req.headers['x-payment'] = 'proof-from-a-paying-client';
		await handler(req, res);
		expect(res.statusCode).toBe(451);
		expect(calls.fund).toHaveLength(0);
	});

	it('keeps the exits open: claim, reveal and reclaim are not refused as closed', async () => {
		for (const action of ['claim', 'reveal', 'reclaim']) {
			const res = fakeRes();
			await handler(fakeReq('POST', `/api/vanity/drops?action=${action}`, {}), res);
			expect(res.statusCode, action).not.toBe(451);
		}
	});

	it('the config view tells clients that creation is closed', async () => {
		const res = fakeRes();
		await handler(fakeReq('GET', '/api/vanity/drops?view=config'), res);
		const body = JSON.parse(res.body);
		expect(body.createClosed).toBe(true);
		expect(body.closedInfoPath).toBe('/legal/closed-products');
	});
});
