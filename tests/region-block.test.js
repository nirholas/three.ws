// The whole site and API refuse Cuba, Iran, North Korea, Syria, Crimea, Donetsk
// and Luhansk (server/region-gate.mjs, api/_lib/sanctioned-region.js), and the
// location comes only from headers the edge in front of us sets.

import { createServer, request as httpRequest } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN ||= 'https://app.test';
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async () => []),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

const { isBlockedRegion, isSanctionedUkraineRegion } = await import('../api/_lib/sanctioned-region.js');
const { regionGateMiddleware, guardUpgrades } = await import('../server/region-gate.mjs');
const { isSanctionedRequest } = await import('../api/_lib/real-funds-agreement.js');
const { clientCountry } = await import('../api/_lib/client-geo.js');

const from = (headers) => ({ headers });

beforeEach(() => vi.stubEnv('GEO_EDGE', 'cloudflare'));
afterEach(() => vi.unstubAllEnvs());

describe('location behind Cloudflare', () => {
	it('ignores a forged load-balancer header', () => {
		const forged = { 'cf-ipcountry': 'IR', 'x-client-geo-location': 'US,California', 'x-client-region': 'US', 'x-vercel-ip-country': 'US' };
		expect(clientCountry(from(forged))).toBe('IR');
		expect(isSanctionedRequest(from(forged))).toBe(true);
		expect(isBlockedRegion(from(forged))).toBe(true);
	});

	it('reads the sanctioned regions of Ukraine from cf-region', () => {
		expect(isSanctionedRequest(from({ 'cf-ipcountry': 'UA', 'cf-region': 'Crimea' }))).toBe(true);
		expect(isSanctionedRequest(from({ 'cf-ipcountry': 'UA', 'cf-region-code': '14' }))).toBe(true);
		expect(isSanctionedRequest(from({ 'cf-ipcountry': 'UA', 'cf-region': 'Kyiv City', 'cf-region-code': '30' }))).toBe(false);
	});
});

describe('isBlockedRegion', () => {
	it.each(['CU', 'IR', 'KP', 'SY'])('blocks %s', (cc) => {
		expect(isBlockedRegion(from({ 'cf-ipcountry': cc }))).toBe(true);
	});

	it.each([
		['Crimea', '43'], ['Autonomous Republic of Crimea', ''], ['Sevastopol City', '40'],
		['Donetsk', '14'], ['Donetska Oblast', ''], ['Luhansk', '09'], ['Luhanska Oblast', ''], ['', 'UA-43'], ['', '9'],
	])('blocks Ukraine region %s %s', (region, code) => {
		expect(isBlockedRegion(from({ 'cf-ipcountry': 'UA', 'cf-region': region, 'cf-region-code': code }))).toBe(true);
	});

	it('blocks Crimea when the address database files it under Russia', () => {
		expect(isSanctionedUkraineRegion({ country: 'RU', region: 'Crimea', regionCode: '' })).toBe(true);
	});

	it.each([
		[{ 'cf-ipcountry': 'US', 'cf-region': 'California', 'cf-region-code': 'CA' }],
		[{ 'cf-ipcountry': 'UA', 'cf-region': 'Kyiv City', 'cf-region-code': '30' }],
		[{ 'cf-ipcountry': 'UA', 'cf-region': 'Lviv', 'cf-region-code': '46' }],
		[{ 'cf-ipcountry': 'KR' }],
		[{ 'cf-ipcountry': 'FR', 'cf-region-code': '14' }],
		[{ 'cf-ipcountry': 'XX' }],
		[{}],
	])('serves %o', (headers) => {
		expect(isBlockedRegion(from(headers))).toBe(false);
	});

	it('still reads the load balancer headers when Cloudflare is not the edge', () => {
		vi.stubEnv('GEO_EDGE', '');
		expect(isBlockedRegion(from({ 'x-client-geo-location': 'IR,Tehran' }))).toBe(true);
		expect(isBlockedRegion(from({ 'x-client-geo-location': 'UA,Crimea,Simferopol' }))).toBe(true);
		expect(isBlockedRegion(from({ 'x-client-geo-location': 'UA,Kyiv,Kyiv' }))).toBe(false);
	});
});

describe('the gate on a running server', () => {
	let server;
	let base;
	let reached;

	beforeEach(async () => {
		reached = 0;
		const app = express();
		app.use(regionGateMiddleware());
		app.use((_req, res) => { reached += 1; res.json({ ok: true }); });
		server = createServer(app);
		guardUpgrades(server);
		server.on('upgrade', (_req, socket) => { reached += 1; socket.end('HTTP/1.1 101 Switching Protocols\r\n\r\n'); });
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		base = `http://127.0.0.1:${server.address().port}`;
	});
	afterEach(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

	it.each(['/api/auth/register', '/api/mcp-3d', '/api/x402/market-coin', '/api/credits/coinbase'])('answers 451 JSON on %s before any handler', async (path) => {
		const res = await fetch(base + path, { method: 'POST', headers: { 'cf-ipcountry': 'KP' } });
		expect(res.status).toBe(451);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect((await res.json()).error).toBe('region_not_supported');
		expect(reached).toBe(0);
	});

	it('shows a page to a browser and an empty body to HEAD', async () => {
		const headers = { 'cf-ipcountry': 'SY', accept: 'text/html' };
		const page = await fetch(`${base}/pricing`, { headers });
		expect(page.status).toBe(451);
		expect(page.headers.get('content-type')).toContain('text/html');
		expect(await page.text()).toContain('not available in your region');
		const head = await fetch(`${base}/pricing`, { method: 'HEAD', headers });
		expect(head.status).toBe(451);
		expect(reached).toBe(0);
	});

	it('serves everyone else', async () => {
		for (const headers of [{ 'cf-ipcountry': 'DE' }, { 'cf-ipcountry': 'UA', 'cf-region': 'Lviv' }, {}]) {
			expect((await fetch(`${base}/api/x`, { headers })).status).toBe(200);
		}
	});

	const upgrade = (country) => new Promise((resolve, reject) => {
		const req = httpRequest(`${base}/api/ws`, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'cf-ipcountry': country } });
		req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
		req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
		req.on('error', reject);
		req.end();
	});

	it('refuses a websocket from a blocked region and allows others', async () => {
		expect(await upgrade('CU')).toBe(451);
		expect(reached).toBe(0);
		expect(await upgrade('US')).toBe(101);
	});
});
