// POST /api/print/color (api/print/color.js): the REST face of prepare_color_print.
//
// A real GLB built in memory goes through the real loader, splitter and 3MF
// writer behind the real HTTP handler. Only the session lookup, the network
// fetch and object storage are stood in for: the production fetcher refuses
// loopback hosts, and the suite must not write to the real bucket.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { loadMesh } from '../api/_lib/print/mesh-io.js';
import { createColorPrintTool } from '../api/_mcp3d/tools/print.js';
import { createColorPrintHandler } from '../api/print/color.js';
import { robotGlb } from './helpers/color-print-glb.js';

let sessionUser = { id: 'user-color-rest' };

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => sessionUser,
	getSessionUser: async () => sessionUser,
}));

const ID = '3c0152ec-0acb-47e5-a0fd-532320b754fd';
const ORIGIN = 'https://three.ws';

async function robotSource() {
	return { mesh: await loadMesh(await robotGlb(), { color: true, surface: true }), title: 'Blocky robot' };
}

function setup({ limiter = async () => ({ success: true, reset: Date.now() }) } = {}) {
	const stored = new Map();
	const rateKeys = [];
	const tool = createColorPrintTool({
		loadCreation: async (id) => (id === ID ? robotSource() : null),
		loadUrl: async () => robotSource(),
		store: async (key, body) => {
			stored.set(key, body);
			return `${ORIGIN}/cdn/${key}`;
		},
		limiter: async (key) => {
			rateKeys.push(key);
			return limiter(key);
		},
		origin: () => ORIGIN,
	});
	return { handler: createColorPrintHandler({ tool }), stored, rateKeys };
}

function call(handler, { method = 'POST', body } = {}) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			headers: {},
			headersSent: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			removeHeader(k) { delete this.headers[k.toLowerCase()]; },
			writeHead(c, h) {
				this.statusCode = c;
				for (const [k, v] of Object.entries(h || {})) this.headers[k.toLowerCase()] = v;
				return this;
			},
			write() { return true; },
			end(b) {
				this.headersSent = true;
				resolve({ status: this.statusCode, headers: this.headers, body: b ? JSON.parse(String(b)) : null });
			},
		};
		handler(
			{
				method,
				url: '/api/print/color',
				headers: { host: 'three.ws', origin: ORIGIN, 'content-type': 'application/json' },
				body,
				socket: { remoteAddress: '203.0.113.9' },
			},
			res,
		);
	});
}

describe('POST /api/print/color', () => {
	beforeEach(() => {
		sessionUser = { id: 'user-color-rest' };
	});

	it('answers a creation with its stable slicer URL, deep links and slots', async () => {
		const { handler, stored, rateKeys } = setup();
		const out = await call(handler, { body: { creation_id: ID, filaments: 4, size_mm: 80 } });
		expect(out.status, JSON.stringify(out.body)).toBe(200);
		expect(out.body.file_url).toBe(`${ORIGIN}/api/slicer/${ID}/80mm/4color/model.3mf`);
		expect(out.body.slicer_links.orcaslicer).toBe(`orcaslicer://open?file=${encodeURIComponent(out.body.file_url)}`);
		expect(out.body.slicer_links.bambu_studio).toBe(`bambustudio://open?file=${encodeURIComponent(out.body.file_url)}`);
		expect(out.body.filaments.length).toBeGreaterThanOrEqual(2);
		expect(out.body.filaments.every((f) => /^#[0-9A-F]{6}$/.test(f.hex))).toBe(true);
		expect(Math.max(...out.body.size_mm)).toBeCloseTo(80, 0);
		expect(out.headers['cache-control']).toBe('no-store');
		expect(stored.size).toBe(0);
		// The signed-in account is the rate key, shared with the MCP tool.
		expect(rateKeys).toEqual(['user-color-rest']);
	});

	it('converts a public GLB URL into a stored, painted 3MF', async () => {
		const { handler, stored } = setup();
		const out = await call(handler, {
			body: { glb_url: 'https://models.example.org/robot.glb', palette: ['#1b2a6b', '#c0392b', '#f5f5f5'] },
		});
		expect(out.status, JSON.stringify(out.body)).toBe(200);
		expect(out.body.mode).toBe('palette');
		const [key] = [...stored.keys()];
		expect(key).toMatch(/^print\/filament\/[0-9a-f]{32}\/model\.3mf$/);
		expect(out.body.file_url).toBe(`${ORIGIN}/cdn/${key}`);
		const xml = strFromU8(unzipSync(new Uint8Array(stored.get(key)))['3D/3dmodel.model']);
		expect(xml).toContain('<basematerials');
		expect(xml).toMatch(/paint_color="/);
	});

	it('needs an account', async () => {
		sessionUser = null;
		const { handler, rateKeys } = setup();
		const out = await call(handler, { body: { creation_id: ID } });
		expect(out.status).toBe(401);
		expect(out.body.error).toBe('sign_in_required');
		expect(rateKeys).toEqual([]);
	});

	it('rejects unknown fields by name instead of ignoring them', async () => {
		const { handler } = setup();
		const out = await call(handler, { body: { creation_id: ID, colours: 3 } });
		expect(out.status).toBe(400);
		expect(out.body.error).toBe('validation_error');
		expect(out.body.error_description).toMatch(/colours/);
	});

	it('maps the tool errors onto HTTP statuses', async () => {
		const { handler } = setup();
		const both = await call(handler, { body: { creation_id: ID, glb_url: 'https://models.example.org/a.glb' } });
		expect(both.status).toBe(400);
		expect(both.body.error).toBe('validation_error');

		const missing = await call(handler, { body: { creation_id: '00000000-0000-4000-8000-000000000000' } });
		expect(missing.status).toBe(404);
		expect(missing.body.error).toBe('creation_not_found');

		const tooMany = await call(handler, { body: { creation_id: ID, filaments: 12 } });
		expect(tooMany.status).toBe(400);
	});

	it('answers a refused limiter with 429 and Retry-After', async () => {
		const { handler } = setup({ limiter: async () => ({ success: false, reset: Date.now() + 30_000 }) });
		const out = await call(handler, { body: { creation_id: ID } });
		expect(out.status).toBe(429);
		expect(out.body.error).toBe('rate_limited');
		expect(Number(out.headers['retry-after'])).toBeGreaterThanOrEqual(29);
	});

	it('refuses other methods', async () => {
		const { handler } = setup();
		const out = await call(handler, { method: 'GET' });
		expect(out.status).toBe(405);
	});
});
