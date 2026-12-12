import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startTestServer } from './helpers/test-server.js';
import { BUILD_HINT, HAS_FRONTEND_BUILD } from './helpers/dist-built.js';

// What an AI agent finds when it reads three.ws over HTTP: every page as
// Markdown on request (server/markdown-negotiation.mjs), a Markdown 404 that
// points somewhere, the RFC 9727 API catalog, and the trust pages at the URLs
// agents probe. Browsers must see none of it change.

if (!HAS_FRONTEND_BUILD) console.warn(`[server-agent-discovery] skipping: ${BUILD_HINT}`);

let BASE;
let server;

beforeAll(async () => {
	if (!HAS_FRONTEND_BUILD) return;
	server = await startTestServer();
	BASE = server.base;
}, 60000);

afterAll(() => {
	server?.close();
});

const get = (path, accept) =>
	fetch(`${BASE}${path}`, { redirect: 'manual', headers: accept ? { accept } : {} });

const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';

const varies = (res) =>
	(res.headers.get('vary') || '')
		.split(',')
		.map((v) => v.trim().toLowerCase())
		.includes('accept');

describe.skipIf(!HAS_FRONTEND_BUILD)('Markdown content negotiation', () => {
	it('answers the homepage as Markdown when asked for it by name', async () => {
		const res = await get('/', 'text/markdown');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toMatch(/^text\/markdown/);
		expect(varies(res)).toBe(true);
		const md = await res.text();
		expect(md.startsWith('---\ntitle: ')).toBe(true);
		expect(md).toContain('url: "https://three.ws/"');
		expect(md).not.toMatch(/<script|<div/i);
		expect(md).toContain('https://three.ws/llms.txt');
	});

	it('keeps serving browsers HTML, with Vary: Accept', async () => {
		const res = await get('/', BROWSER_ACCEPT);
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toMatch(/^text\/html/);
		expect(varies(res)).toBe(true);
		expect(await res.text()).toMatch(/^<!doctype html>/i);
	});

	it('answers an unknown page with a Markdown 404 for an agent and the designed page for a browser', async () => {
		const md = await get('/definitely-not-a-real-page-xyz', 'text/markdown');
		expect(md.status).toBe(404);
		expect(md.headers.get('content-type')).toMatch(/^text\/markdown/);
		expect(varies(md)).toBe(true);
		const body = await md.text();
		expect(body).toContain('# 404: page not found');
		expect(body).toContain('https://three.ws/llms.txt');

		const html = await get('/definitely-not-a-real-page-xyz', BROWSER_ACCEPT);
		expect(html.status).toBe(404);
		expect(html.headers.get('content-type')).toMatch(/^text\/html/);
	});

	it('leaves non-page files with one representation', async () => {
		const res = await get('/robots.txt', 'text/markdown');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
		expect(varies(res)).toBe(false);
	});

	it('keeps an unknown API path answering JSON, whatever the Accept', async () => {
		const res = await get('/api/definitely-not-a-real-endpoint-xyz', 'text/markdown');
		expect(res.status).toBe(404);
		expect(res.headers.get('content-type')).toMatch(/application\/json/);
	});
});

describe.skipIf(!HAS_FRONTEND_BUILD)('discovery documents and trust pages', () => {
	it('serves the RFC 9727 API catalog as a linkset', async () => {
		const res = await get('/.well-known/api-catalog');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"');
		const { linkset } = await res.json();
		const api = linkset.find((l) => l.anchor === 'https://three.ws/api');
		expect(api['service-desc'][0].href).toBe('https://three.ws/openapi.json');
	});

	it('advertises the API catalog from the homepage', async () => {
		const res = await get('/');
		expect(res.headers.get('link')).toContain('</.well-known/api-catalog>; rel="api-catalog"');
	});

	it('sends /about and /contact to the pages that answer them', async () => {
		const about = await get('/about');
		expect(about.status).toBe(301);
		expect(about.headers.get('location')).toBe('/what-is');
		const contact = await get('/contact');
		expect(contact.status).toBe(301);
		expect(contact.headers.get('location')).toBe('/support');
	});
});
