/**
 * Tests for the Game-Ready export endpoint (api/forge-gameready.js).
 *
 * The remesh worker is stubbed at the provider boundary (createRegenProvider from
 * api/_providers/gcp.js), R2 is an in-memory bucket at the storage boundary, and
 * the model fetch returns real bytes: a GLB box built here and the real Blender
 * FBX exports in tests/fixtures/gameready. So the endpoint's own logic runs for
 * real: validation, the remesh stage, the shaping (api/_lib/gameready-package.js,
 * not stubbed), the FBX conversion request in the engine's axes, the read-back
 * check of the FBX, the zip, and the state kept between polls. The retopology
 * and the FBX writer are covered by the worker's own Python tests.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { unzipSync, strFromU8 } from 'fflate';
import { signTierPass } from '../../api/_lib/three-tier.js';

// Making or uploading needs an account (api/_lib/creator-account.js). These
// cases exercise what happens past that gate, so the caller is signed in. The
// gate itself has its own suite in tests/creation-endpoints-auth.test.js.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));

// Stub the GCP provider, each submit returns a distinct upstream task id so the
// composite job id packs both formats; status() returns a done remesh result.
const submit = vi.fn(async (req) => ({
	extJobId: `task-${req.params.output_format}-${'x'.repeat(20)}`,
	eta: 30,
}));
const status = vi.fn(async (extJobId) => ({
	status: 'done',
	resultGlbUrl: `https://storage.googleapis.com/bucket/remesh/${extJobId}.out`,
	faceCount: 5_012,
	quadRatio: 0.92,
	textured: true,
}));
let supportsRemesh = true;
let supportsLato = false;

vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({
		supportsMode: (m) => (m === 'remesh' && supportsRemesh) || (m === 'lato2' && supportsLato),
		submit,
		status,
	}),
}));

// R2 is an in-memory bucket: what the endpoint writes, it can read back.
const bucket = new Map();
const putObject = vi.fn(async ({ key, body }) => {
	bucket.set(key, Buffer.from(body));
});
const getObjectBuffer = vi.fn(async (key) => {
	if (!bucket.has(key)) throw Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' });
	return bucket.get(key);
});
const publicUrl = vi.fn((key) => `https://three.ws/cdn/${key}`);
vi.mock('../../api/_lib/r2.js', async (importOriginal) => ({
	...(await importOriginal()),
	putObject,
	getObjectBuffer,
	publicUrl,
}));

// The model fetch returns real bytes: the remesh output is a 0.5 x 2 x 1 m box,
// and the FBX the worker converts is a real Blender export of that same box in
// the axes of `fbxFixture` (tests/fixtures/gameready).
const fixture = (name) => readFileSync(new URL(`../fixtures/gameready/${name}`, import.meta.url));
async function tallBoxGlb() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const [hx, hy, hz] = [0.25, 1, 0.5];
	const corners = [];
	for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) corners.push(x, y + 3, z - 1);
	const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
	const indices = quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]);
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(corners)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer));
	const node = doc.createNode('geometry_0').setMesh(doc.createMesh().addPrimitive(prim));
	doc.createScene().addChild(node);
	return Buffer.from(await new NodeIO().writeBinary(doc));
}
const TALL_BOX = await tallBoxGlb();
let fbxFixture = 'tallbox-unity.fbx';
let sourceBytes = null;
const fetchModel = vi.fn(async (url) => {
	const u = String(url);
	if (u.includes('task-fbx')) return { bytes: new Uint8Array(fixture(fbxFixture)), url: u };
	return { bytes: new Uint8Array(sourceBytes || TALL_BOX), url: u };
});
vi.mock('../../api/_lib/fetch-model.js', async (importOriginal) => ({
	...(await importOriginal()),
	fetchModel: (...a) => fetchModel(...a),
}));

// Stub SSRF so no DNS resolution happens in tests; passthrough public https URLs.
vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const mod = await importOriginal();
	return {
		...mod,
		assertPublicHttpsUrl: vi.fn(async (url) => {
			const parsed = new URL(url);
			if (parsed.protocol !== 'https:') throw new mod.SsrfError('https required');
			return url;
		}),
	};
});

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
	};
});

// Stub the pay-per-use proof so the paid branch can be driven without a real
// settled payment. Only reached when a request carries both payment_id and
// ref_id, so every other test in this file is unaffected.
const assertForgePurchase = vi.fn(async () => ({ payment: { settledAt: new Date().toISOString() } }));
const redeemForgePurchase = vi.fn(async () => ({ redeemed: true }));
const releaseForgePurchase = vi.fn(async () => {});
vi.mock('../../api/_lib/forge-consumption-payment.js', () => ({
	assertForgePurchase: (...a) => assertForgePurchase(...a),
	redeemForgePurchase: (...a) => redeemForgePurchase(...a),
	releaseForgePurchase: (...a) => releaseForgePurchase(...a),
}));

// fetch is used by the R2 mirror to pull the finished worker artifact.
const realFetch = globalThis.fetch;
beforeEach(() => {
	submit.mockClear();
	status.mockClear();
	putObject.mockClear();
	getObjectBuffer.mockClear();
	publicUrl.mockClear();
	fetchModel.mockClear();
	bucket.clear();
	fbxFixture = 'tallbox-unity.fbx';
	sourceBytes = null;
	submit.mockImplementation(async (req) => ({
		extJobId: `task-${req.params.output_format}-${'x'.repeat(20)}`,
		eta: 30,
	}));
	status.mockImplementation(async (extJobId) => ({
		status: 'done',
		resultGlbUrl: `https://storage.googleapis.com/bucket/remesh/${extJobId}.out`,
		faceCount: 5_012,
		quadRatio: 0.92,
		textured: true,
	}));
	assertForgePurchase.mockClear();
	redeemForgePurchase.mockClear();
	releaseForgePurchase.mockClear();
	supportsRemesh = true;
	supportsLato = false;
	globalThis.fetch = vi.fn(async () => ({
		ok: true,
		arrayBuffer: async () => new Uint8Array([0x67, 0x6c, 0x54, 0x46]).buffer,
	}));
});

// The export is $THREE hold-or-pay gated (Token Utility, consumption lever). A
// signed Bronze tier pass clears the gate so the worker-logic tests below exercise
// the real fan-out, not the 402. Dev secret → sign/verify symmetry; without a pass
// the export 402s (covered in the gate describe block).
process.env.NODE_ENV = 'development';
delete process.env.HOLDER_PASS_SECRET;
const WALLET = 'THREEsynthetic1111111111111111111111111111';
const BRONZE_PASS = signTierPass({ wallet: WALLET, level: 1, tierId: 'bronze', usd: 30 });

const { default: handler } = await import('../../api/forge-gameready.js');

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}

// `pass` defaults to a Bronze tier pass so POSTs clear the $THREE gate; pass `null`
// to submit as a non-holder (gate tests). GET polls are ungated, the header is
// harmless there.
function makeReq({ method = 'POST', url = '/api/forge-gameready', headers = {}, body = null, pass = BRONZE_PASS } = {}) {
	const payload = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = {
		'content-type': 'application/json',
		'x-forwarded-for': '203.0.113.9',
		...(pass ? { 'x-three-tier-pass': pass } : {}),
		...headers,
	};
	return stream;
}

const MESH = 'https://storage.googleapis.com/bucket/forge/model.glb';

describe('POST /api/forge-gameready', () => {
	it('starts one retopology task that writes the GLB the package is shaped from', async () => {
		const res = makeRes();
		await handler(
			makeReq({ body: { mesh_url: MESH, topology: 'quad', poly_budget: 5000, formats: ['glb', 'fbx'] } }),
			res,
		);
		expect(res.statusCode).toBe(202);
		const body = JSON.parse(res.body);
		expect(body.status).toBe('queued');
		expect(body.engine).toBe('unity');
		expect(body.topology).toBe('quad');
		expect(body.poly_budget).toBe(5000);
		expect(body.formats).toEqual(['glb', 'fbx', 'zip']);
		expect(body.eta_seconds).toBeGreaterThan(0);
		expect(typeof body.job_id).toBe('string');

		// One worker task: the FBX is converted later from the shaped engine GLB.
		expect(submit).toHaveBeenCalledTimes(1);
		const call = submit.mock.calls[0][0];
		expect(call.mode).toBe('remesh');
		expect(call.params).toMatchObject({ remesh_mode: 'quad', operation: 'full', target_faces: 5000, output_format: 'glb' });
	});

	it('maps tri topology to the silhouette-preserving low-poly worker mode', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, topology: 'tri', poly_budget: 15000, formats: ['glb'] } }), res);
		expect(res.statusCode).toBe(202);
		const call = submit.mock.calls.at(-1)[0];
		expect(call.params.remesh_mode).toBe('lowpoly');
		expect(call.params.target_faces).toBe(15000);
	});

	it('keeps a rig by skipping retopology: nothing is sent to the worker yet', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, topology: 'quad', preserve_rig: true } }), res);
		expect(res.statusCode).toBe(202);
		expect(JSON.parse(res.body).preserve_rig).toBe(true);
		expect(submit).not.toHaveBeenCalled();
	});

	it('takes the engine, height and name, and ignores values it cannot use', async () => {
		const ok = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, engine: 'godot', height_m: 1.8, name: 'Go kart' } }), ok);
		const body = JSON.parse(ok.body);
		expect(body.engine).toBe('godot');
		expect(body.height_m).toBe(1.8);
		expect(body.formats).toEqual(['glb', 'zip']);

		const bad = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, engine: 'cryengine', height_m: 50_000 } }), bad);
		const fallback = JSON.parse(bad.body);
		expect(fallback.engine).toBe('unity');
		expect(fallback.height_m).toBeNull();
	});

	it('clamps an out-of-range poly budget', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, poly_budget: 9_000_000, formats: ['glb'] } }), res);
		const body = JSON.parse(res.body);
		expect(body.poly_budget).toBe(500_000);
	});

	it('rejects a non-https mesh url', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: 'http://insecure.example/model.glb' } }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_mesh_url');
	});

	it('rejects an empty format list', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, formats: ['stp'] } }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_formats');
	});

	it('503s when the remesh worker is not configured', async () => {
		supportsRemesh = false;
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH } }), res);
		expect(res.statusCode).toBe(503);
		expect(JSON.parse(res.body).error).toBe('unconfigured');
	});
});

describe('POST /api/forge-gameready, $THREE hold-or-pay gate', () => {
	it('blocks a non-holder with a 402 three_hold_required + the pay-per-export price', async () => {
		const res = makeRes();
		// No pass, no payment → anonymous caller below the Bronze threshold.
		await handler(makeReq({ body: { mesh_url: MESH }, pass: null }), res);
		expect(res.statusCode).toBe(402);
		const b = JSON.parse(res.body);
		expect(b.error).toBe('three_hold_required');
		expect(b.feature).toBe('forge.gameready');
		expect(b.required).toMatchObject({ level: 1, id: 'bronze' });
		// Pay-per-export price comes straight from the catalog ($0.10 = OUTPUTS.gameready).
		expect(b.pay_per_use).toMatchObject({ action: 'forge.gameready', usd: 0.1 });
		// The gate is hermetic, it fired before any worker/DNS call.
		expect(submit).not.toHaveBeenCalled();
	});

	it('does not dispatch to the worker when the gate blocks', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, formats: ['glb', 'fbx'] }, pass: null }), res);
		expect(res.statusCode).toBe(402);
		expect(submit).not.toHaveBeenCalled();
	});

	it('lets a verified Bronze holder export (gate falls through to the worker)', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, formats: ['glb'] } }), res); // default Bronze pass
		expect(res.statusCode).toBe(202);
		expect(JSON.parse(res.body).error).toBeUndefined();
		expect(submit).toHaveBeenCalled();
	});

	it('gates a tampered / invalid pass as a non-holder', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH }, pass: 'not.a.valid.pass' }), res);
		expect(res.statusCode).toBe(402);
		expect(JSON.parse(res.body).error).toBe('three_hold_required');
		expect(submit).not.toHaveBeenCalled();
	});
});

async function poll(jobId) {
	const res = makeRes();
	await handler(makeReq({ method: 'GET', url: `/api/forge-gameready?job=${encodeURIComponent(jobId)}` }), res);
	return { statusCode: res.statusCode, body: JSON.parse(res.body) };
}
async function submitJob(body) {
	const res = makeRes();
	await handler(makeReq({ body: { mesh_url: MESH, ...body } }), res);
	return JSON.parse(res.body).job_id;
}
const zipEntries = (bytes) => unzipSync(new Uint8Array(bytes));
const stored = (url) => bucket.get(url.replace('https://three.ws/cdn/', ''));

describe('GET /api/forge-gameready?job= (packaged export)', () => {
	it('reports the retopology stage while the worker is still running', async () => {
		status.mockResolvedValueOnce({ status: 'running' });
		const jobId = await submitJob({ formats: ['glb', 'fbx'] });
		const { body } = await poll(jobId);
		expect(body.status).toBe('running');
		expect(body.stage).toBe('retopology');
		expect(body.outputs).toBeUndefined();
		expect(putObject).not.toHaveBeenCalled();
	});

	it('Unity: shapes the mesh, converts a Y-up FBX, checks it and zips the package', async () => {
		const jobId = await submitJob({ engine: 'unity', name: 'tall box', poly_budget: 5000 });

		// Poll 1: retopology done, the package is shaped and the FBX conversion starts.
		const first = await poll(jobId);
		expect(first.body).toMatchObject({ status: 'running', stage: 'fbx' });
		const convert = submit.mock.calls.at(-1)[0];
		expect(convert.params).toMatchObject({ remesh_mode: 'triangle', operation: 'convert', output_format: 'fbx', fbx_engine: 'unity' });
		expect(convert.sourceUrl).toMatch(/^https:\/\/three\.ws\/cdn\/forge\/gameready\/[0-9a-f]{12}\/[0-9a-f]{16}\/engine\.glb$/);
		// The engine GLB the worker converts holds the Unity LOD group and collider.
		const { inspectGlb } = await import('../../api/_lib/gameready-package.js');
		const engineGlb = await inspectGlb(stored(convert.sourceUrl));
		expect(engineGlb.sceneRoots).toEqual(['TallBox']);
		expect(engineGlb.pivot.atBottomCentre).toBe(true);

		// Poll 2: the FBX is back, read, checked and packaged.
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(body.face_count).toBe(5_012);
		expect(body.package.main_file).toBe('TallBox.fbx');
		expect(body.package.fbx_check).toMatchObject({ ok: true, up_axis: '+Y', problems: [] });
		expect(body.package.fbx_check.size_m[1]).toBeCloseTo(2, 3);
		expect(body.package.facts.pivotAtBottomCentre).toBe(true);
		expect(body.outputs.glb.url).toMatch(/\/preview\.glb$/);
		expect(body.outputs.fbx.url).toMatch(/\/TallBox\.fbx$/);
		expect(body.outputs.zip.name).toBe('TallBox_gameready_unity.zip');
		const zip = zipEntries(stored(body.outputs.zip.url));
		expect(Object.keys(zip).sort()).toEqual(['TallBox_gameready_unity/README.txt', 'TallBox_gameready_unity/TallBox.fbx']);
		const readme = strFromU8(zip['TallBox_gameready_unity/README.txt']);
		expect(readme).toContain('FBX axes: up +Y');
		expect(readme).toContain('Pivot: bottom centre');

		// Poll 3: the finished answer is served from state; the worker is not asked again.
		status.mockClear();
		const again = await poll(jobId);
		expect(again.body).toEqual(body);
		expect(status).not.toHaveBeenCalled();
	});

	it('Unreal: asks for a Z-up FBX and accepts the one that comes back Z up', async () => {
		fbxFixture = 'tallbox-unreal.fbx';
		const jobId = await submitJob({ engine: 'unreal', name: 'tall box' });
		await poll(jobId);
		expect(submit.mock.calls.at(-1)[0].params.fbx_engine).toBe('unreal');
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(body.package.main_file).toBe('SM_TallBox.fbx');
		expect(body.package.fbx_check).toMatchObject({ ok: true, up_axis: '+Z' });
		expect(Object.keys(zipEntries(stored(body.outputs.zip.url)))).toContain('TallBox_gameready_unreal/SM_TallBox.fbx');
	});

	it('leaves out an FBX that fails its check and ships the engine GLB instead', async () => {
		// The converter hands back a Y-up file for an Unreal export.
		fbxFixture = 'tallbox-unity.fbx';
		const jobId = await submitJob({ engine: 'unreal', name: 'tall box' });
		await poll(jobId);
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(body.outputs.fbx).toBeUndefined();
		expect(body.package.main_file).toBe('SM_TallBox.glb');
		expect(body.package.fbx_check.ok).toBe(false);
		expect(body.package.warnings.join(' ')).toMatch(/up axis \+Y; the Unreal Engine preset writes \+Z/);
		expect(body.package.warnings.filter((w) => /FBX/.test(w))).toHaveLength(1);
		const zip = zipEntries(stored(body.outputs.zip.url));
		expect(Object.keys(zip)).toContain('TallBox_gameready_unreal/SM_TallBox.glb');
		expect(strFromU8(zip['TallBox_gameready_unreal/README.txt'])).toMatch(/FBX could not be made/);
	});

	it('still delivers a package when the FBX conversion fails', async () => {
		const jobId = await submitJob({ engine: 'unity', name: 'tall box' });
		await poll(jobId);
		status.mockResolvedValueOnce({ status: 'failed', error: 'Blender crashed' });
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(body.package.main_file).toBe('TallBox.glb');
		// The page shows package.warnings, so the reason the FBX is missing must be
		// there, said once, not only inside the readme.
		const warned = body.package.warnings.filter((w) => /FBX could not be made/.test(w));
		expect(warned).toHaveLength(1);
		expect(warned[0]).toContain('Blender crashed');
		expect(strFromU8(zipEntries(stored(body.outputs.zip.url))['TallBox_gameready_unity/README.txt'])).toContain('Blender crashed');
	});

	it('Godot: packages in one poll with no FBX conversion', async () => {
		const jobId = await submitJob({ engine: 'godot', name: 'tall box', height_m: 1 });
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(submit).toHaveBeenCalledTimes(1);
		expect(body.outputs.fbx).toBeUndefined();
		expect(body.package.facts.size[1]).toBeCloseTo(1, 4);
		expect(Object.keys(zipEntries(stored(body.outputs.zip.url))).sort()).toEqual([
			'tall_box_gameready_godot/README.txt',
			'tall_box_gameready_godot/tall_box.glb',
		]);
	});

	it('keeps a rig: shapes the source itself, never the remesh worker', async () => {
		sourceBytes = readFileSync(new URL('../../public/animations/robotexpressive.glb', import.meta.url));
		const jobId = await submitJob({ engine: 'gltf', name: 'robot', preserve_rig: true });
		const { body } = await poll(jobId);
		expect(body.status).toBe('done');
		expect(submit).not.toHaveBeenCalled();
		expect(status).not.toHaveBeenCalled();
		expect(String(fetchModel.mock.calls[0][0])).toBe(MESH);
		expect(body.package.facts.jointCount).toBeGreaterThan(20);
		expect(body.package.facts.animations.length).toBeGreaterThan(5);
	});

	it('fails with a clear message when the model is not a GLB, and remembers it', async () => {
		sourceBytes = Buffer.from('solid not_a_glb\nendsolid');
		const jobId = await submitJob({ engine: 'gltf' });
		const { body } = await poll(jobId);
		expect(body.status).toBe('failed');
		expect(body.error).toMatch(/not a binary glTF/);
		fetchModel.mockClear();
		expect((await poll(jobId)).body.status).toBe('failed');
		expect(fetchModel).not.toHaveBeenCalled();
	});

	it('fails the export when the retopology fails', async () => {
		status.mockResolvedValueOnce({ status: 'failed', error: 'budget impossible' });
		const jobId = await submitJob({});
		const { body } = await poll(jobId);
		expect(body.status).toBe('failed');
		expect(body.error).toMatch(/budget impossible/);
	});

	it('waits rather than shaping twice while another poll holds the packaging lease', async () => {
		const jobId = await submitJob({ engine: 'gltf' });
		const job = JSON.parse(Buffer.from(jobId, 'base64url').toString('utf8'));
		const { createHash } = await import('node:crypto');
		const folder = `forge/gameready/${job.h}/${createHash('sha256').update(jobId).digest('hex').slice(0, 16)}`;
		bucket.set(`${folder}/state.json`, Buffer.from(JSON.stringify({ stage: 'packaging', at: Date.now() })));
		const { body } = await poll(jobId);
		expect(body).toMatchObject({ status: 'running', stage: 'packaging' });
		expect(fetchModel).not.toHaveBeenCalled();
	});

	it('400s without a job id', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-gameready' }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('missing_job');
	});

	it('400s on a malformed job id', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-gameready?job=not-base64-envelope' }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_job');
	});
});

// Job ids minted before the packaging stage (v1) are still being polled by open
// tabs after a deploy, so they keep the per-format path they started on.
describe('GET /api/forge-gameready?job= (v1 job ids)', () => {
	const v1 = (sub) => Buffer.from(JSON.stringify({ v: 1, topology: 'quad', budget: 5000, preserveRig: false, alt: {}, t: Date.now(), h: 'abcdef012345', sub }), 'utf8').toString('base64url');

	it('aggregates both formats and mirrors them to R2', async () => {
		const { body } = await poll(v1({ glb: 'task-glb-xxxxxxxxxxxxxxxxxxxx', fbx: 'task-fbx-xxxxxxxxxxxxxxxxxxxx' }));
		expect(body.status).toBe('done');
		expect(body.face_count).toBe(5_012);
		expect(body.outputs.glb.url).toMatch(/quad-5000\.glb$/);
		expect(body.outputs.fbx.url).toMatch(/quad-5000\.fbx$/);
		expect(putObject).toHaveBeenCalledTimes(2);
	});

	it('falls back to the worker URL when R2 mirroring fails', async () => {
		putObject.mockRejectedValueOnce(new Error('r2 down'));
		const { body } = await poll(v1({ glb: 'task-glb-xxxxxxxxxxxxxxxxxxxx' }));
		expect(body.status).toBe('done');
		expect(body.outputs.glb.url).toMatch(/^https:\/\/storage\.googleapis\.com\//);
	});
});

// The paid branch answers the caller with the payment verdict, so what it is
// allowed to say matters: only assertForgePurchase's own contract errors describe
// the payment. Anything else reaching that catch is infrastructure, and echoing it
// both leaks internals and tells the caller their settled payment is bad when the
// database is merely down.
describe('POST /api/forge-gameready payment-error boundary', () => {
	const PAID = { mesh_url: MESH, payment_id: '3f1c8e9a-4d21-4b6e-9f07-2a5c8d13b7e4', ref_id: 'ref-1' };

	it('echoes a genuine payment contract error as a 402 the client can act on', async () => {
		assertForgePurchase.mockRejectedValueOnce(
			Object.assign(new Error('This payment has already been used.'), { status: 409, code: 'payment_already_used' }),
		);
		const res = makeRes();
		await handler(makeReq({ body: PAID, pass: null }), res);
		expect(res.statusCode).toBe(409);
		const out = JSON.parse(res.body);
		expect(out.error).toBe('payment_already_used');
		expect(out.pay_per_use).toEqual({ action: 'forge.gameready', usd: 0.1 });
	});

	// Regression: a malformed payment_id reached a `where id = $1` lookup against a
	// uuid column, so the driver's error (code '22P02', message "invalid input
	// syntax for type uuid: ...") was echoed verbatim as the 402 body, handing an
	// unauthenticated caller the SQLSTATE and the column type.
	it('never echoes a database fault as a payment verdict', async () => {
		assertForgePurchase.mockRejectedValueOnce(
			Object.assign(new Error('invalid input syntax for type uuid: "deadbeef"'), { code: '22P02' }),
		);
		const res = makeRes();
		await handler(makeReq({ body: PAID, pass: null }), res);
		expect(res.statusCode).toBe(500);
		const out = JSON.parse(res.body);
		expect(out.error).toBe('internal_error');
		expect(res.body).not.toContain('22P02');
		expect(res.body).not.toContain('uuid');
		// A fault is not a payment verdict, so the caller is never told to pay again.
		expect(out.pay_per_use).toBeUndefined();
	});

	it('does not claim the payment when validation fails', async () => {
		assertForgePurchase.mockRejectedValueOnce(
			Object.assign(new Error('No settled $THREE payment found for this request.'), { status: 402, code: 'payment_invalid' }),
		);
		const res = makeRes();
		await handler(makeReq({ body: PAID, pass: null }), res);
		expect(res.statusCode).toBe(402);
		expect(redeemForgePurchase).not.toHaveBeenCalled();
	});
});

globalThis.fetch = realFetch;

describe('artist topology (LATO.2 with a QuadriFlow failover)', () => {
	const modeId = (req) => `${req.mode}-${req.params.output_format}-${'y'.repeat(20)}`;
	// The glTF preset packages in one poll, so these cases read the artist lane's
	// choice straight off the finished answer.
	const start = async (body) => {
		const res = makeRes();
		await handler(makeReq({ body: { mesh_url: MESH, topology: 'artist', engine: 'gltf', ...body } }), res);
		return JSON.parse(res.body);
	};

	beforeEach(() => {
		supportsLato = true;
		submit.mockImplementation(async (req) => ({ extJobId: modeId(req), eta: req.mode === 'lato2' ? 60 : 30 }));
	});

	it('starts the artist job and a QuadriFlow job beside it', async () => {
		const body = await start({ poly_budget: 6000 });
		const modes = submit.mock.calls.map((c) => c[0].mode).sort();
		expect(modes).toEqual(['lato2', 'remesh']);
		const lato = submit.mock.calls.map((c) => c[0]).find((c) => c.mode === 'lato2');
		expect(lato.params.target_faces).toBe(6000);
		expect(body.eta_seconds).toBeGreaterThanOrEqual(60);
	});

	it('caps the artist budget at what the model can emit', async () => {
		await start({ poly_budget: 80000 });
		const lato = submit.mock.calls.map((c) => c[0]).find((c) => c.mode === 'lato2');
		expect(lato.params.target_faces).toBe(10000);
	});

	it('serves the artist mesh once it lands', async () => {
		const { job_id } = await start({});
		status.mockImplementation(async (id) => ({
			status: 'done', resultGlbUrl: `https://storage.googleapis.com/b/${id}.glb`, faceCount: 3900, textured: true,
		}));
		const { body } = await poll(job_id);
		expect(body.status).toBe('done');
		expect(body.engines).toEqual({ glb: 'artist' });
		expect(String(fetchModel.mock.calls[0][0])).toContain('lato2-glb');
	});

	it('serves the QuadriFlow mesh when the artist mesh fails its gate', async () => {
		const { job_id } = await start({});
		status.mockImplementation(async (id) => id.startsWith('lato2')
			? { status: 'failed', error: 'holes', errorKind: 'quality' }
			: { status: 'done', resultGlbUrl: `https://storage.googleapis.com/b/${id}.glb`, faceCount: 5000, quadRatio: 0.9 });
		const { body } = await poll(job_id);
		expect(body.status).toBe('done');
		expect(body.engines).toEqual({ glb: 'quadriflow_fallback' });
		expect(String(fetchModel.mock.calls[0][0])).toContain('remesh-glb');
	});

	it('keeps waiting on the artist job while QuadriFlow is already done', async () => {
		const { job_id } = await start({});
		status.mockImplementation(async (id) => id.startsWith('lato2')
			? { status: 'running' }
			: { status: 'done', resultGlbUrl: `https://storage.googleapis.com/b/${id}.glb`, faceCount: 5000 });
		expect((await poll(job_id)).body.status).toBe('running');
	});

	it('fails only when the artist job and its failover both fail', async () => {
		const { job_id } = await start({});
		status.mockImplementation(async () => ({ status: 'failed', error: 'boom' }));
		const { body } = await poll(job_id);
		expect(body.status).toBe('failed');
		expect(body.error).toMatch(/boom/);
	});

	it('degrades to plain QuadriFlow when the artist worker is not configured', async () => {
		supportsLato = false;
		await start({});
		expect(submit.mock.calls.map((c) => c[0].mode)).toEqual(['remesh']);
	});

	it('degrades to plain QuadriFlow when the artist submit throws', async () => {
		submit.mockImplementation(async (req) => {
			if (req.mode === 'lato2') throw new Error('worker down');
			return { extJobId: modeId(req), eta: 30 };
		});
		const body = await start({});
		expect(body.status).toBe('queued');
		expect(submit.mock.calls.filter((c) => c[0].mode === 'remesh')).toHaveLength(1);
	});

	it('keeps a rig on the source topology: no artist or remesh job', async () => {
		await start({ preserve_rig: true });
		expect(submit).not.toHaveBeenCalled();
	});
});
