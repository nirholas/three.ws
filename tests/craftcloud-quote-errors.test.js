// POST /api/print/craftcloud-quote: every way a quote can go wrong gets its
// own designed answer, and every price that goes right says what it is.
//
// Before this suite the endpoint quietly swapped a region it did not
// recognise for the US (so "DEU" priced shipping to America), always sized
// the model automatically whatever the buyer picked, and answered a timeout
// and an outage alike with the adapter's internal text ("adapter 'craftcloud'
// upstream failure: /v5/price: ..."). This drives the real handler, loader,
// placement and STL exporter; only the rate limiter, the creation lookup, the
// URL fetch and the Craftcloud network calls are stood in for, since a test
// must never upload to a third party.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';

let glbBytes = null;
// A slice of Craftcloud's material catalog: one PLA finish in three colors and
// one nylon finish in one color.
const COLOR_CATALOG = {
	materialStructure: [
		{
			name: 'Plastics',
			materials: [
				{
					name: 'PLA',
					finishGroups: [
						{
							id: 'fg-pla',
							name: 'Standard',
							materialConfigs: [
								{ id: 'pla-blue', name: 'PLA Standard (Light Blue)', finishGroupId: 'fg-pla', color: 'Light Blue', colorCode: '#9fc5e8' },
								{ id: 'pla-red', name: 'PLA Standard (Red)', finishGroupId: 'fg-pla', color: 'Red', colorCode: '#cc0000' },
								{ id: 'pla-white', name: 'PLA Standard (White)', finishGroupId: 'fg-pla', color: 'White', colorCode: '#ffffff' },
							],
						},
					],
				},
				{
					name: 'SLS Nylon PA12',
					finishGroups: [
						{
							id: 'fg-pa12',
							name: 'Standard',
							materialConfigs: [{ id: 'pa12-white', name: 'SLS Nylon PA12 Standard (Solid White)', finishGroupId: 'fg-pa12', color: 'Solid White', colorCode: '#fcf9f9' }],
						},
					],
				},
			],
		},
	],
};
let upstream = null;
const uploads = [];
const priceCalls = [];

vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, { get: () => async () => ({ success: true, reset: Date.now() + 1000 }) }),
	clientIp: () => '203.0.113.9',
}));

vi.mock('../api/_lib/forge-store.js', async (orig) => ({
	...(await orig()),
	getPublicCreation: async ({ id }) => ({ id, prompt: 'A test cube', glb_url: 'https://models.example.org/cube.glb' }),
}));

vi.mock('../api/_lib/print/mesh-io.js', async (orig) => {
	const real = await orig();
	return { ...real, loadMeshFromUrl: async (url, opts) => ({ ...(await real.loadMesh(glbBytes, opts)), sourceUrl: url }) };
});

vi.mock('../api/_lib/print/adapters/craftcloud.js', async (orig) => {
	const real = await orig();
	const { AdapterUpstreamError } = await import('../api/_lib/print/adapters/contract.js');
	const fail = (detail) => {
		throw new AdapterUpstreamError('craftcloud', detail);
	};
	return {
		default: {
			...real.default,
			uploadModel: async (bytes, fileName) => {
				uploads.push({ bytes: Buffer.from(bytes), fileName });
				if (upstream === 'timeout') fail('/model/upload/initiate: https://customer-api.craftcloud3d.com timed out after 20000ms');
				if (upstream === 'down') fail('/model/upload/initiate: HTTP 503 Service Unavailable');
				return { modelId: 'm-1', isParsing: false };
			},
			pollModelParsed: async () => ({ modelId: 'm-1', isParsing: false }),
			priceModel: async (modelId, opts) => {
				priceCalls.push(opts);
				if (upstream === 'poll-timeout') fail('Craftcloud returned no quotes before the price poll timed out');
				if (upstream === 'colors') {
					const q = (vendorId, materialConfigId, price) => ({ vendorId, materialConfigId, price, priceInclVat: price, currency: opts.currency });
					return {
						allComplete: true,
						quotes: [q('v1', 'pla-blue', 9.5), q('v1', 'pla-red', 9.5), q('v1', 'pla-white', 9.75), q('v2', 'pa12-white', 21)],
						shippings: [
							{ vendorId: 'v1', price: 4, priceInclVat: 4, currency: opts.currency, deliveryTime: '3-5' },
							{ vendorId: 'v2', price: 6, priceInclVat: 6, currency: opts.currency, deliveryTime: '2-4' },
						],
					};
				}
				if (upstream === 'no-shipping') {
					return { allComplete: true, quotes: [{ vendorId: 'v1', materialConfigId: 'pla', price: 9.5, priceInclVat: 9.5, currency: opts.currency }], shippings: [] };
				}
				return {
					allComplete: true,
					quotes: [{ vendorId: 'v1', materialConfigId: 'pla', price: 9.5, priceInclVat: 9.5, currency: opts.currency }],
					shippings: [{ vendorId: 'v1', price: 4, priceInclVat: 4, currency: opts.currency, deliveryTime: '3-5' }],
				};
			},
			fetchMaterialCatalog: async () => (upstream === 'colors' ? COLOR_CATALOG : { materialStructure: [] }),
			voucherCode: () => '',
		},
	};
});

