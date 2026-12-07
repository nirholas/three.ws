// POST /api/print/prepare repairs what it safely can and refuses the rest.
//
// Repair is topology first and voxel reconstruction second, and neither can
// invent thickness that was never designed: a flat sheet came back from the
// topology pass as a "solid" enclosing 0 cm³, and prepare wrote an STL, a 3MF
// and a GLB for it and answered 200, so the buyer was handed files no printer
// can fill. This drives the real handler (real loader, analyzer, repair and
// exporters) with GLBs built from arithmetic; only auth, the rate limiter, the
// URL fetch and object storage are stood in for, exactly as in
// tests/print-prepare-color.test.js.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { strFromU8, unzipSync } from 'fflate';

const stored = new Map();
let glbBytes = null;
let repairThrows = false;

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'user-prepare-refuse' }),
	getSessionUser: async () => ({ id: 'user-prepare-refuse' }),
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
		loadMeshFromUrl: async (url, opts) => ({ ...(await real.loadMesh(glbBytes, opts)), sourceUrl: url }),
	};
});

// Repair has no input in these fixtures that makes it throw, but its voxel
// pass does throw on a field that extracts empty. The switch stands in for
// that one failure so the handler's answer to it is pinned too.
vi.mock('../api/_lib/print/repair.js', async (orig) => {
	const real = await orig();
	return {
		...real,
		repairMesh: async (...args) => {
			if (repairThrows) throw new Error('mesh could not be reconstructed into a printable solid');
			return real.repairMesh(...args);
		},
	};
});

const E = 0.01; // 10 mm in glTF meters
const CUBE_TRIS = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3];
const CUBE_POS = [0, 0, 0, E, 0, 0, E, E, 0, 0, E, 0, 0, 0, E, E, 0, E, E, E, E, 0, E, E];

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
				url: '/api/print/prepare',
				headers: { host: 'three.ws', origin: 'https://three.ws', 'content-type': 'application/json' },
				body,
				socket: { remoteAddress: '203.0.113.9' },
			},
			res,
		);
	});
}

/** Y extent in mm of a binary STL, read straight from its triangle records. */
function stlExtent(buf) {
	const n = buf.readUInt32LE(80);
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let t = 0; t < n; t += 1) {
		const o = 84 + t * 50 + 12;
		for (let v = 0; v < 3; v += 1) {
			for (let a = 0; a < 3; a += 1) {
				const x = buf.readFloatLE(o + v * 12 + a * 4);
				if (x < min[a]) min[a] = x;
				if (x > max[a]) max[a] = x;
			}
		}
	}
	return { triangles: n, bytes: buf.length, size: max.map((m, i) => m - min[i]) };
}

let handler;
beforeAll(async () => {
	({ default: handler } = await import('../api/print/prepare.js'));
}, 120_000);

beforeEach(() => {
	stored.clear();
	repairThrows = false;
});

describe('POST /api/print/prepare: repair or refuse', () => {
	it('refuses a zero-thickness sheet with the exact reason and writes nothing', async () => {
		glbBytes = await glb([0, 0, 0, E, 0, 0, E, 0, E, 0, 0, E], [0, 2, 1, 0, 3, 2]);
		const r = await call(handler, { glbUrl: 'https://models.example.org/sheet.glb', targetHeightMm: 50 });
		expect(r.status, JSON.stringify(r.body)).toBe(422);
		expect(r.body.error).toBe('not_printable');
		expect(r.body.error_description).toMatch(/no thickness/i);
		expect(r.body.reason).toBe('zero_thickness');
		expect(r.body.report.zero_thickness).toBe(true);
		expect(stored.size).toBe(0);
	}, 120_000);

	it('answers a repair that cannot produce a solid with a 422 and what to do, not a 500', async () => {
		glbBytes = await glb(CUBE_POS, CUBE_TRIS);
		repairThrows = true;
		const r = await call(handler, { glbUrl: 'https://models.example.org/cube.glb' });
		expect(r.status, JSON.stringify(r.body)).toBe(422);
		expect(r.body.error).toBe('repair_failed');
		expect(r.body.error_description).toMatch(/could not be turned into a closed solid/i);
		expect(r.body.report).toBeTruthy();
		expect(stored.size).toBe(0);
	}, 120_000);

	it('closes a cube with a missing face automatically and says so', async () => {
		glbBytes = await glb(CUBE_POS, CUBE_TRIS.slice(6));
		const r = await call(handler, { glbUrl: 'https://models.example.org/open-cube.glb' });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.before.watertight).toBe(false);
		expect(r.body.after.watertight).toBe(true);
		expect(r.body.repair.holesFilled).toBe(1);
		expect(stored.size).toBe(3);
	}, 120_000);

	it('turns an inside-out cube the right way out', async () => {
		const flipped = [...CUBE_TRIS];
		for (let i = 0; i < flipped.length; i += 3) [flipped[i + 1], flipped[i + 2]] = [flipped[i + 2], flipped[i + 1]];
		glbBytes = await glb(CUBE_POS, flipped);
		const r = await call(handler, { glbUrl: 'https://models.example.org/inside-out.glb' });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.before.inverted).toBe(true);
		expect(r.body.after.inverted).toBe(false);
	}, 120_000);

	it('scales to the ordered height: the STL, the 3MF and the volume all follow it', async () => {
		glbBytes = await glb(CUBE_POS, CUBE_TRIS);
		const r = await call(handler, { glbUrl: 'https://models.example.org/cube.glb', targetHeightMm: 25 });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(r.body.targetHeightMm).toBe(25);

		const stl = stlExtent(stored.get([...stored.keys()].find((k) => k.endsWith('.stl'))));
		expect(stl.bytes).toBe(84 + 50 * stl.triangles);
		for (const s of stl.size) expect(s).toBeCloseTo(25, 3);

		const xml = strFromU8(unzipSync(new Uint8Array(stored.get([...stored.keys()].find((k) => k.endsWith('.3mf')))))['3D/3dmodel.model']);
		expect(xml).toContain('unit="millimeter"');
		const ys = [...xml.matchAll(/<vertex x="[^"]+" y="([^"]+)"/g)].map((m) => Number(m[1]));
		expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(25, 3);

		// A 25 mm cube is 2.5³ = 15.625 cm³: price follows the cube of the size.
		expect(r.body.after.volume_cm3).toBeCloseTo(15.625, 3);
		expect(r.body.after.bbox_mm.y).toBeCloseTo(25, 2);
	}, 120_000);
});
