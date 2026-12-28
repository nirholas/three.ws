// POST /api/print/slice and the printer list it depends on.

import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.APP_ORIGIN ||= 'https://three.ws';
process.env.S3_PUBLIC_DOMAIN ||= 'https://cdn.example.test';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret';

const { createSliceHandler } = await import('../api/print/slice.js');
const { plateSource } = await import('../api/_lib/print/plates.js');
const { SliceError, slicePlate } = await import('../api/_lib/print/slice-plate.js');
const { PRINTERS } = await import('../api/_lib/print/printers.js');
const { plateUrl } = await import('../api/_lib/model-listings.js');
const { publicUrl } = await import('../api/_lib/r2.js');

const KEY = `print/job/${'a'.repeat(32)}/plate-1.stl`;
const REPORT = { time_s: 667, filament_g: 2.2, layers: 60, nozzle_c: 220, bed_c: 60, size_mm: [32, 12, 12] };

async function call(body, over = {}) {
	const req = new PassThrough();
	Object.assign(req, { method: 'POST', url: '/api/print/slice', headers: { 'content-type': 'application/json' }, socket: { remoteAddress: '203.0.113.9' } });
	req.end(JSON.stringify(body));
	const headers = {};
	const res = { statusCode: 200, headersSent: false, setHeader: (k, v) => (headers[k.toLowerCase()] = v), getHeader: (k) => headers[k.toLowerCase()], removeHeader: (k) => delete headers[k.toLowerCase()] };
	const read = vi.fn(async () => Buffer.from('stl'));
	const readPrivate = vi.fn(async () => Buffer.from('private stl'));
	const slice = vi.fn(async () => ({ gcode: Buffer.from('G28\n'), report: REPORT }));
	const done = new Promise((resolve) => (res.end = (data) => resolve(data)));
	await createSliceHandler({ slice, configured: () => true, readPublic: read, readPrivate, limiter: async () => ({ success: true }), ...over })(req, res);
	const data = await done;
	const bytes = headers['content-encoding'] === 'gzip' ? gunzipSync(data) : data;
	return { status: res.statusCode, headers, text: String(bytes), read, readPrivate, slice };
}
const good = { plate_url: publicUrl(KEY), printer: 'ender-3' };

describe('POST /api/print/slice', () => {
	it('returns the printer file with its report, and keeps no copy', async () => {
		const out = await call({ ...good, material: 'petg', supports: false });
		expect(out.status).toBe(200);
		expect(out.text).toBe('G28\n');
		expect(JSON.parse(out.headers['x-slice-report'])).toEqual(REPORT);
		expect(out.headers['cache-control']).toBe('private, no-store');
		expect(out.read).toHaveBeenCalledWith(KEY);
		expect(out.slice).toHaveBeenCalledWith(Buffer.from('stl'), { printer: 'ender-3', material: 'petg', supports: false });
	});

	it('reads a private plate from the private bucket, through a link that still works', async () => {
		const out = await call({ ...good, plate_url: plateUrl(KEY) });
		expect(out.readPrivate).toHaveBeenCalledWith(KEY);
		expect(out.read).not.toHaveBeenCalled();
		expect(plateSource(plateUrl(KEY, Date.now() - 2 * 3600e3))).toBeNull();
	});

	it('takes only plates this site made', async () => {
		for (const url of ['https://evil.example/plate-1.stl', publicUrl('u/1/secret.glb'), publicUrl(KEY.replace('.stl', '.3mf')), publicUrl('print/job/../../x/plate-1.stl'), 7, null, 'plate']) {
			const out = await call({ ...good, plate_url: url });
			expect([url, out.status]).toEqual([url, 400]);
			expect(out.slice).not.toHaveBeenCalled();
		}
	});

	it('refuses what it cannot slice', async () => {
		for (const change of [{ printer: 'bambu-a1' }, { printer: 'constructor' }, { printer: undefined }, { material: 'wood' }, { supports: 'no' }, { nozzle: 1 }]) {
			expect((await call({ ...good, ...change })).status).toBe(400);
		}
	});

	it('says so when the slicer is not set up, busy or the caller is too fast', async () => {
		expect((await call(good, { configured: () => false })).status).toBe(503);
		expect((await call(good, { slice: async () => { throw new SliceError('slice_fit', 'Too big.', 422); } })).status).toBe(422);
		expect((await call(good, { limiter: async () => ({ success: false, reset: Date.now() + 1000 }) })).status).toBe(429);
		expect((await call(good, { readPublic: async () => { throw new Error('gone'); } })).status).toBe(404);
	});
});

describe('the call to the slicer', () => {
	beforeEach(() => {
		process.env.SLICER_URL = 'http://slicer:8080/';
		process.env.SLICER_KEY = 'k';
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => {
		delete process.env.SLICER_URL;
		delete process.env.SLICER_KEY;
		vi.restoreAllMocks();
	});
	const opts = { printer: 'prusa-mk4s', material: 'pla', supports: true };
	const answers = (status, body, headers) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

	it('sends the plate and reads the report', async () => {
		const seen = [];
		const out = await slicePlate(Buffer.from('x'), opts, async (url, init) => {
			seen.push(url, init.headers.authorization);
			return answers(200, 'G28', { 'x-slice-report': JSON.stringify(REPORT) })();
		});
		expect(seen).toEqual(['http://slicer:8080/slice?printer=prusa-mk4s&material=pla&supports=1', 'Bearer k']);
		expect(out).toEqual({ gcode: Buffer.from('G28'), report: REPORT });
	});

	it('passes on what the person can act on and hides the rest', async () => {
		const problem = (kind, message) => ({ error: { kind, message } });
		await expect(slicePlate(Buffer.from('x'), opts, answers(422, problem('fit', 'Too big.')))).rejects.toMatchObject({ code: 'slice_fit', status: 422, message: 'Too big.' });
		await expect(slicePlate(Buffer.from('x'), opts, answers(503, problem('busy', 'b')))).rejects.toMatchObject({ code: 'slicer_busy', status: 503 });
		await expect(slicePlate(Buffer.from('x'), opts, answers(401, problem('request', 'Unauthorized.')))).rejects.toMatchObject({ code: 'slicer_unavailable', status: 503 });
		await expect(slicePlate(Buffer.from('x'), opts, async () => { throw new Error('ECONNREFUSED'); })).rejects.toMatchObject({ status: 503 });
	});
});

describe('the printer list', () => {
	it('offers printer files for exactly the printers the slicer has', () => {
		const source = readFileSync(new URL('../workers/slicer/profiles.py', import.meta.url), 'utf8');
		const block = /^PRINTERS = \{\n([\s\S]*?)^\}/m.exec(source)[1];
		const worker = [...block.matchAll(/^\s+"([^"]+)": \(/gm)].map((m) => m[1]).sort();
		expect(Object.keys(PRINTERS).filter((id) => PRINTERS[id].slices).sort()).toEqual(worker);
	});
});