const E = 0.01;
const CUBE_TRIS = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3];
const CUBE_POS = [0, 0, 0, E, 0, 0, E, E, 0, 0, E, 0, 0, 0, E, E, 0, E, E, E, E, 0, E, E];
const ID = '5b1e8c21-6516-4741-ab2b-1efc838c0cdc';

async function glb(positions, indices) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(Float32Array.from(positions)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(indices)).setBuffer(buffer));
	doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
	return new NodeIO().writeBinary(doc);
}

function call(handler, body) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			headers: {},
			headersSent: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			removeHeader(k) { delete this.headers[k.toLowerCase()]; },
			writeHead(c) { this.statusCode = c; return this; },
			write() { return true; },
			end(b) {
				this.headersSent = true;
				resolve({ status: this.statusCode, body: b ? JSON.parse(String(b)) : null });
			},
		};
		handler(
			{
				method: 'POST',
				url: '/api/print/craftcloud-quote',
				headers: { host: 'three.ws', origin: 'https://three.ws', 'content-type': 'application/json' },
				body,
				socket: { remoteAddress: '203.0.113.9' },
			},
			res,
		);
	});
}

function stlLongestMm(buf) {
	const n = buf.readUInt32LE(80);
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let t = 0; t < n; t += 1) {
		for (let v = 0; v < 3; v += 1) {
			for (let a = 0; a < 3; a += 1) {
				const x = buf.readFloatLE(84 + t * 50 + 12 + v * 12 + a * 4);
				if (x < min[a]) min[a] = x;
				if (x > max[a]) max[a] = x;
			}
		}
	}
	return Math.max(...max.map((m, i) => m - min[i]));
}

let handler;
beforeAll(async () => {
	glbBytes = await glb(CUBE_POS, CUBE_TRIS);
	({ default: handler } = await import('../api/print/craftcloud-quote.js'));
}, 120_000);

beforeEach(() => {
	upstream = null;
	uploads.length = 0;
	priceCalls.length = 0;
});

