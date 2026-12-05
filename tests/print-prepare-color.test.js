// POST /api/print/prepare keeps the model's color.
//
// The handler's header promises a 3MF "carrying per-vertex colour when the
// source had a texture", and the loader does read the color, but the repaired
// mesh was handed to the exporters with `colors: null`, so every prepared 3MF
// and GLB came out gray. This drives the real handler (real loader, repair,
// exporters) with a colored model and reads back the files it stores; only
// auth, the rate limiter, the URL fetch and object storage are stood in for.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { NodeIO } from '@gltf-transform/core';
import { ROBOT_COLORS, robotGlb, texturedGridGlb } from './helpers/color-print-glb.js';
import { transferColors } from '../api/_lib/print/color-transfer.js';

const stored = new Map();
let glbBytes = null;

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'user-prepare-color' }),
	getSessionUser: async () => ({ id: 'user-prepare-color' }),
}));

vi.mock('../api/_lib/r2.js', async (orig) => ({
	...(await orig()),
	objectStorageConfigured: () => true,
	putObject: async ({ key, body }) => {
		stored.set(key, Buffer.from(body));
	},
	publicUrl: (k) => `https://cdn.example/${k}`,
}));

vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, { get: () => async () => ({ success: true, reset: Date.now() + 1000 }) }),
	clientIp: () => '203.0.113.9',
}));

vi.mock('../api/_lib/print/mesh-io.js', async (orig) => {
	const real = await orig();
	return {
		...real,
		// The production fetcher refuses loopback hosts; hand the real loader the bytes.
		loadMeshFromUrl: async (url, opts) => ({ ...(await real.loadMesh(glbBytes, opts)), sourceUrl: url }),
	};
});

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
				url: '/api/print/prepare',
				headers: { host: 'three.ws', origin: 'https://three.ws', 'content-type': 'application/json' },
				body,
				socket: { remoteAddress: '203.0.113.9' },
			},
			res,
		);
	});
}

function hexToRgb(hex) {
	const n = parseInt(hex.replace('#', ''), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function nearest(hex, choices) {
	const [r, g, b] = hexToRgb(hex);
	let best = null;
	let bestD = Infinity;
	for (const c of choices) {
		const [cr, cg, cb] = hexToRgb(c);
		const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
		if (d < bestD) {
			bestD = d;
			best = c;
		}
	}
	return { best, distance: Math.sqrt(bestD) };
}

describe('POST /api/print/prepare color', () => {
	let result;
	beforeAll(async () => {
		glbBytes = await robotGlb();
		const { default: handler } = await import('../api/print/prepare.js');
		result = await call(handler, { glbUrl: 'https://models.example.org/robot.glb', targetHeightMm: 60 });
	}, 120_000);

	it('prepares the model', () => {
		expect(result.status, JSON.stringify(result.body)).toBe(200);
		expect(stored.size).toBe(3);
	});

	it('writes the source colors into the 3MF color group, and every vertex lands on one of them', () => {
		const key = [...stored.keys()].find((k) => k.endsWith('/model.3mf'));
		const xml = strFromU8(unzipSync(new Uint8Array(stored.get(key)))['3D/3dmodel.model']);
		expect(xml).toContain('<m:colorgroup');
		const palette = [...xml.matchAll(/<m:color color="#([0-9A-F]{6})/g)].map((m) => m[1]);
		const source = Object.values(ROBOT_COLORS);
		const hit = new Set();
		for (const hex of palette) {
			const { best, distance } = nearest(hex, source);
			// A point on the boundary between two parts may blend them, but no
			// color can come from anywhere else.
			expect(distance, `#${hex}`).toBeLessThan(140);
			if (distance < 12) hit.add(best);
		}
		// The navy body and the red trim cover most of the surface; both survive.
		expect(hit.has(ROBOT_COLORS.navy)).toBe(true);
		expect(hit.has(ROBOT_COLORS.red)).toBe(true);
	});

	it('writes the same colors into the preview GLB', async () => {
		const key = [...stored.keys()].find((k) => k.endsWith('/model.glb'));
		const doc = await new NodeIO().readBinary(new Uint8Array(stored.get(key)));
		const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
		const color = prim.getAttribute('COLOR_0');
		expect(color).toBeTruthy();
		expect(color.getCount()).toBe(prim.getAttribute('POSITION').getCount());
	});
});

describe('transferColors', () => {
	it('reads a textured source from its texture, not only its vertices', async () => {
		const real = await vi.importActual('../api/_lib/print/mesh-io.js');
		// A 2 x 2 grid: every source vertex sits on the left edge, the seam or the
		// right edge, so only the texture can say what the middle of each half is.
		const grid = await real.loadMesh(await texturedGridGlb({ n: 2 }), { surface: true });
		// Targets just above the plane, at the centre of each half, scaled x2.
		const targets = Float64Array.from([0.025, 0.05, 0.001, 0.075, 0.05, 0.001].map((x) => x * 2));
		const out = transferColors(grid, targets, { scale: 2 });
		const hex = (i) => [...out.slice(i * 3, i * 3 + 3)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
		expect(hex(0)).toBe(ROBOT_COLORS.navy);
		expect(hex(1)).toBe(ROBOT_COLORS.red);
	});

	it('returns null for a colorless source', () => {
		const out = transferColors({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], colors: null }, [0, 0, 0]);
		expect(out).toBeNull();
	});
});