describe('POST /api/print/craftcloud-quote: designed answers', () => {
	it('prices the size the buyer picked, and says so', async () => {
		const r = await call(handler, { creationId: ID, sizeMm: 50.8 });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(stlLongestMm(uploads[0].bytes)).toBeCloseTo(50.8, 3);
		expect(r.body.sizeMm).toBeCloseTo(50.8, 3);
		expect(r.body.sizeMode).toBe('requested');
		expect(uploads[0].fileName).toBe('a-test-cube-50.8mm.stl');
	}, 60_000);

	it('says what size it chose when the buyer left it on auto', async () => {
		const r = await call(handler, { creationId: ID });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		// The reported size is the uploaded file's size, whichever rule chose
		// it. (This cube's float32 edge is 9.9999998 mm, a hair under the 10 mm
		// real-size floor, so auto makes it 100 mm.)
		expect(r.body.sizeMm).toBeCloseTo(stlLongestMm(uploads[0].bytes), 3);
		expect(r.body.sizeMm).toBeCloseTo(100, 3);
		expect(r.body.sizeMode).toBe('auto');
		expect(uploads[0].fileName).toBe('a-test-cube.stl');
	}, 60_000);

	it('refuses a size no shop can make before uploading anything', async () => {
		for (const sizeMm of [2, 600, 'big', -5]) {
			const r = await call(handler, { creationId: ID, sizeMm });
			expect(r.status, `${sizeMm}: ${JSON.stringify(r.body)}`).toBe(422);
			expect(r.body.error).toBe('unsupported_size');
			expect(r.body.error_description).toMatch(/5 mm to 500 mm/);
		}
		expect(uploads).toHaveLength(0);
	});

	it('refuses a region it does not know instead of pricing shipping to the US', async () => {
		for (const country of ['ZZ', 'QQ', 'USA', 'us', 'EU']) {
			const r = await call(handler, { creationId: ID, country });
			expect(r.status, `${country}: ${JSON.stringify(r.body)}`).toBe(422);
			expect(r.body.error).toBe('unsupported_region');
			expect(r.body.error_description).toMatch(/two-letter country code/i);
		}
		const uk = await call(handler, { creationId: ID, country: 'UK' });
		expect(uk.body.error_description).toMatch(/GB/);
		expect(uploads).toHaveLength(0);
	});

	it('prices shipping to the region asked for and names it', async () => {
		const r = await call(handler, { creationId: ID, country: 'DE', currency: 'EUR' });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(priceCalls[0]).toMatchObject({ countryCode: 'DE', currency: 'EUR' });
		expect(r.body.countryCode).toBe('DE');
		expect(r.body.countryName).toBe('Germany');
		expect(r.body.currency).toBe('EUR');
	}, 60_000);

	it('shows one row per shop and material, not one per color, and counts the whole result', async () => {
		upstream = 'colors';
		const r = await call(handler, { creationId: ID });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.quotes.map((q) => `${q.vendorId}:${q.materialLabel}`)).toEqual(['v1:PLA Standard', 'v2:SLS Nylon PA12 Standard']);
		expect(r.body.quotes[0]).toMatchObject({ price: 9.5, colorCount: 3 });
		expect(r.body.quotes[0].colors.map((c) => c.name)).toEqual(['Light Blue', 'Red', 'White']);
		expect(r.body.vendorCount).toBe(2);
		expect(r.body.quoteCount).toBe(2);
		expect(r.body.cheapest).toMatchObject({ vendorId: 'v1', materialLabel: 'PLA Standard' });
	}, 60_000);

	it('labels every price as an estimate in a named currency', async () => {
		const r = await call(handler, { creationId: ID });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.estimate).toBe(true);
		expect(r.body.currency).toBe('USD');
		expect(r.body.quotes[0].currency).toBe('USD');
	}, 60_000);

	it('says plainly when no shop ships to the region', async () => {
		upstream = 'no-shipping';
		const r = await call(handler, { creationId: ID, country: 'AQ' });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.shipsToRegion).toBe(false);
	}, 60_000);

	it('rejects a malformed currency instead of silently pricing in dollars', async () => {
		const r = await call(handler, { creationId: ID, currency: 'euro' });
		expect(r.status, JSON.stringify(r.body)).toBe(400);
		expect(r.body.error).toBe('unsupported_currency');
	});

	it('answers a Craftcloud timeout with a 504 the buyer can act on', async () => {
		for (const mode of ['timeout', 'poll-timeout']) {
			upstream = mode;
			const r = await call(handler, { creationId: ID });
			expect(r.status, `${mode}: ${JSON.stringify(r.body)}`).toBe(504);
			expect(r.body.error).toBe('craftcloud_timeout');
			expect(r.body.error_description).toMatch(/try again/i);
			expect(r.body.error_description).not.toMatch(/adapter|upstream|\/v5\//);
			expect(r.body.retryable).toBe(true);
		}
	}, 60_000);

	it('answers a Craftcloud outage with a 502 in plain words, not adapter internals', async () => {
		upstream = 'down';
		const r = await call(handler, { creationId: ID });
		expect(r.status, JSON.stringify(r.body)).toBe(502);
		expect(r.body.error).toBe('craftcloud_unavailable');
		expect(r.body.error_description).toMatch(/Craftcloud/);
		expect(r.body.error_description).not.toMatch(/adapter|upstream|initiate|HTTP 503/);
		expect(r.body.retryable).toBe(true);
	}, 60_000);
});

describe('the country list the panel offers', () => {
	it('offers only codes the endpoint accepts, and none it refuses', async () => {
		const { shipCountries, resolveCountry } = await import('../src/print-regions.js');
		const list = shipCountries();
		const codes = list.map((c) => c.code);
		expect(list.length).toBeGreaterThan(200);
		expect(codes).toEqual(expect.arrayContaining(['US', 'DE', 'GB', 'JP', 'AU']));
		for (const bad of ['UK', 'EU', 'ZZ', 'QQ', 'UN']) expect(codes).not.toContain(bad);
		for (const { code, name } of list) expect(resolveCountry(code)).toEqual({ code, name });
	});
});
